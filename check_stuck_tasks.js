const Redis = require('ioredis');

async function checkStuckTasks() {
  const redis = new Redis({
    host: process.env.REDIS_HOST || 'localhost',
    port: process.env.REDIS_PORT || 6379,
  });

  try {
    // Busca todas as chaves processing:*
    const keys = await redis.keys('processing:*');
    
    if (keys.length === 0) {
      console.log('✅ Nenhuma task em processing');
      process.exit(0);
    }

    console.log(`\n🔍 Encontradas ${keys.length} task(s) em processing:\n`);

    const now = Date.now();
    const stuckTasks = [];

    for (const key of keys) {
      const taskId = await redis.get(key);
      if (!taskId) {
        console.log(`⚠️  ${key}: taskId não encontrado`);
        continue;
      }

      const taskData = await redis.get(`task:${taskId}`);
      if (!taskData) {
        console.log(`⚠️  ${key}: dados da task não encontrados (taskId: ${taskId})`);
        continue;
      }

      const task = JSON.parse(taskData);
      const startedAt = task.startedAt ? new Date(task.startedAt).getTime() : null;
      
      if (!startedAt) {
        console.log(`⚠️  Task ${taskId}: sem startedAt`);
        continue;
      }

      const age = now - startedAt;
      const ageMin = Math.floor(age / 60000);
      const ageSec = Math.floor((age % 60000) / 1000);
      const deviceId = key.replace('processing:', '');

      // Considera travada se estiver em processing há mais de 5 minutos
      const isStuck = age > 5 * 60 * 1000;

      const info = {
        deviceId,
        taskId,
        action: task.action || 'N/A',
        phone: task.payload?.phone || 'N/A',
        startedAt: task.startedAt,
        ageMin,
        ageSec,
        isStuck
      };

      stuckTasks.push(info);

      const status = isStuck ? '🔴 TRAVADA' : '🟡 PROCESSANDO';
      console.log(`${status} - Device: ${deviceId}`);
      console.log(`   Task ID: ${taskId.substring(0, 8)}...`);
      console.log(`   Action: ${info.action}`);
      console.log(`   Phone: ${info.phone}`);
      console.log(`   Tempo: ${ageMin}m ${ageSec}s`);
      console.log('');
    }

    const stuck = stuckTasks.filter(t => t.isStuck);
    if (stuck.length > 0) {
      console.log(`\n⚠️  ${stuck.length} task(s) travada(s) (mais de 5 minutos):\n`);
      stuck.forEach(t => {
        console.log(`   - Device: ${t.deviceId}, Task: ${t.taskId.substring(0, 8)}..., Tempo: ${t.ageMin}m ${t.ageSec}s`);
      });
    } else {
      console.log('\n✅ Nenhuma task travada (todas com menos de 5 minutos)');
    }

    process.exit(0);
  } catch (err) {
    console.error('❌ Erro:', err.message);
    process.exit(1);
  } finally {
    redis.quit();
  }
}

checkStuckTasks();

