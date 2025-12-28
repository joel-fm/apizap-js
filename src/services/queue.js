const Redis = require('ioredis');
const { v4: uuidv4 } = require('uuid');

let redis = null;

// Prefixos das chaves Redis
const KEYS = {
  QUEUE: (deviceId) => `queue:${deviceId}`,           // Lista FIFO de tasks
  TASK: (taskId) => `task:${taskId}`,                 // Dados da task
  PROCESSING: (deviceId) => `processing:${deviceId}`, // Task atual em processamento
  PAUSED: (deviceId) => `paused:${deviceId}`,         // Flag de pausa da fila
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

  // Salva os dados da task
  await redis.set(KEYS.TASK(taskId), JSON.stringify(task));
  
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

  // Atualiza o status da task
  await redis.set(KEYS.TASK(taskId), JSON.stringify(task));
  
  // Marca como em processamento
  await redis.set(KEYS.PROCESSING(deviceId), taskId);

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

  // Atualiza a task
  await redis.set(KEYS.TASK(taskId), JSON.stringify(task));
  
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
    await redis.set(KEYS.TASK(taskId), JSON.stringify(task));
    // Recoloca no INÍCIO da fila para manter ordem
    await redis.lpush(KEYS.QUEUE(task.deviceId), taskId);
    return { success: true, task, requeued: true };
  }

  await redis.set(KEYS.TASK(taskId), JSON.stringify(task));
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
 */
async function getPendingTasks(deviceId) {
  const taskIds = await redis.lrange(KEYS.QUEUE(deviceId), 0, -1);
  const tasks = [];
  
  for (const taskId of taskIds) {
    const task = await getTask(taskId);
    if (task) tasks.push(task);
  }
  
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
  
  // Marca todas as tasks como canceladas
  for (const taskId of taskIds) {
    const taskData = await redis.get(KEYS.TASK(taskId));
    if (taskData) {
      const task = JSON.parse(taskData);
      task.status = 'cancelled';
      task.cancelledAt = new Date().toISOString();
      task.cancelReason = 'queue_cleared';
      await redis.set(KEYS.TASK(taskId), JSON.stringify(task));
    }
  }
  
  return {
    cleared: taskIds.length,
    processingCleared: !!processingTaskId
  };
}

/**
 * Atualiza uma task existente
 */
async function updateTask(task) {
  task.updatedAt = new Date().toISOString();
  await redis.set(KEYS.TASK(task.id), JSON.stringify(task));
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
  isQueuePaused
};
