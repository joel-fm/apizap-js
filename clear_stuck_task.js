const Redis = require('ioredis');

async function clearStuckTask(deviceId, taskId = null) {
  const redis = new Redis({
    host: process.env.REDIS_HOST || 'localhost',
    port: process.env.REDIS_PORT || 6379,
  });

  try {
    // Se não especificou taskId, busca a task em processing
    if (!taskId) {
      taskId = await redis.get(`processing:${deviceId}`);
      if (!taskId) {
        console.log(`❌ Nenhuma task em processing para device ${deviceId}`);
        process.exit(1);
      }
      console.log(`📋 Task encontrada: ${taskId}`);
    }

    // Busca dados da task
    const taskData = await redis.get(`task:${taskId}`);
    if (!taskData) {
      console.log(`❌ Task ${taskId} não encontrada`);
      process.exit(1);
    }

    const task = JSON.parse(taskData);
    
    // Marca como falha
    task.status = 'failed';
    task.error = { message: 'Task travada - limpa manualmente', clearedAt: new Date().toISOString() };
    task.failedAt = new Date().toISOString();
    task.updatedAt = new Date().toISOString();

    // Atualiza a task
    await redis.set(`task:${taskId}`, JSON.stringify(task));
    
    // Remove do processamento
    await redis.del(`processing:${deviceId}`);

    console.log(`✅ Task ${taskId} marcada como falha e removida do processing`);
    console.log(`   Device: ${deviceId}`);
    console.log(`   Action: ${task.action || 'N/A'}`);
    console.log(`   Phone: ${task.payload?.phone || 'N/A'}`);

    process.exit(0);
  } catch (err) {
    console.error('❌ Erro:', err.message);
    process.exit(1);
  } finally {
    redis.quit();
  }
}

// Pega argumentos da linha de comando
const deviceId = process.argv[2];
const taskId = process.argv[3] || null;

if (!deviceId) {
  console.log('Uso: node clear_stuck_task.js <deviceId> [taskId]');
  console.log('Exemplo: node clear_stuck_task.js device_100');
  console.log('Exemplo: node clear_stuck_task.js device_100 d2c0fb04-xxxx-xxxx-xxxx-xxxxxxxxxxxx');
  process.exit(1);
}

clearStuckTask(deviceId, taskId);

