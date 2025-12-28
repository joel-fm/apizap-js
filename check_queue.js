const Redis = require('ioredis');

async function checkQueue() {
  const redis = new Redis({
    host: process.env.REDIS_HOST || 'localhost',
    port: process.env.REDIS_PORT || 6379,
  });

  try {
    // Busca todas as filas
    const keys = await redis.keys('queue:*');
    
    if (keys.length === 0) {
      console.log('✅ Nenhuma fila encontrada');
      process.exit(0);
    }

    console.log(`\n🔍 Filas encontradas:\n`);

    for (const key of keys) {
      const taskIds = await redis.lrange(key, 0, -1);
      const deviceId = key.replace('queue:', '');
      
      console.log(`📋 ${deviceId}: ${taskIds.length} task(s) na fila`);
      
      if (taskIds.length > 0) {
        // Mostra as primeiras 3 tasks
        for (let i = 0; i < Math.min(3, taskIds.length); i++) {
          const taskData = await redis.get(`task:${taskIds[i]}`);
          if (taskData) {
            const task = JSON.parse(taskData);
            console.log(`   ${i + 1}. ${task.action} - ${task.payload?.phone || 'N/A'} (${task.status})`);
          }
        }
        if (taskIds.length > 3) {
          console.log(`   ... e mais ${taskIds.length - 3} task(s)`);
        }
      }
      console.log('');
    }

    // Verifica processing
    const processingKeys = await redis.keys('processing:*');
    if (processingKeys.length > 0) {
      console.log(`⚠️  ${processingKeys.length} device(s) com task em processing:`);
      for (const key of processingKeys) {
        const taskId = await redis.get(key);
        const deviceId = key.replace('processing:', '');
        console.log(`   - ${deviceId}: ${taskId?.substring(0, 8) || 'N/A'}...`);
      }
    } else {
      console.log('✅ Nenhum device com task em processing');
    }

    process.exit(0);
  } catch (err) {
    console.error('❌ Erro:', err.message);
    process.exit(1);
  } finally {
    redis.quit();
  }
}

checkQueue();

