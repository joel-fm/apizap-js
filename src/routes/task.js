const express = require('express');
const router = express.Router();
const queue = require('../services/queue');
const deviceManager = require('../services/deviceManager');

/**
 * POST /task
 * Adiciona uma nova task na fila do device
 * 
 * Body esperado (do n8n):
 * {
 *   "deviceId": "device_001",
 *   "action": "send_message",
 *   "payload": {
 *     "phone": "5511999999999",
 *     "message": "Olá!",
 *     "intent": true  // true = abre via Intent (rápido), false/undefined = abre via pesquisa (busca pelo número)
 *   },
 *   "priority": "normal",
 *   "callbackUrl": "https://n8n.exemplo.com/webhook/callback"
 * }
 * 
 * Parâmetros do payload:
 * - phone: número do telefone (obrigatório)
 * - message/text: mensagem a ser enviada (obrigatório)
 * - intent: boolean (opcional, default: false)
 *   - true: abre conversa via Intent SENDTO (mais rápido, direto)
 *   - false: abre WhatsApp e pesquisa pelo número (mais lento, mas mais confiável)
 * - speed: objeto com configurações de velocidade de digitação (opcional)
 *   - instant: boolean - se true, digita instantaneamente
 *   - min: número - delay mínimo entre caracteres (ms)
 *   - max: número - delay máximo entre caracteres (ms)
 *   - errorChance: número - chance de erro humano (0-100)
 */
router.post('/', async (req, res) => {
  try {
    const { deviceId, action, payload, priority, callbackUrl, metadata, coords } = req.body;

    // Validação básica
    if (!deviceId) {
      return res.status(400).json({ 
        error: 'deviceId é obrigatório' 
      });
    }

    if (!action) {
      return res.status(400).json({ 
        error: 'action é obrigatório' 
      });
    }

    // Registra o device se não existir
    deviceManager.registerDevice(deviceId);

    // Adiciona na fila (inclui coordenadas dinâmicas se fornecidas)
    const task = await queue.addTask(deviceId, {
      action,
      payload: payload || {},
      priority: priority || 'normal',
      callbackUrl,
      metadata: metadata || {},
      coords: coords || null // Coordenadas dinâmicas do device (prioridade máxima no worker)
    });

    console.log(`📥 Task ${task.id} adicionada para device ${deviceId} - ${action}`);

    res.status(201).json({
      success: true,
      task: {
        id: task.id,
        deviceId: task.deviceId,
        action: task.action,
        status: task.status,
        createdAt: task.createdAt
      },
      queuePosition: await queue.getQueueLength(deviceId)
    });

  } catch (error) {
    console.error('❌ Erro ao adicionar task:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /task/:deviceId/next
 * Worker puxa a próxima task da fila (Pull model)
 */
router.get('/:deviceId/next', async (req, res) => {
  try {
    const { deviceId } = req.params;

    // Atualiza heartbeat do worker
    deviceManager.heartbeat(deviceId);

    // Busca próxima task
    const result = await queue.getNextTask(deviceId);

    if (!result.task) {
      // Device ocupado ou fila vazia
      return res.json({
        success: true,
        task: null,
        reason: result.reason,
        currentTask: result.currentTask || null
      });
    }

    // Atualiza status do device para busy
    deviceManager.updateDeviceStatus(deviceId, deviceManager.DEVICE_STATUS.BUSY);

    console.log(`📤 Task ${result.task.id} enviada para device ${deviceId}`);

    res.json({
      success: true,
      task: result.task
    });

  } catch (error) {
    console.error('❌ Erro ao buscar próxima task:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /task/:taskId/complete
 * Worker marca task como completa
 * 
 * Body:
 * {
 *   "result": { ... dados do resultado ... }
 * }
 */
router.post('/:taskId/complete', async (req, res) => {
  try {
    const { taskId } = req.params;
    const { result } = req.body;

    const response = await queue.completeTask(taskId, result);

    if (!response.success) {
      return res.status(404).json({ 
        success: false, 
        error: response.reason 
      });
    }

    // Incrementa estatísticas de sucesso
    await queue.incrementSuccessStats(response.task.deviceId, response.task.action);

    // Atualiza status do device para idle
    deviceManager.updateDeviceStatus(
      response.task.deviceId, 
      deviceManager.DEVICE_STATUS.IDLE
    );

    console.log(`✅ Task ${taskId} completada`);

    // TODO: Disparar callback para n8n se existir callbackUrl

    res.json({
      success: true,
      task: response.task
    });

  } catch (error) {
    console.error('❌ Erro ao completar task:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /task/:taskId/fail
 * Worker marca task como falha
 * 
 * Body:
 * {
 *   "error": { "code": "TIMEOUT", "message": "..." },
 *   "requeue": true  // Se deve recolocar na fila
 * }
 */
router.post('/:taskId/fail', async (req, res) => {
  try {
    const { taskId } = req.params;
    const { error, requeue } = req.body;

    const response = await queue.failTask(taskId, error, requeue);

    if (!response.success) {
      return res.status(404).json({ 
        success: false, 
        error: response.reason 
      });
    }

    // Incrementa estatísticas de falha (apenas se não foi requeued)
    if (!response.requeued) {
      await queue.incrementFailStats(response.task.deviceId, response.task.action);
    }

    // Atualiza status do device para idle (ou error se preferir)
    deviceManager.updateDeviceStatus(
      response.task.deviceId, 
      deviceManager.DEVICE_STATUS.IDLE
    );

    console.log(`❌ Task ${taskId} falhou${response.requeued ? ' (requeued)' : ''}`);

    // TODO: Disparar callback de erro para n8n

    res.json({
      success: true,
      task: response.task,
      requeued: response.requeued
    });

  } catch (error) {
    console.error('❌ Erro ao marcar falha:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /task/:taskId
 * Consulta status de uma task específica
 */
router.get('/:taskId', async (req, res) => {
  try {
    const { taskId } = req.params;
    
    // Se o taskId parece ser um deviceId (não UUID), trata como erro
    if (!taskId.includes('-')) {
      return res.status(400).json({ 
        error: 'Use GET /task/:deviceId/next para buscar tasks de um device' 
      });
    }

    const task = await queue.getTask(taskId);

    if (!task) {
      return res.status(404).json({ 
        success: false, 
        error: 'Task não encontrada' 
      });
    }

    res.json({
      success: true,
      task
    });

  } catch (error) {
    console.error('❌ Erro ao buscar task:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /task/:deviceId/pending
 * Lista todas as tasks pendentes de um device
 */
router.get('/:deviceId/pending', async (req, res) => {
  try {
    const { deviceId } = req.params;

    const tasks = await queue.getPendingTasks(deviceId);
    
    res.json({
      success: true,
      deviceId,
      count: tasks.length,
      tasks
    });

  } catch (error) {
    console.error('❌ Erro ao listar tasks pendentes:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /task/:deviceId/pause
 * Pausa a fila de um device (impede processamento de novas tasks)
 */
router.post('/:deviceId/pause', async (req, res) => {
  try {
    const { deviceId } = req.params;

    const response = await queue.pauseQueue(deviceId);

    console.log(`⏸️ Fila do device ${deviceId} pausada`);

    res.json({
      success: true,
      deviceId,
      paused: true,
      message: 'Fila pausada com sucesso'
    });

  } catch (error) {
    console.error('❌ Erro ao pausar fila:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * POST /task/:deviceId/resume
 * Retoma a fila de um device (permite processamento de tasks novamente)
 */
router.post('/:deviceId/resume', async (req, res) => {
  try {
    const { deviceId } = req.params;

    const response = await queue.resumeQueue(deviceId);

    console.log(`▶️ Fila do device ${deviceId} retomada`);

    res.json({
      success: true,
      deviceId,
      paused: false,
      message: 'Fila retomada com sucesso'
    });

  } catch (error) {
    console.error('❌ Erro ao retomar fila:', error);
    res.status(500).json({ error: error.message });
  }
});

// =======================================================
// ROTAS DE ESTATÍSTICAS
// =======================================================

/**
 * GET /task/stats
 * Retorna estatísticas de todos os devices
 */
router.get('/stats/all', async (req, res) => {
  try {
    const stats = await queue.getAllDevicesStats();
    
    // Calcula totais gerais
    let totalToday = { success: 0, failed: 0 };
    let totalAll = { success: 0, failed: 0 };
    
    for (const deviceStats of Object.values(stats)) {
      totalToday.success += deviceStats.today.success;
      totalToday.failed += deviceStats.today.failed;
      totalAll.success += deviceStats.total.success;
      totalAll.failed += deviceStats.total.failed;
    }
    
    res.json({
      success: true,
      summary: {
        today: {
          ...totalToday,
          total: totalToday.success + totalToday.failed,
          successRate: totalToday.success + totalToday.failed > 0 
            ? `${Math.round((totalToday.success / (totalToday.success + totalToday.failed)) * 100)}%` 
            : '0%'
        },
        allTime: {
          ...totalAll,
          total: totalAll.success + totalAll.failed,
          successRate: totalAll.success + totalAll.failed > 0 
            ? `${Math.round((totalAll.success / (totalAll.success + totalAll.failed)) * 100)}%` 
            : '0%'
        }
      },
      devices: stats,
      timestamp: new Date().toISOString()
    });
    
  } catch (error) {
    console.error('❌ Erro ao buscar estatísticas:', error);
    res.status(500).json({ error: error.message });
  }
});

/**
 * GET /task/stats/:deviceId
 * Retorna estatísticas de um device específico
 */
router.get('/stats/:deviceId', async (req, res) => {
  try {
    const { deviceId } = req.params;
    const stats = await queue.getDeviceStats(deviceId);
    
    res.json({
      success: true,
      deviceId,
      stats,
      timestamp: new Date().toISOString()
    });
    
  } catch (error) {
    console.error('❌ Erro ao buscar estatísticas do device:', error);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;

