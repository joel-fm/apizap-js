require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const taskRoutes = require('./routes/task');
const workerRoutes = require('./routes/worker');
const deviceManager = require('./services/deviceManager');
const queue = require('./services/queue');

const app = express();
const PORT = process.env.PORT || 3000;

// Middlewares
app.use(cors());
app.use(express.json());

// Servir arquivos estáticos do dashboard com UTF-8
app.use('/dashboard', express.static(path.join(__dirname, 'public'), {
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html')) {
      res.setHeader('Content-Type', 'text/html; charset=utf-8');
    }
  }
}));

// Rotas
app.use('/task', taskRoutes);
app.use('/worker', workerRoutes);

// Health check
app.get('/health', (req, res) => {
  res.json({ 
    status: 'ok', 
    timestamp: new Date().toISOString(),
    service: 'dispatcher'
  });
});

// Status geral - devices e filas
app.get('/status', async (req, res) => {
  try {
    const devices = deviceManager.getAllDevices();
    const queues = {};
    
    for (const deviceId of Object.keys(devices)) {
      queues[deviceId] = {
        pending: await queue.getQueueLength(deviceId),
        device: devices[deviceId]
      };
    }
    
    res.json({
      status: 'ok',
      devices: queues,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// =======================================================
// ROTAS DO DEVICE
// =======================================================

// Heartbeat do device (recebe info de bateria, rede, etc)
app.post('/device/:deviceId/heartbeat', (req, res) => {
  try {
    const { deviceId } = req.params;
    const { deviceInfo, busy, currentTaskId } = req.body;
    
    const device = deviceManager.updateDeviceInfo(deviceId, deviceInfo, busy, currentTaskId);
    res.json({ success: true, device });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Lista todos os devices com info completa
app.get('/devices', async (req, res) => {
  try {
    const devices = deviceManager.getAllDevices();
    const stats = deviceManager.getStats();
    const result = [];
    
    for (const [deviceId, device] of Object.entries(devices)) {
      const pending = await queue.getQueueLength(deviceId);
      const isPaused = await queue.isQueuePaused(deviceId);
      const lastSeen = new Date(device.lastSeen);
      const now = new Date();
      const isOnline = (now - lastSeen) < 60000;
      
      result.push({
        ...device,
        pending,
        isOnline,
        isPaused
      });
    }
    
    res.json({ 
      success: true, 
      devices: result,
      stats,
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Info de um device específico
app.get('/device/:deviceId', async (req, res) => {
  try {
    const { deviceId } = req.params;
    const device = deviceManager.getDevice(deviceId);
    
    if (!device) {
      return res.status(404).json({ success: false, error: 'Device não encontrado' });
    }
    
    const pending = await queue.getQueueLength(deviceId);
    const pendingTasks = await queue.getPendingTasks(deviceId);
    const lastSeen = new Date(device.lastSeen);
    const now = new Date();
    const isOnline = (now - lastSeen) < 60000;
    
    res.json({
      success: true,
      device: {
        ...device,
        pending,
        pendingTasks,
        isOnline
      }
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Remover device
app.delete('/device/:deviceId', (req, res) => {
  try {
    const { deviceId } = req.params;
    deviceManager.removeDevice(deviceId);
    res.json({ success: true, message: 'Device removido' });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// Limpar fila de um device (quando WhatsApp cai/ban)
app.delete('/device/:deviceId/queue', async (req, res) => {
  try {
    const { deviceId } = req.params;
    const { reason, sendWebhook, webhookUrl } = req.body || {};
    
    const result = await queue.clearQueue(deviceId);
    
    // Se solicitado, envia webhook avisando
    if (sendWebhook && webhookUrl) {
      try {
        const axios = require('axios');
        await axios.post(webhookUrl, {
          event: 'queue_cleared',
          deviceId,
          reason: reason || 'manual',
          cleared: result.cleared,
          timestamp: new Date().toISOString()
        }, { timeout: 5000 });
      } catch (webhookErr) {
        console.log('Webhook erro:', webhookErr.message);
      }
    }
    
    res.json({ 
      success: true, 
      message: `Fila limpa: ${result.cleared} tasks removidas`,
      ...result
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// =======================================================
// ALERTA DE WHATSAPP OFFLINE/BANIDO
// =======================================================
app.post('/device/:deviceId/whatsapp-offline', async (req, res) => {
  try {
    const { deviceId } = req.params;
    const { reason, consecutiveErrors, webhookUrl } = req.body || {};
    
    console.log(`⚠️ WhatsApp OFFLINE no device ${deviceId}: ${reason}`);
    
    // Limpa a fila automaticamente
    const result = await queue.clearQueue(deviceId);
    
    // Atualiza status do device
    deviceManager.updateDeviceInfo(deviceId, { whatsappStatus: 'offline', offlineReason: reason });
    
    // Envia webhook se configurado
    if (webhookUrl) {
      try {
        const axios = require('axios');
        await axios.post(webhookUrl, {
          event: 'whatsapp_offline',
          deviceId,
          reason,
          consecutiveErrors,
          queueCleared: result.cleared,
          timestamp: new Date().toISOString()
        }, { timeout: 5000 });
        console.log(`📤 Webhook enviado para ${webhookUrl}`);
      } catch (webhookErr) {
        console.log('Webhook erro:', webhookErr.message);
      }
    }
    
    res.json({ 
      success: true, 
      message: `WhatsApp offline reportado. Fila limpa: ${result.cleared} tasks`,
      ...result
    });
  } catch (error) {
    res.status(500).json({ error: error.message });
  }
});

// =======================================================
// DASHBOARD (redireciona para /dashboard/index.html)
// =======================================================
app.get('/', (req, res) => {
  res.redirect('/dashboard');
});

// Inicialização
async function start() {
  try {
    await queue.connect();
    console.log('✅ Conectado ao Redis');
    
    app.listen(PORT, '0.0.0.0', () => {
      console.log(`🚀 Dispatcher rodando na porta ${PORT}`);
      console.log(`📋 Endpoints:`);
      console.log(`   GET  /dashboard - Dashboard web`);
      console.log(`   GET  /devices - Lista devices`);
      console.log(`   POST /device/:id/heartbeat - Heartbeat`);
      console.log(`   POST /task - Adicionar tarefa`);
      console.log(`   GET  /task/:deviceId/next - Próxima tarefa`);
      console.log(`   GET  /status - Status geral`);
    });
  } catch (error) {
    console.error('❌ Erro ao iniciar:', error);
    process.exit(1);
  }
}

start();
