const Redis = require('ioredis');
const { v4: uuidv4 } = require('uuid');

let redis = null;

// Prefixos das chaves Redis
const KEYS = {
  QUEUE: (deviceId) => `queue:${deviceId}`,           // Lista FIFO de tasks
  TASK: (taskId) => `task:${taskId}`,                 // Dados da task
  PROCESSING: (deviceId) => `processing:${deviceId}`, // Task atual em processamento
  PAUSED: (deviceId) => `paused:${deviceId}`,         // Flag de pausa da fila
  
  // Contadores de estatísticas
  STATS_TODAY: (deviceId) => `stats:${deviceId}:${getTodayKey()}`,  // Estatísticas do dia
  STATS_TOTAL: (deviceId) => `stats:${deviceId}:total`,             // Estatísticas totais
};

// Helper para gerar chave do dia atual
function getTodayKey() {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
}

// =======================================================
// TTL CONFIGURATION - Evita acúmulo de memória no Redis
// =======================================================
const TTL = {
  TASK_PENDING: 86400,      // 24 horas para tasks pendentes
  TASK_COMPLETED: 3600,     // 1 hora para tasks completas
  TASK_FAILED: 7200,        // 2 horas para tasks com falha
  PROCESSING_LOCK: 300,     // 5 minutos para lock de processamento
};

/**
 * Conecta ao Redis
 */
async function connect() {
  redis = new Redis({
    host: process.env.REDIS_HOST || 'localhost',
    port: process.env.REDIS_PORT || 6379,
    retryStrategy: (times) => {
      const delay = Math.min(times * 50, 2000);
      return delay;
    }
  });

  return new Promise((resolve, reject) => {
    redis.on('connect', () => {
      console.log('📦 Conectado ao Redis');
      resolve();
    });
    redis.on('error', (err) => reject(err));
  });
}

/**
 * Adiciona uma task na fila do device (FIFO)
 */
async function addTask(deviceId, taskData) {
  const taskId = uuidv4();
  const task = {
    id: taskId,
    deviceId,
    ...taskData,
    status: 'pending',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString()
  };

  // Salva os dados da task COM TTL (24h para pendentes)
  await redis.set(KEYS.TASK(taskId), JSON.stringify(task), 'EX', TTL.TASK_PENDING);
  
  // Adiciona na fila do device (RPUSH = fim da fila)
  await redis.rpush(KEYS.QUEUE(deviceId), taskId);

  return task;
}

/**
 * Pega a próxima task da fila do device (FIFO - Pull model)
 * Retorna null se não houver tasks ou se já tiver uma em processamento
 */
async function getNextTask(deviceId) {
  // Verifica se a fila está pausada
  const isPaused = await redis.get(KEYS.PAUSED(deviceId));
  if (isPaused === '1') {
    return { 
      task: null, 
      reason: 'queue_paused'
    };
  }

  // Verifica se já tem task em processamento
  const processingTaskId = await redis.get(KEYS.PROCESSING(deviceId));
  if (processingTaskId) {
    const processingTask = await redis.get(KEYS.TASK(processingTaskId));
    if (processingTask) {
      return { 
        task: null, 
        reason: 'device_busy',
        currentTask: JSON.parse(processingTask)
      };
    }
  }

  // Pega da frente da fila (LPOP = início da fila)
  const taskId = await redis.lpop(KEYS.QUEUE(deviceId));
  if (!taskId) {
    return { task: null, reason: 'queue_empty' };
  }

  // Busca os dados da task
  const taskData = await redis.get(KEYS.TASK(taskId));
  if (!taskData) {
    return { task: null, reason: 'task_not_found' };
  }

  const task = JSON.parse(taskData);
  task.status = 'processing';
  task.startedAt = new Date().toISOString();
  task.updatedAt = new Date().toISOString();

  // Atualiza o status da task (mantém TTL de 24h durante processamento)
  await redis.set(KEYS.TASK(taskId), JSON.stringify(task), 'EX', TTL.TASK_PENDING);
  
  // Marca como em processamento COM TTL de 5 minutos
  // Se worker morrer, o lock expira automaticamente
  await redis.set(KEYS.PROCESSING(deviceId), taskId, 'EX', TTL.PROCESSING_LOCK);

  return { task };
}

/**
 * Marca task como completa
 */
async function completeTask(taskId, result = {}) {
  const taskData = await redis.get(KEYS.TASK(taskId));
  if (!taskData) {
    return { success: false, reason: 'task_not_found' };
  }

  const task = JSON.parse(taskData);
  task.status = 'completed';
  task.result = result;
  task.completedAt = new Date().toISOString();
  task.updatedAt = new Date().toISOString();

  // Atualiza a task COM TTL reduzido (1h para completas)
  await redis.set(KEYS.TASK(taskId), JSON.stringify(task), 'EX', TTL.TASK_COMPLETED);
  
  // Remove do processamento
  await redis.del(KEYS.PROCESSING(task.deviceId));

  return { success: true, task };
}

/**
 * Marca task como falha
 */
async function failTask(taskId, error = {}, requeue = false) {
  const taskData = await redis.get(KEYS.TASK(taskId));
  if (!taskData) {
    return { success: false, reason: 'task_not_found' };
  }

  const task = JSON.parse(taskData);
  task.status = 'failed';
  task.error = error;
  task.failedAt = new Date().toISOString();
  task.updatedAt = new Date().toISOString();
  task.retryCount = (task.retryCount || 0) + 1;

  // Remove do processamento
  await redis.del(KEYS.PROCESSING(task.deviceId));

  // Se for para recolocar na fila (retry)
  if (requeue && task.retryCount < 3) {
    task.status = 'pending';
    // Requeue mantém TTL de 24h
    await redis.set(KEYS.TASK(taskId), JSON.stringify(task), 'EX', TTL.TASK_PENDING);
    // Recoloca no INÍCIO da fila para manter ordem
    await redis.lpush(KEYS.QUEUE(task.deviceId), taskId);
    return { success: true, task, requeued: true };
  }

  // Task com falha permanente: TTL de 2h para análise
  await redis.set(KEYS.TASK(taskId), JSON.stringify(task), 'EX', TTL.TASK_FAILED);
  return { success: true, task, requeued: false };
}

/**
 * Retorna o tamanho da fila de um device
 */
async function getQueueLength(deviceId) {
  return await redis.llen(KEYS.QUEUE(deviceId));
}

/**
 * Retorna uma task específica
 */
async function getTask(taskId) {
  const taskData = await redis.get(KEYS.TASK(taskId));
  return taskData ? JSON.parse(taskData) : null;
}

/**
 * Lista todas as tasks pendentes de um device
 * OTIMIZADO: Usa MGET para buscar todas as tasks de uma vez
 */
async function getPendingTasks(deviceId) {
  const taskIds = await redis.lrange(KEYS.QUEUE(deviceId), 0, -1);
  
  if (taskIds.length === 0) {
    return [];
  }
  
  // MGET busca todas as tasks de uma vez (muito mais rápido!)
  const taskKeys = taskIds.map(id => KEYS.TASK(id));
  const tasksData = await redis.mget(taskKeys);
  
  // Filtra nulls (tasks que expiraram) e faz parse
  const tasks = tasksData
    .filter(data => data !== null)
    .map(data => JSON.parse(data));
  
  return tasks;
}

/**
 * Limpa toda a fila de um device (quando WhatsApp cai/ban)
 * Retorna a quantidade de tasks removidas
 */
async function clearQueue(deviceId) {
  // Pega todos os IDs das tasks na fila
  const taskIds = await redis.lrange(KEYS.QUEUE(deviceId), 0, -1);
  
  // Remove a fila inteira
  await redis.del(KEYS.QUEUE(deviceId));
  
  // Remove task em processamento (se houver)
  const processingTaskId = await redis.get(KEYS.PROCESSING(deviceId));
  if (processingTaskId) {
    await redis.del(KEYS.PROCESSING(deviceId));
  }
  
  // Marca todas as tasks como canceladas COM TTL de 1h
  for (const taskId of taskIds) {
    const taskData = await redis.get(KEYS.TASK(taskId));
    if (taskData) {
      const task = JSON.parse(taskData);
      task.status = 'cancelled';
      task.cancelledAt = new Date().toISOString();
      task.cancelReason = 'queue_cleared';
      // Tasks canceladas expiram em 1h
      await redis.set(KEYS.TASK(taskId), JSON.stringify(task), 'EX', TTL.TASK_COMPLETED);
    }
  }
  
  return {
    cleared: taskIds.length,
    processingCleared: !!processingTaskId
  };
}

/**
 * Atualiza uma task existente
 * Mantém TTL baseado no status da task
 */
async function updateTask(task) {
  task.updatedAt = new Date().toISOString();
  
  // Define TTL baseado no status
  let ttl = TTL.TASK_PENDING;
  if (task.status === 'completed') ttl = TTL.TASK_COMPLETED;
  else if (task.status === 'failed') ttl = TTL.TASK_FAILED;
  else if (task.status === 'cancelled') ttl = TTL.TASK_COMPLETED;
  
  await redis.set(KEYS.TASK(task.id), JSON.stringify(task), 'EX', ttl);
  return task;
}

/**
 * Remove uma task do processamento de um device
 */
async function removeFromProcessing(deviceId, taskId) {
  const currentTaskId = await redis.get(KEYS.PROCESSING(deviceId));
  if (currentTaskId === taskId) {
    await redis.del(KEYS.PROCESSING(deviceId));
    return true;
  }
  return false;
}

/**
 * Pausa a fila de um device (impede que novas tasks sejam processadas)
 */
async function pauseQueue(deviceId) {
  await redis.set(KEYS.PAUSED(deviceId), '1');
  return { success: true, paused: true };
}

/**
 * Retoma a fila de um device (permite que tasks sejam processadas novamente)
 */
async function resumeQueue(deviceId) {
  await redis.del(KEYS.PAUSED(deviceId));
  return { success: true, paused: false };
}

/**
 * Verifica se a fila de um device está pausada
 */
async function isQueuePaused(deviceId) {
  const isPaused = await redis.get(KEYS.PAUSED(deviceId));
  return isPaused === '1';
}

// =======================================================
// ESTATÍSTICAS E CONTADORES
// =======================================================

/**
 * Incrementa contadores de sucesso para um device
 */
async function incrementSuccessStats(deviceId, action = 'unknown') {
  const pipeline = redis.pipeline();
  
  // Contadores do dia (expiram em 48h para dar margem)
  pipeline.hincrby(KEYS.STATS_TODAY(deviceId), 'success', 1);
  pipeline.hincrby(KEYS.STATS_TODAY(deviceId), `success:${action}`, 1);
  pipeline.expire(KEYS.STATS_TODAY(deviceId), 172800); // 48h
  
  // Contadores totais (nunca expiram)
  pipeline.hincrby(KEYS.STATS_TOTAL(deviceId), 'success', 1);
  pipeline.hincrby(KEYS.STATS_TOTAL(deviceId), `success:${action}`, 1);
  
  await pipeline.exec();
}

/**
 * Incrementa contadores de falha para um device
 */
async function incrementFailStats(deviceId, action = 'unknown') {
  const pipeline = redis.pipeline();
  
  // Contadores do dia
  pipeline.hincrby(KEYS.STATS_TODAY(deviceId), 'failed', 1);
  pipeline.hincrby(KEYS.STATS_TODAY(deviceId), `failed:${action}`, 1);
  pipeline.expire(KEYS.STATS_TODAY(deviceId), 172800);
  
  // Contadores totais
  pipeline.hincrby(KEYS.STATS_TOTAL(deviceId), 'failed', 1);
  pipeline.hincrby(KEYS.STATS_TOTAL(deviceId), `failed:${action}`, 1);
  
  await pipeline.exec();
}

/**
 * Obtém estatísticas de um device
 */
async function getDeviceStats(deviceId) {
  const [todayStats, totalStats] = await Promise.all([
    redis.hgetall(KEYS.STATS_TODAY(deviceId)),
    redis.hgetall(KEYS.STATS_TOTAL(deviceId))
  ]);
  
  return {
    today: {
      date: getTodayKey(),
      success: parseInt(todayStats?.success || 0),
      failed: parseInt(todayStats?.failed || 0),
      total: parseInt(todayStats?.success || 0) + parseInt(todayStats?.failed || 0),
      byAction: extractActionStats(todayStats)
    },
    total: {
      success: parseInt(totalStats?.success || 0),
      failed: parseInt(totalStats?.failed || 0),
      total: parseInt(totalStats?.success || 0) + parseInt(totalStats?.failed || 0),
      byAction: extractActionStats(totalStats)
    }
  };
}

/**
 * Extrai estatísticas por ação de um hash
 */
function extractActionStats(stats) {
  if (!stats) return {};
  
  const actions = {};
  for (const [key, value] of Object.entries(stats)) {
    if (key.includes(':')) {
      const [status, action] = key.split(':');
      if (!actions[action]) actions[action] = { success: 0, failed: 0 };
      actions[action][status] = parseInt(value);
    }
  }
  return actions;
}

/**
 * Obtém estatísticas de todos os devices conhecidos
 */
async function getAllDevicesStats() {
  // Busca todas as chaves de stats totais
  const keys = await redis.keys('stats:*:total');
  const deviceIds = keys.map(k => k.split(':')[1]);
  
  const allStats = {};
  for (const deviceId of deviceIds) {
    allStats[deviceId] = await getDeviceStats(deviceId);
  }
  
  return allStats;
}

module.exports = {
  connect,
  addTask,
  getNextTask,
  completeTask,
  failTask,
  getQueueLength,
  getTask,
  getPendingTasks,
  clearQueue,
  updateTask,
  removeFromProcessing,
  pauseQueue,
  resumeQueue,
  isQueuePaused,
  // Novas funções de estatísticas
  incrementSuccessStats,
  incrementFailStats,
  getDeviceStats,
  getAllDevicesStats
};
