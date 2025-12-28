#!/bin/bash
# ==============================================
# DEPLOY COMPLETO - DASHBOARD + WORKER
# Cole este script inteiro na VM depois de conectar
# ==============================================

echo "🚀 Iniciando deploy..."

# 1. Para os containers
echo "⏹️ Parando containers..."
cd /opt/dispatcher
docker-compose down 2>/dev/null

# 2. Para o worker
echo "⏹️ Parando worker..."
pkill -f "node worker.js" 2>/dev/null

# 3. Cria pasta public
echo "📁 Criando pasta public..."
mkdir -p /opt/dispatcher/src/public

# 4. Atualiza server.js
echo "📝 Atualizando server.js..."
cat > /opt/dispatcher/src/server.js << 'SERVEREOF'
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const path = require('path');
const taskRoutes = require('./routes/task');
const deviceManager = require('./services/deviceManager');
const queue = require('./services/queue');

const app = express();
const PORT = process.env.PORT || 3000;

// Middlewares
app.use(cors());
app.use(express.json());

// Servir arquivos estáticos do dashboard
app.use('/dashboard', express.static(path.join(__dirname, 'public')));

// Rotas
app.use('/task', taskRoutes);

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
      const lastSeen = new Date(device.lastSeen);
      const now = new Date();
      const isOnline = (now - lastSeen) < 60000;
      
      result.push({
        ...device,
        pending,
        isOnline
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
SERVEREOF

# 5. Atualiza deviceManager.js
echo "📝 Atualizando deviceManager.js..."
cat > /opt/dispatcher/src/services/deviceManager.js << 'DMEOF'
/**
 * Gerenciador de estado dos devices
 * Mantém informações sobre cada device conectado
 */

const devices = {};

// Estados possíveis do device
const DEVICE_STATUS = {
  IDLE: 'idle',
  BUSY: 'busy',
  OFFLINE: 'offline',
  ERROR: 'error'
};

function registerDevice(deviceId, info = {}) {
  devices[deviceId] = {
    id: deviceId,
    status: DEVICE_STATUS.IDLE,
    lastSeen: new Date().toISOString(),
    registeredAt: devices[deviceId]?.registeredAt || new Date().toISOString(),
    ...info
  };
  return devices[deviceId];
}

function updateDeviceStatus(deviceId, status) {
  if (!devices[deviceId]) {
    registerDevice(deviceId);
  }
  devices[deviceId].status = status;
  devices[deviceId].lastSeen = new Date().toISOString();
  return devices[deviceId];
}

function heartbeat(deviceId, info = {}) {
  if (!devices[deviceId]) {
    registerDevice(deviceId, info);
  }
  devices[deviceId].lastSeen = new Date().toISOString();
  devices[deviceId] = { ...devices[deviceId], ...info };
  return devices[deviceId];
}

function updateDeviceInfo(deviceId, deviceInfo = {}, busy = false, currentTaskId = null) {
  if (!devices[deviceId]) {
    registerDevice(deviceId);
  }
  
  devices[deviceId].lastSeen = new Date().toISOString();
  devices[deviceId].deviceInfo = deviceInfo;
  devices[deviceId].busy = busy;
  devices[deviceId].currentTaskId = currentTaskId;
  
  if (busy) {
    devices[deviceId].status = DEVICE_STATUS.BUSY;
  } else {
    devices[deviceId].status = DEVICE_STATUS.IDLE;
  }
  
  return devices[deviceId];
}

function getStats() {
  const deviceList = Object.values(devices);
  return {
    total: deviceList.length,
    online: deviceList.filter(d => {
      const lastSeen = new Date(d.lastSeen);
      const now = new Date();
      return (now - lastSeen) < 60000;
    }).length,
    busy: deviceList.filter(d => d.status === DEVICE_STATUS.BUSY).length,
    idle: deviceList.filter(d => d.status === DEVICE_STATUS.IDLE).length
  };
}

function getDevice(deviceId) {
  return devices[deviceId] || null;
}

function getAllDevices() {
  return { ...devices };
}

function isDeviceAvailable(deviceId) {
  const device = devices[deviceId];
  if (!device) return true;
  return device.status === DEVICE_STATUS.IDLE;
}

function removeDevice(deviceId) {
  delete devices[deviceId];
}

module.exports = {
  DEVICE_STATUS,
  registerDevice,
  updateDeviceStatus,
  heartbeat,
  updateDeviceInfo,
  getDevice,
  getAllDevices,
  isDeviceAvailable,
  removeDevice,
  getStats
};
DMEOF

# 6. Cria dashboard HTML
echo "📝 Criando dashboard..."
cat > /opt/dispatcher/src/public/index.html << 'HTMLEOF'
<!DOCTYPE html>
<html lang="pt-BR">
<head>
  <meta charset="UTF-8">
  <meta name="viewport" content="width=device-width, initial-scale=1.0">
  <title>📱 ADB WhatsApp - Dashboard</title>
  <style>
    * { margin: 0; padding: 0; box-sizing: border-box; }
    :root {
      --bg-primary: #0a0a0a;
      --bg-secondary: #111111;
      --bg-card: #1a1a1a;
      --border: #2a2a2a;
      --text-primary: #ffffff;
      --text-secondary: #888888;
      --accent: #00ff88;
      --accent-dim: #00cc6a;
      --danger: #ff4444;
      --warning: #ffaa00;
      --success: #00ff88;
    }
    body {
      font-family: 'Segoe UI', system-ui, sans-serif;
      background: var(--bg-primary);
      color: var(--text-primary);
      min-height: 100vh;
    }
    .header {
      background: var(--bg-secondary);
      border-bottom: 1px solid var(--border);
      padding: 1rem 2rem;
      display: flex;
      justify-content: space-between;
      align-items: center;
    }
    .header h1 { font-size: 1.5rem; color: var(--accent); }
    .header-stats { display: flex; gap: 2rem; }
    .stat-item { text-align: center; }
    .stat-value { font-size: 1.5rem; font-weight: bold; color: var(--accent); }
    .stat-label { font-size: 0.75rem; color: var(--text-secondary); text-transform: uppercase; }
    .main { padding: 2rem; max-width: 1400px; margin: 0 auto; }
    .section { margin-bottom: 2rem; }
    .section-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem; }
    .section-title { font-size: 1.25rem; }
    .device-grid { display: grid; grid-template-columns: repeat(auto-fill, minmax(350px, 1fr)); gap: 1rem; }
    .device-card {
      background: var(--bg-card);
      border: 1px solid var(--border);
      border-radius: 12px;
      padding: 1.5rem;
      transition: all 0.2s;
    }
    .device-card:hover { border-color: var(--accent-dim); }
    .device-card.offline { opacity: 0.6; }
    .device-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 1rem; }
    .device-name { font-size: 1.1rem; font-weight: 600; }
    .device-status { display: flex; align-items: center; gap: 0.5rem; font-size: 0.85rem; }
    .status-dot { width: 8px; height: 8px; border-radius: 50%; animation: pulse 2s infinite; }
    .status-dot.online { background: var(--success); }
    .status-dot.busy { background: var(--warning); }
    .status-dot.offline { background: var(--danger); animation: none; }
    @keyframes pulse { 0%, 100% { opacity: 1; } 50% { opacity: 0.5; } }
    .device-info { display: grid; grid-template-columns: 1fr 1fr; gap: 0.75rem; margin-bottom: 1rem; }
    .info-item { display: flex; align-items: center; gap: 0.5rem; font-size: 0.9rem; color: var(--text-secondary); }
    .info-item .value { color: var(--text-primary); }
    .battery { display: flex; align-items: center; gap: 0.5rem; }
    .battery-bar { width: 30px; height: 14px; border: 1px solid var(--text-secondary); border-radius: 2px; position: relative; overflow: hidden; }
    .battery-level { height: 100%; background: var(--success); }
    .battery-level.low { background: var(--danger); }
    .battery-level.medium { background: var(--warning); }
    .task-stats { display: flex; gap: 1rem; padding-top: 1rem; border-top: 1px solid var(--border); }
    .task-stat { flex: 1; text-align: center; padding: 0.5rem; background: var(--bg-secondary); border-radius: 8px; }
    .task-stat-value { font-size: 1.25rem; font-weight: bold; color: var(--accent); }
    .task-stat-label { font-size: 0.7rem; color: var(--text-secondary); text-transform: uppercase; }
    .device-actions { display: flex; gap: 0.5rem; margin-top: 1rem; }
    .btn { flex: 1; padding: 0.5rem 1rem; border: none; border-radius: 6px; cursor: pointer; font-size: 0.85rem; transition: all 0.2s; }
    .btn-primary { background: var(--accent); color: var(--bg-primary); }
    .btn-primary:hover { background: var(--accent-dim); }
    .btn-secondary { background: var(--bg-secondary); color: var(--text-primary); border: 1px solid var(--border); }
    .btn-danger { background: transparent; color: var(--danger); border: 1px solid var(--danger); }
    .btn-danger:hover { background: var(--danger); color: white; }
    .modal { display: none; position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.8); justify-content: center; align-items: center; z-index: 1000; }
    .modal.active { display: flex; }
    .modal-content { background: var(--bg-card); border: 1px solid var(--border); border-radius: 12px; padding: 2rem; width: 90%; max-width: 500px; }
    .modal-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 1.5rem; }
    .modal-close { background: none; border: none; color: var(--text-secondary); font-size: 1.5rem; cursor: pointer; }
    .form-group { margin-bottom: 1rem; }
    .form-label { display: block; margin-bottom: 0.5rem; color: var(--text-secondary); font-size: 0.9rem; }
    .form-input, .form-select, .form-textarea { width: 100%; padding: 0.75rem; background: var(--bg-secondary); border: 1px solid var(--border); border-radius: 6px; color: var(--text-primary); font-size: 1rem; }
    .form-textarea { min-height: 100px; resize: vertical; }
    .empty-state { text-align: center; padding: 3rem; color: var(--text-secondary); }
    .empty-state-icon { font-size: 3rem; margin-bottom: 1rem; }
    .loading { text-align: center; padding: 2rem; color: var(--text-secondary); }
    .spinner { width: 40px; height: 40px; border: 3px solid var(--border); border-top-color: var(--accent); border-radius: 50%; animation: spin 1s linear infinite; margin: 0 auto 1rem; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .toast { position: fixed; bottom: 2rem; right: 2rem; background: var(--bg-card); border: 1px solid var(--accent); border-radius: 8px; padding: 1rem 1.5rem; display: none; }
    .toast.active { display: block; }
  </style>
</head>
<body>
  <header class="header">
    <h1>📱 ADB WhatsApp Dashboard</h1>
    <div class="header-stats">
      <div class="stat-item"><div class="stat-value" id="stat-total">-</div><div class="stat-label">Devices</div></div>
      <div class="stat-item"><div class="stat-value" id="stat-online">-</div><div class="stat-label">Online</div></div>
      <div class="stat-item"><div class="stat-value" id="stat-busy">-</div><div class="stat-label">Busy</div></div>
    </div>
  </header>
  <main class="main">
    <section class="section">
      <div class="section-header">
        <h2 class="section-title">📱 Devices</h2>
        <button class="btn btn-primary" onclick="openSendModal()">✉️ Enviar Mensagem</button>
      </div>
      <div id="devices-container" class="device-grid">
        <div class="loading"><div class="spinner"></div><p>Carregando devices...</p></div>
      </div>
    </section>
  </main>
  <div class="modal" id="send-modal">
    <div class="modal-content">
      <div class="modal-header">
        <h3>✉️ Enviar Mensagem</h3>
        <button class="modal-close" onclick="closeModal('send-modal')">&times;</button>
      </div>
      <form onsubmit="sendMessage(event)">
        <div class="form-group"><label class="form-label">Device</label><select class="form-select" id="send-device" required><option value="">Selecione...</option></select></div>
        <div class="form-group"><label class="form-label">Telefone (com DDI)</label><input type="text" class="form-input" id="send-phone" placeholder="5511999999999" required></div>
        <div class="form-group"><label class="form-label">Mensagem</label><textarea class="form-textarea" id="send-message" placeholder="Olá! 😀" required></textarea></div>
        <button type="submit" class="btn btn-primary" style="width:100%">Enviar</button>
      </form>
    </div>
  </div>
  <div class="toast" id="toast"></div>
  <script>
    const API_URL = window.location.origin;
    let devices = [];
    async function loadDevices() {
      try {
        const res = await fetch(API_URL + '/devices');
        const data = await res.json();
        if (data.success) { devices = data.devices; renderDevices(devices); updateStats(data.stats); }
      } catch (err) { console.error(err); }
    }
    function updateStats(stats) {
      document.getElementById('stat-total').textContent = stats.total;
      document.getElementById('stat-online').textContent = stats.online;
      document.getElementById('stat-busy').textContent = stats.busy;
    }
    function renderDevices(devices) {
      const container = document.getElementById('devices-container');
      if (devices.length === 0) {
        container.innerHTML = '<div class="empty-state"><div class="empty-state-icon">📱</div><p>Nenhum device conectado</p><p style="font-size:0.9rem;margin-top:0.5rem">Inicie um worker para aparecer aqui</p></div>';
        return;
      }
      container.innerHTML = devices.map(device => {
        const info = device.deviceInfo || {};
        const battery = info.battery || '-';
        const batteryClass = battery < 20 ? 'low' : battery < 50 ? 'medium' : '';
        const network = info.network === 'wifi' ? '📶 WiFi' : info.network === 'mobile' ? '📱 4G' : '❓';
        const ip = info.ip || '-';
        const model = info.model || 'Desconhecido';
        const android = info.android || '-';
        const storage = info.storage ? info.storage.used + '/' + info.storage.total + 'GB' : '-';
        const statusText = device.isOnline ? (device.busy ? 'Ocupado' : 'Online') : 'Offline';
        const statusClass = device.isOnline ? (device.busy ? 'busy' : 'online') : 'offline';
        return '<div class="device-card ' + (!device.isOnline ? 'offline' : '') + '">' +
          '<div class="device-header"><span class="device-name">📱 ' + device.id + '</span><div class="device-status"><span class="status-dot ' + statusClass + '"></span>' + statusText + '</div></div>' +
          '<div class="device-info">' +
          '<div class="info-item"><span>🔋</span><div class="battery"><div class="battery-bar"><div class="battery-level ' + batteryClass + '" style="width:' + battery + '%"></div></div><span class="value">' + battery + '%</span></div></div>' +
          '<div class="info-item"><span>' + (info.batteryStatus === 'charging' ? '⚡ Carregando' : '') + '</span></div>' +
          '<div class="info-item"><span>📶</span><span class="value">' + network + '</span></div>' +
          '<div class="info-item"><span>🌐</span><span class="value">' + ip + '</span></div>' +
          '<div class="info-item"><span>📱</span><span class="value">' + model + '</span></div>' +
          '<div class="info-item"><span>🤖</span><span class="value">Android ' + android + '</span></div>' +
          '<div class="info-item"><span>💾</span><span class="value">' + storage + '</span></div>' +
          '</div>' +
          '<div class="task-stats"><div class="task-stat"><div class="task-stat-value">' + (device.pending || 0) + '</div><div class="task-stat-label">Pendentes</div></div></div>' +
          '<div class="device-actions"><button class="btn btn-secondary" onclick="alert(\'Em breve\')">📋 Detalhes</button><button class="btn btn-danger" onclick="removeDevice(\'' + device.id + '\')">🗑️ Remover</button></div>' +
          '</div>';
      }).join('');
      const select = document.getElementById('send-device');
      select.innerHTML = '<option value="">Selecione...</option>' + devices.filter(d => d.isOnline).map(d => '<option value="' + d.id + '">' + d.id + '</option>').join('');
    }
    function openSendModal() { document.getElementById('send-modal').classList.add('active'); }
    function closeModal(id) { document.getElementById(id).classList.remove('active'); }
    async function sendMessage(e) {
      e.preventDefault();
      const deviceId = document.getElementById('send-device').value;
      const phone = document.getElementById('send-phone').value;
      const message = document.getElementById('send-message').value;
      try {
        const res = await fetch(API_URL + '/task', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ deviceId, action: 'send_message', payload: { phone, message } })
        });
        const data = await res.json();
        if (data.success) { showToast('✅ Mensagem adicionada!'); closeModal('send-modal'); loadDevices(); }
        else showToast('❌ Erro: ' + data.error);
      } catch { showToast('❌ Erro ao enviar'); }
    }
    async function removeDevice(deviceId) {
      if (!confirm('Remover ' + deviceId + '?')) return;
      try { await fetch(API_URL + '/device/' + deviceId, { method: 'DELETE' }); showToast('✅ Removido'); loadDevices(); } catch {}
    }
    function showToast(msg) { const t = document.getElementById('toast'); t.textContent = msg; t.classList.add('active'); setTimeout(() => t.classList.remove('active'), 3000); }
    loadDevices();
    setInterval(loadDevices, 5000);
    document.querySelectorAll('.modal').forEach(m => m.addEventListener('click', e => { if (e.target === m) m.classList.remove('active'); }));
  </script>
</body>
</html>
HTMLEOF

# 7. Rebuild e reinicia dispatcher
echo "🔄 Reiniciando dispatcher..."
cd /opt/dispatcher
docker-compose up -d --build

# 8. Aguarda subir
echo "⏳ Aguardando dispatcher subir..."
sleep 10

# 9. Testa
echo "🧪 Testando..."
curl -s http://localhost:3000/health | head -c 100
echo ""

echo ""
echo "✅ DISPATCHER ATUALIZADO!"
echo "📊 Dashboard: http://192.168.10.61:3000/dashboard"
echo ""
echo "Agora vamos atualizar o worker..."
echo ""

# 10. Atualiza worker
cd /opt/workers/device_001
pkill -f "node worker.js" 2>/dev/null
sleep 2

cat > worker.js << 'WORKEREOF'
import axios from "axios";
import { exec } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const config = JSON.parse(fs.readFileSync(path.join(__dirname, "config.json")));
const { device_id, adb_device, dispatcher_url, poll_interval_ms, retry_max } = config;

const DEFAULT_APP = "com.whatsapp.w4b";

function getDefaultSpeed() {
  const hora = new Date().getHours();
  if (hora >= 7 && hora <= 11) return { min: 60, max: 180 };
  if (hora >= 12 && hora <= 17) return { min: 80, max: 250 };
  if (hora >= 18 && hora <= 22) return { min: 120, max: 350 };
  return { min: 180, max: 450 };
}

let busy = false;
let currentTaskId = null;
let shuttingDown = false;

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function log(emoji, msg) { console.log("[" + new Date().toISOString().substr(11, 8) + "] " + emoji + " " + msg); }

function adb(cmd) {
  return new Promise((resolve, reject) => {
    exec("adb -s " + adb_device + " " + cmd, { timeout: 30000 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(stderr || err.message));
      resolve(stdout.trim());
    });
  });
}

async function getDeviceInfo() {
  const info = { battery: null, batteryStatus: null, network: null, ip: null, model: null, android: null, storage: null, lastUpdate: new Date().toISOString() };
  try {
    const batteryOut = await adb("shell dumpsys battery");
    const levelMatch = batteryOut.match(/level:\s*(\d+)/);
    const statusMatch = batteryOut.match(/status:\s*(\d+)/);
    if (levelMatch) info.battery = parseInt(levelMatch[1]);
    if (statusMatch) { const s = parseInt(statusMatch[1]); info.batteryStatus = s === 2 ? "charging" : s === 5 ? "full" : "discharging"; }
  } catch {}
  try { const w = await adb("shell settings get global wifi_on"); info.network = w.trim() === "1" ? "wifi" : "mobile"; } catch {}
  try { const ipOut = await adb("shell ip addr show wlan0"); const m = ipOut.match(/inet\s+(\d+\.\d+\.\d+\.\d+)/); if (m) info.ip = m[1]; } catch {}
  try { info.model = await adb("shell getprop ro.product.model"); } catch {}
  try { info.android = await adb("shell getprop ro.build.version.release"); } catch {}
  try { const df = await adb("shell df /data | tail -1"); const m = df.match(/(\d+)\s+(\d+)\s+(\d+)\s+(\d+)%/); if (m) info.storage = { used: Math.round(parseInt(m[2])/1024/1024), total: Math.round(parseInt(m[1])/1024/1024), percent: parseInt(m[4]) }; } catch {}
  return info;
}

async function sendHeartbeat() {
  try {
    const deviceInfo = await getDeviceInfo();
    await axios.post(dispatcher_url + "/device/" + device_id + "/heartbeat", { deviceInfo, busy, currentTaskId }, { timeout: 5000 });
  } catch {}
}

async function pullTask() {
  try { const res = await axios.get(dispatcher_url + "/task/" + device_id + "/next", { timeout: 5000 }); if (res.data.success && res.data.task) return res.data.task; return null; } catch { return null; }
}

async function reportSuccess(taskId, result = {}) { try { await axios.post(dispatcher_url + "/task/" + taskId + "/complete", { result }, { timeout: 5000 }); log("OK", "Task " + taskId.substr(0, 8) + "... SUCESSO"); } catch {} }
async function reportFailure(taskId, error = {}, requeue = false) { try { await axios.post(dispatcher_url + "/task/" + taskId + "/fail", { error, requeue }, { timeout: 5000 }); log("X", "Task " + taskId.substr(0, 8) + "... FALHA"); } catch {} }

async function digitarCaractere(c) { const escaped = c.replace(/'/g, "'\\''"); await adb("shell \"am broadcast -a ADB_INPUT_TEXT --es msg '" + escaped + "'\""); }

async function digitarHumano(texto, speedConfig) {
  const speed = speedConfig || getDefaultSpeed();
  const delayMin = speed.min || 80, delayMax = speed.max || 250, erroChance = speed.errorChance || 6;
  log("TECLADO", "Vel: " + delayMin + "-" + delayMax + "ms");
  if (speed.instant) { const escaped = texto.replace(/'/g, "'\\''"); await adb("shell \"am broadcast -a ADB_INPUT_TEXT --es msg '" + escaped + "'\""); return; }
  const chars = Array.from(texto);
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    if (/[a-zA-Z]/.test(c) && Math.random() * 100 < erroChance) { await digitarCaractere("x"); await sleep(100); await adb("shell input keyevent 67"); await sleep(150); }
    await digitarCaractere(c);
    let delay = delayMin + Math.random() * (delayMax - delayMin);
    if (c === " ") delay = delay * 2 + Math.random() * 200;
    await sleep(delay);
  }
}

async function abrirConversa(phone, app) { await adb('shell am start -a android.intent.action.VIEW -d "https://api.whatsapp.com/send?phone=' + phone + '" ' + (app || DEFAULT_APP)); }
async function ativarADBKeyboard() { try { await adb("shell ime set com.android.adbkeyboard/.AdbIME"); } catch {} }

async function sendMsg(phone, msg, devicePhone, app, speed) {
  log("MSG", "Enviando para " + phone);
  await ativarADBKeyboard();
  await abrirConversa(phone, app); await sleep(3000);
  await adb("shell input tap 1345 1006"); await sleep(300);
  await adb("shell input tap 1345 1006"); await sleep(1000);
  await digitarHumano(msg, speed); await sleep(600);
  await adb("shell input keyevent 66"); await sleep(1000);
  if (devicePhone) { await abrirConversa(devicePhone, app); await sleep(1000); }
  log("OK", "Enviado para " + phone);
  return { sent: true, type: "message", phone };
}

async function sendImage(phone, imageX, imageY, caption, viewonce, devicePhone, app, speed) {
  log("IMG", "Enviando imagem para " + phone);
  if (caption) await ativarADBKeyboard();
  await abrirConversa(phone, app); await sleep(3000);
  await adb("shell input tap 508 1465"); await sleep(1500);
  await adb("shell input tap 440 961"); await sleep(2000);
  await adb("shell input tap 361 794"); await sleep(1500);
  await adb("shell input tap 340 1250"); await sleep(2000);
  await adb("shell input tap " + imageX + " " + imageY); await sleep(2000);
  if (caption && caption.trim()) { await adb("shell input tap 175 1454"); await sleep(1000); await digitarHumano(caption, speed); await sleep(500); }
  if (viewonce === true) { await adb("shell input tap 572 1426"); await sleep(1000); }
  await adb("shell input tap 658 1455"); await sleep(2000);
  if (devicePhone) { await abrirConversa(devicePhone, app); await sleep(1000); }
  return { sent: true, type: "image", phone };
}

async function loop() {
  if (busy || shuttingDown) return;
  const task = await pullTask();
  if (!task) return;
  busy = true; currentTaskId = task.id;
  let success = false, result = null, lastError = null;
  const { devicePhone, app, speed } = task.payload || {};
  for (let i = 1; i <= retry_max; i++) {
    try {
      log("TRY", "Tentativa " + i + "/" + retry_max);
      switch (task.action) {
        case "send_message": case "send_text":
          result = await sendMsg(task.payload.phone, task.payload.message || task.payload.text, devicePhone, app, speed);
          break;
        case "send_image":
          if (!task.payload.imageX || !task.payload.imageY) throw new Error("Precisa imageX e imageY");
          result = await sendImage(task.payload.phone, task.payload.imageX, task.payload.imageY, task.payload.caption, task.payload.viewonce, devicePhone, app, speed);
          break;
        default: throw new Error("Action desconhecida: " + task.action);
      }
      success = true; break;
    } catch (err) { lastError = err; log("ERR", err.message); if (i < retry_max) await sleep(2000); }
  }
  if (success) await reportSuccess(task.id, result);
  else await reportFailure(task.id, { message: lastError?.message }, false);
  busy = false; currentTaskId = null;
}

process.on('SIGINT', async () => {
  log("STOP", "Encerrando..."); shuttingDown = true;
  if (busy) { log("WAIT", "Aguardando task..."); const s = Date.now(); while (busy && Date.now() - s < 30000) await sleep(500); if (busy && currentTaskId) await reportFailure(currentTaskId, { message: "Shutdown" }, false); }
  log("BYE", "Worker encerrado!"); process.exit(0);
});

console.log("\n========================================");
console.log("       ZAP WORKER - ADB WHATSAPP       ");
console.log("========================================");
console.log("  Device ID:    " + device_id);
console.log("  ADB Device:   " + adb_device);
console.log("  Dispatcher:   " + dispatcher_url);
console.log("========================================\n");

try { await axios.get(dispatcher_url + "/health", { timeout: 5000 }); log("OK", "Conectado ao Dispatcher"); } catch (err) { log("X", "Dispatcher offline"); process.exit(1); }
try { const d = await adb("devices"); if (d.includes(adb_device)) log("OK", "ADB: " + adb_device); else log("WARN", "Device nao encontrado"); } catch {}

log("RUN", "Aguardando tasks...\n");
setInterval(loop, poll_interval_ms);
setInterval(sendHeartbeat, 30000);
sendHeartbeat();
WORKEREOF

echo ""
echo "✅ WORKER ATUALIZADO!"
echo ""
echo "Iniciando worker em background..."
nohup node worker.js > worker.log 2>&1 &
sleep 3

echo ""
echo "=========================================="
echo "✅ DEPLOY COMPLETO!"
echo "=========================================="
echo ""
echo "📊 Dashboard: http://192.168.10.61:3000/dashboard"
echo "📋 API:       http://192.168.10.61:3000/devices"
echo ""
echo "Para ver logs do worker:"
echo "  tail -f /opt/workers/device_001/worker.log"
echo ""

