const express = require('express');
const router = express.Router();
const { exec } = require('child_process');
const util = require('util');
const fs = require('fs').promises;
const path = require('path');
const deviceManager = require('../services/deviceManager');

const execAsync = util.promisify(exec);

// Caminho base dos workers
const WORKERS_BASE = '/opt/workers';
const WORKER_TEMPLATE = '/opt/workers/worker-v2.js';

// =======================================================
// POST /worker/create - Cria um novo worker automaticamente
// =======================================================
router.post('/create', async (req, res) => {
  try {
    const { 
      device_id, 
      ip_adb, 
      coords,
      poll_interval_ms = 1500,
      retry_max = 3
    } = req.body;

    // Validações
    if (!device_id) {
      return res.status(400).json({ success: false, error: 'device_id é obrigatório' });
    }
    if (!ip_adb) {
      return res.status(400).json({ success: false, error: 'ip_adb é obrigatório' });
    }

    const workerPath = path.join(WORKERS_BASE, device_id);
    const workerNumber = device_id.replace(/\D/g, '') || '999';

    console.log(`🔧 Criando worker: ${device_id}`);
    console.log(`   📁 Caminho: ${workerPath}`);
    console.log(`   📱 ADB: ${ip_adb}`);

    // 1. Verificar se já existe
    try {
      await fs.access(workerPath);
      console.log(`   ⚠️ Pasta já existe, atualizando...`);
    } catch {
      // Não existe, criar pasta
      await fs.mkdir(workerPath, { recursive: true });
      console.log(`   ✅ Pasta criada`);
    }

    // 2. Copiar worker-v2.js para worker.js
    try {
      await fs.copyFile(WORKER_TEMPLATE, path.join(workerPath, 'worker.js'));
      console.log(`   ✅ worker.js copiado do template`);
    } catch (err) {
      console.log(`   ❌ Erro ao copiar template: ${err.message}`);
      return res.status(500).json({ success: false, error: `Erro ao copiar template: ${err.message}` });
    }

    // 3. Gerar config.json
    const config = {
      device_id,
      adb_device: ip_adb,
      dispatcher_url: 'http://127.0.0.1:3000',
      poll_interval_ms,
      retry_max
    };

    // Adicionar coordenadas se fornecidas (filtrar coordenadas inválidas 0,0)
    if (coords && Object.keys(coords).length > 0) {
      const validCoords = {};
      for (const [key, value] of Object.entries(coords)) {
        // Só adiciona se a coordenada for válida (não é 0,0)
        if (value && (value.x !== 0 || value.y !== 0)) {
          validCoords[key] = value;
        }
      }
      // Só adiciona coords ao config se houver pelo menos uma coordenada válida
      if (Object.keys(validCoords).length > 0) {
        config.coords = validCoords;
      }
    }

    await fs.writeFile(
      path.join(workerPath, 'config.json'),
      JSON.stringify(config, null, 2)
    );
    console.log(`   ✅ config.json gerado`);

    // 4. Criar/Atualizar package.json (sempre garantir type: "module")
    const packageJsonPath = path.join(workerPath, 'package.json');
    let packageJson = {
      name: `worker-${device_id}`,
      version: "1.0.0",
      type: "module",
      main: "worker.js",
      scripts: {
        start: "node worker.js"
      },
      dependencies: {
        "axios": "^1.6.0"
      }
    };
    
    // Se já existe, ler e atualizar (garantir type: "module")
    try {
      const existing = JSON.parse(await fs.readFile(packageJsonPath, 'utf8'));
      packageJson = {
        ...existing,
        type: "module", // Sempre garantir type: "module"
        scripts: existing.scripts || { start: "node worker.js" }
      };
      console.log(`   🔄 package.json atualizado`);
    } catch {
      console.log(`   ✅ package.json criado`);
    }
    
    await fs.writeFile(packageJsonPath, JSON.stringify(packageJson, null, 2));

    // 5. Copiar node_modules de outro worker (mais rápido que npm install)
    const nodeModulesPath = path.join(workerPath, 'node_modules');
    try {
      await fs.access(nodeModulesPath);
      console.log(`   ✅ node_modules já existe`);
    } catch {
      // Copiar de device_001 se existir
      const sourceModules = path.join(WORKERS_BASE, 'device_001', 'node_modules');
      try {
        await execAsync(`cp -r ${sourceModules} ${workerPath}/`);
        console.log(`   ✅ node_modules copiado de device_001`);
      } catch {
        // Se não conseguir copiar, rodar npm install
        console.log(`   📦 Instalando dependências...`);
        await execAsync(`cd ${workerPath} && npm install --production`);
        console.log(`   ✅ npm install concluído`);
      }
    }

    // 6. Parar worker existente no PM2 (se houver)
    const pm2Name = `worker-${workerNumber}`;
    try {
      await execAsync(`pm2 delete ${pm2Name} 2>/dev/null || true`);
      console.log(`   🔄 Worker anterior removido do PM2`);
    } catch {
      // Ignora se não existir
    }

    // 7. Iniciar worker com PM2
    try {
      await execAsync(`cd ${workerPath} && pm2 start worker.js --name ${pm2Name}`);
      console.log(`   ✅ Worker iniciado no PM2 como ${pm2Name}`);
    } catch (err) {
      console.log(`   ❌ Erro ao iniciar PM2: ${err.message}`);
      return res.status(500).json({ 
        success: false, 
        error: `Erro ao iniciar PM2: ${err.message}`,
        workerCreated: true,
        workerPath
      });
    }

    // 8. Salvar PM2
    try {
      await execAsync('pm2 save');
      console.log(`   ✅ PM2 salvo`);
    } catch {
      console.log(`   ⚠️ Aviso: pm2 save falhou`);
    }

    // 9. Registrar device no deviceManager
    deviceManager.registerDevice(device_id, {
      adbDevice: ip_adb,
      workerPath,
      pm2Name,
      createdAt: new Date().toISOString()
    });

    console.log(`🎉 Worker ${device_id} criado e iniciado com sucesso!`);

    res.json({
      success: true,
      message: `Worker ${device_id} criado e iniciado com sucesso!`,
      worker: {
        device_id,
        ip_adb,
        workerPath,
        pm2Name,
        config
      }
    });

  } catch (error) {
    console.error('❌ Erro ao criar worker:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// =======================================================
// GET /worker/list - Lista todos os workers (PM2)
// =======================================================
router.get('/list', async (req, res) => {
  try {
    const { stdout } = await execAsync('pm2 jlist');
    const pm2List = JSON.parse(stdout);
    
    const workers = pm2List
      .filter(p => p.name.startsWith('worker-'))
      .map(p => ({
        name: p.name,
        status: p.pm2_env.status,
        uptime: p.pm2_env.pm_uptime,
        restarts: p.pm2_env.restart_time,
        memory: Math.round(p.monit.memory / 1024 / 1024) + 'MB',
        cpu: p.monit.cpu + '%'
      }));

    res.json({ success: true, workers });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// =======================================================
// POST /worker/:deviceId/stop - Para um worker
// =======================================================
router.post('/:deviceId/stop', async (req, res) => {
  try {
    const { deviceId } = req.params;
    const workerNumber = deviceId.replace(/\D/g, '') || '999';
    const pm2Name = `worker-${workerNumber}`;

    await execAsync(`pm2 stop ${pm2Name}`);
    
    res.json({ success: true, message: `Worker ${pm2Name} parado` });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// =======================================================
// POST /worker/:deviceId/start - Inicia um worker
// =======================================================
router.post('/:deviceId/start', async (req, res) => {
  try {
    const { deviceId } = req.params;
    const workerNumber = deviceId.replace(/\D/g, '') || '999';
    const pm2Name = `worker-${workerNumber}`;

    await execAsync(`pm2 start ${pm2Name}`);
    
    res.json({ success: true, message: `Worker ${pm2Name} iniciado` });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// =======================================================
// POST /worker/:deviceId/restart - Reinicia um worker
// =======================================================
router.post('/:deviceId/restart', async (req, res) => {
  try {
    const { deviceId } = req.params;
    const workerNumber = deviceId.replace(/\D/g, '') || '999';
    const pm2Name = `worker-${workerNumber}`;

    await execAsync(`pm2 restart ${pm2Name}`);
    
    res.json({ success: true, message: `Worker ${pm2Name} reiniciado` });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

// =======================================================
// DELETE /worker/:deviceId - Remove um worker completamente
// =======================================================
router.delete('/:deviceId', async (req, res) => {
  try {
    const { deviceId } = req.params;
    const workerNumber = deviceId.replace(/\D/g, '') || '999';
    const pm2Name = `worker-${workerNumber}`;
    const workerPath = path.join(WORKERS_BASE, deviceId);

    // 1. Parar e remover do PM2
    try {
      await execAsync(`pm2 delete ${pm2Name}`);
      await execAsync('pm2 save');
    } catch {
      // Ignora se não existir
    }

    // 2. Remover pasta (opcional - manter para backup?)
    const { deleteFiles } = req.body || {};
    if (deleteFiles) {
      await execAsync(`rm -rf ${workerPath}`);
    }

    // 3. Remover do deviceManager
    deviceManager.removeDevice(deviceId);

    res.json({ 
      success: true, 
      message: `Worker ${deviceId} removido`,
      filesDeleted: deleteFiles || false
    });
  } catch (error) {
    res.status(500).json({ success: false, error: error.message });
  }
});

module.exports = router;

