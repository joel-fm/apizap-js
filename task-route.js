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
 *     "message": "Olá!"
 *   },
 *   "priority": "normal",
 *   "callbackUrl": "https://n8n.exemplo.com/webhook/callback"
 * }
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

    // Adiciona na fila
    const task = await queue.addTask(deviceId, {
      action,
      payload: payload || {},
      priority: priority || 'normal',
      callbackUrl,
      coords: coords || {},
      metadata: metadata || {}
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
 * DELETE /task/:deviceId/unstuck
 * Remove apenas a task travada em processing, sem afetar pendentes
 */
router.delete('/:deviceId/unstuck', async (req, res) => {
  try {
    const { deviceId } = req.params;
    const result = await queue.clearProcessingOnly(deviceId);
    
    if (result.cleared === 0) {
      return res.json({ success: true, message: 'Nenhuma task travada', cleared: 0 });
    }
    
    deviceManager.updateDeviceStatus(deviceId, 'idle');
    console.log('Destravado device ' + deviceId + ': task ' + result.taskId);
    
    res.json({ 
      success: true, 
      message: 'Destravado: 1 task em processing removida',
      cleared: result.cleared,
      taskId: result.taskId
    });
  } catch (error) {
    console.error('Erro ao destravar:', error);
    res.status(500).json({ error: error.message });
  }
});

module.exports = router;