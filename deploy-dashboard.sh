#!/bin/bash
# =====================================================
# DEPLOY DASHBOARD - Atualiza apenas o index.html
# Cole este script inteiro no terminal da VM (192.168.10.61)
# =====================================================

echo "🚀 Atualizando Dashboard..."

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
      font-family: 'Segoe UI', system-ui, -apple-system, sans-serif;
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
    .section-title { font-size: 1.25rem; color: var(--text-primary); }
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
    .info-item .icon { width: 20px; text-align: center; }
    .info-item .value { color: var(--text-primary); }
    .battery { display: flex; align-items: center; gap: 0.5rem; }
    .battery-bar { width: 30px; height: 14px; border: 1px solid var(--text-secondary); border-radius: 2px; position: relative; overflow: hidden; }
    .battery-bar::after { content: ''; position: absolute; right: -4px; top: 3px; width: 3px; height: 6px; background: var(--text-secondary); border-radius: 0 2px 2px 0; }
    .battery-level { height: 100%; background: var(--success); transition: width 0.3s; }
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
    .btn-secondary:hover { border-color: var(--accent); }
    .btn-danger { background: transparent; color: var(--danger); border: 1px solid var(--danger); }
    .btn-danger:hover { background: var(--danger); color: white; }
    .modal { display: none; position: fixed; top: 0; left: 0; width: 100%; height: 100%; background: rgba(0,0,0,0.8); justify-content: center; align-items: center; z-index: 1000; }
    .modal.active { display: flex; }
    .modal-content { background: var(--bg-card); border: 1px solid var(--border); border-radius: 12px; padding: 2rem; width: 90%; max-width: 500px; }
    .modal-header { display: flex; justify-content: space-between; align-items: center; margin-bottom: 1.5rem; }
    .modal-title { font-size: 1.25rem; }
    .modal-close { background: none; border: none; color: var(--text-secondary); font-size: 1.5rem; cursor: pointer; }
    .form-group { margin-bottom: 1rem; }
    .form-label { display: block; margin-bottom: 0.5rem; color: var(--text-secondary); font-size: 0.9rem; }
    .form-input, .form-select, .form-textarea { width: 100%; padding: 0.75rem; background: var(--bg-secondary); border: 1px solid var(--border); border-radius: 6px; color: var(--text-primary); font-size: 1rem; }
    .form-input:focus, .form-select:focus, .form-textarea:focus { outline: none; border-color: var(--accent); }
    .form-textarea { min-height: 100px; resize: vertical; }
    .empty-state { text-align: center; padding: 3rem; color: var(--text-secondary); }
    .empty-state-icon { font-size: 3rem; margin-bottom: 1rem; }
    .loading { text-align: center; padding: 2rem; color: var(--text-secondary); }
    .spinner { width: 40px; height: 40px; border: 3px solid var(--border); border-top-color: var(--accent); border-radius: 50%; animation: spin 1s linear infinite; margin: 0 auto 1rem; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .toast { position: fixed; bottom: 2rem; right: 2rem; background: var(--bg-card); border: 1px solid var(--accent); border-radius: 8px; padding: 1rem 1.5rem; display: none; animation: slideIn 0.3s; }
    .toast.active { display: block; }
    @keyframes slideIn { from { transform: translateX(100%); opacity: 0; } to { transform: translateX(0); opacity: 1; } }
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
        <div style="display:flex;gap:0.5rem">
          <button class="btn btn-secondary" onclick="openMediaModal()">📥 Download Mídia</button>
          <button class="btn btn-primary" onclick="openSendModal()">✉️ Enviar Mensagem</button>
        </div>
      </div>
      <div id="devices-container" class="device-grid">
        <div class="loading"><div class="spinner"></div><p>Carregando devices...</p></div>
      </div>
    </section>
  </main>

  <!-- Modal Download Mídia -->
  <div class="modal" id="media-modal">
    <div class="modal-content">
      <div class="modal-header">
        <h3 class="modal-title">📥 Download de Mídia</h3>
        <button class="modal-close" onclick="closeModal('media-modal')">&times;</button>
      </div>
      <form onsubmit="downloadMedia(event)">
        <div class="form-group"><label class="form-label">Device</label><select class="form-select" id="media-device" required><option value="">Selecione...</option></select></div>
        <div class="form-group"><label class="form-label">URL do arquivo</label><input type="url" class="form-input" id="media-url" placeholder="https://exemplo.com/audio.mp3" required></div>
        <div class="form-group"><label class="form-label">Nome do arquivo (opcional)</label><input type="text" class="form-input" id="media-filename" placeholder="audio_01.mp3"><small style="color:var(--text-secondary);font-size:0.8rem">Se vazio, usa o nome original da URL</small></div>
        <button type="submit" class="btn btn-primary" style="width:100%">📥 Baixar para Device</button>
      </form>
      <hr style="border-color:var(--border);margin:1.5rem 0">
      <h4 style="margin-bottom:1rem;color:var(--text-secondary)">📦 Download em Lote (todos devices)</h4>
      <form onsubmit="downloadMediaBatch(event)">
        <div class="form-group"><label class="form-label">URL do arquivo</label><input type="url" class="form-input" id="batch-url" placeholder="https://exemplo.com/audio.mp3" required></div>
        <div class="form-group"><label class="form-label">Nome do arquivo (opcional)</label><input type="text" class="form-input" id="batch-filename" placeholder="audio_01.mp3"></div>
        <button type="submit" class="btn btn-secondary" style="width:100%">📦 Baixar em Todos</button>
      </form>
    </div>
  </div>

  <!-- Modal Enviar Mensagem -->
  <div class="modal" id="send-modal">
    <div class="modal-content">
      <div class="modal-header">
        <h3 class="modal-title">✉️ Enviar Mensagem</h3>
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

  <!-- Modal Coordenadas -->
  <div class="modal" id="coords-modal">
    <div class="modal-content" style="max-width: 700px; max-height: 90vh; overflow-y: auto;">
      <div class="modal-header">
        <h3 class="modal-title">📍 Coordenadas - <span id="coords-device-name"></span></h3>
        <button class="modal-close" onclick="closeModal('coords-modal')">&times;</button>
      </div>
      <div id="coords-loading" class="loading"><div class="spinner"></div><p>Carregando coordenadas...</p></div>
      <form id="coords-form" onsubmit="saveCoords(event)" style="display:none">
        <input type="hidden" id="coords-id">
        <input type="hidden" id="coords-device-id">
        <!-- Informações Básicas -->
        <div style="background: var(--bg-secondary); padding: 1rem; border-radius: 8px; margin-bottom: 1rem;">
          <h4 style="color: var(--accent); margin-bottom: 1rem;">📱 Informações Básicas</h4>
          <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 1rem;">
            <div class="form-group" style="margin-bottom: 0;"><label class="form-label">Nome</label><input type="text" class="form-input" id="coords-nome" placeholder="Celular 1"></div>
            <div class="form-group" style="margin-bottom: 0;"><label class="form-label">IP ADB</label><input type="text" class="form-input" id="coords-ip" placeholder="192.168.10.101:5555"></div>
            <div class="form-group" style="margin-bottom: 0;"><label class="form-label">Resolução</label><input type="text" class="form-input" id="coords-resolucao" placeholder="720x1604"></div>
            <div class="form-group" style="margin-bottom: 0; display: flex; align-items: center; gap: 0.5rem; padding-top: 1.5rem;"><input type="checkbox" id="coords-ativo" style="width: 20px; height: 20px;"><label for="coords-ativo" style="color: var(--text-primary);">Ativo</label></div>
          </div>
        </div>
        <!-- Coordenadas em Grid -->
        <div style="display: grid; grid-template-columns: 1fr 1fr; gap: 1rem;">
          <!-- Busca -->
          <div style="background: var(--bg-secondary); padding: 1rem; border-radius: 8px;">
            <h4 style="color: var(--accent); margin-bottom: 1rem;">🔍 Busca</h4>
            <div class="form-group"><label class="form-label">Lupa</label><div style="display: flex; gap: 0.5rem;"><input type="number" class="form-input" id="coords-busca-lupa-x" placeholder="X" style="width: 50%;"><input type="number" class="form-input" id="coords-busca-lupa-y" placeholder="Y" style="width: 50%;"></div></div>
            <div class="form-group"><label class="form-label">Campo</label><div style="display: flex; gap: 0.5rem;"><input type="number" class="form-input" id="coords-busca-campo-x" placeholder="X" style="width: 50%;"><input type="number" class="form-input" id="coords-busca-campo-y" placeholder="Y" style="width: 50%;"></div></div>
            <div class="form-group" style="margin-bottom: 0;"><label class="form-label">1º Resultado</label><div style="display: flex; gap: 0.5rem;"><input type="number" class="form-input" id="coords-primeiro-resultado-x" placeholder="X" style="width: 50%;"><input type="number" class="form-input" id="coords-primeiro-resultado-y" placeholder="Y" style="width: 50%;"></div></div>
          </div>
          <!-- Mensagem -->
          <div style="background: var(--bg-secondary); padding: 1rem; border-radius: 8px;">
            <h4 style="color: var(--accent); margin-bottom: 1rem;">💬 Mensagem</h4>
            <div class="form-group"><label class="form-label">Campo Msg</label><div style="display: flex; gap: 0.5rem;"><input type="number" class="form-input" id="coords-campo-msg-x" placeholder="X" style="width: 50%;"><input type="number" class="form-input" id="coords-campo-msg-y" placeholder="Y" style="width: 50%;"></div></div>
            <div class="form-group"><label class="form-label">Enviar Msg</label><div style="display: flex; gap: 0.5rem;"><input type="number" class="form-input" id="coords-enviar-msg-x" placeholder="X" style="width: 50%;"><input type="number" class="form-input" id="coords-enviar-msg-y" placeholder="Y" style="width: 50%;"></div></div>
            <div class="form-group" style="margin-bottom: 0;"><label class="form-label">Anexo</label><div style="display: flex; gap: 0.5rem;"><input type="number" class="form-input" id="coords-anexo-x" placeholder="X" style="width: 50%;"><input type="number" class="form-input" id="coords-anexo-y" placeholder="Y" style="width: 50%;"></div></div>
          </div>
          <!-- Áudio -->
          <div style="background: var(--bg-secondary); padding: 1rem; border-radius: 8px;">
            <h4 style="color: var(--accent); margin-bottom: 1rem;">🎵 Áudio</h4>
            <div class="form-group"><label class="form-label">Áudio</label><div style="display: flex; gap: 0.5rem;"><input type="number" class="form-input" id="coords-audio-x" placeholder="X" style="width: 50%;"><input type="number" class="form-input" id="coords-audio-y" placeholder="Y" style="width: 50%;"></div></div>
            <div class="form-group" style="margin-bottom: 0;"><label class="form-label">Enviar Áudio</label><div style="display: flex; gap: 0.5rem;"><input type="number" class="form-input" id="coords-enviar-audio-x" placeholder="X" style="width: 50%;"><input type="number" class="form-input" id="coords-enviar-audio-y" placeholder="Y" style="width: 50%;"></div></div>
          </div>
          <!-- Arquivo -->
          <div style="background: var(--bg-secondary); padding: 1rem; border-radius: 8px;">
            <h4 style="color: var(--accent); margin-bottom: 1rem;">📂 Arquivo</h4>
            <div class="form-group"><label class="form-label">Pesquisa Lupa</label><div style="display: flex; gap: 0.5rem;"><input type="number" class="form-input" id="coords-pesquisa-lupa-x" placeholder="X" style="width: 50%;"><input type="number" class="form-input" id="coords-pesquisa-lupa-y" placeholder="Y" style="width: 50%;"></div></div>
            <div class="form-group"><label class="form-label">Pesquisa Campo</label><div style="display: flex; gap: 0.5rem;"><input type="number" class="form-input" id="coords-pesquisa-campo-x" placeholder="X" style="width: 50%;"><input type="number" class="form-input" id="coords-pesquisa-campo-y" placeholder="Y" style="width: 50%;"></div></div>
            <div class="form-group" style="margin-bottom: 0;"><label class="form-label">Arquivo Resultado</label><div style="display: flex; gap: 0.5rem;"><input type="number" class="form-input" id="coords-arquivo-resultado-x" placeholder="X" style="width: 50%;"><input type="number" class="form-input" id="coords-arquivo-resultado-y" placeholder="Y" style="width: 50%;"></div></div>
          </div>
        </div>
        <!-- Compartilhar -->
        <div style="background: var(--bg-secondary); padding: 1rem; border-radius: 8px; margin-top: 1rem;">
          <h4 style="color: var(--accent); margin-bottom: 1rem;">📤 Compartilhar</h4>
          <div style="display: grid; grid-template-columns: 1fr 1fr 1fr; gap: 1rem;">
            <div class="form-group" style="margin-bottom: 0;"><label class="form-label">Confirmar Envio</label><div style="display: flex; gap: 0.5rem;"><input type="number" class="form-input" id="coords-confirmar-envio-x" placeholder="X" style="width: 50%;"><input type="number" class="form-input" id="coords-confirmar-envio-y" placeholder="Y" style="width: 50%;"></div></div>
            <div class="form-group" style="margin-bottom: 0;"><label class="form-label">Confirmar Compartilhar</label><div style="display: flex; gap: 0.5rem;"><input type="number" class="form-input" id="coords-confirmar-compartilhar-x" placeholder="X" style="width: 50%;"><input type="number" class="form-input" id="coords-confirmar-compartilhar-y" placeholder="Y" style="width: 50%;"></div></div>
            <div class="form-group" style="margin-bottom: 0;"><label class="form-label">Caption</label><div style="display: flex; gap: 0.5rem;"><input type="number" class="form-input" id="coords-caption-x" placeholder="X" style="width: 50%;"><input type="number" class="form-input" id="coords-caption-y" placeholder="Y" style="width: 50%;"></div></div>
            <div class="form-group" style="margin-bottom: 0;"><label class="form-label">ViewOnce</label><div style="display: flex; gap: 0.5rem;"><input type="number" class="form-input" id="coords-viewonce-x" placeholder="X" style="width: 50%;"><input type="number" class="form-input" id="coords-viewonce-y" placeholder="Y" style="width: 50%;"></div></div>
            <div class="form-group" style="margin-bottom: 0;"><label class="form-label">Enviar Compartilhar</label><div style="display: flex; gap: 0.5rem;"><input type="number" class="form-input" id="coords-enviar-compartilhar-x" placeholder="X" style="width: 50%;"><input type="number" class="form-input" id="coords-enviar-compartilhar-y" placeholder="Y" style="width: 50%;"></div></div>
          </div>
        </div>
        <button type="submit" class="btn btn-primary" style="width: 100%; margin-top: 1.5rem; padding: 1rem;">💾 Salvar Coordenadas</button>
      </form>
    </div>
  </div>

  <div class="toast" id="toast"></div>

  <script>
    const API_URL = window.location.origin;
    let devices = [];
    const N8N_WEBHOOK_GET = 'https://webhook_1.zapsafe.online/webhook/buscar-device';
    const N8N_WEBHOOK_POST = 'https://webhook_1.zapsafe.online/webhook/salvar-devices';

    async function loadDevices() {
      try {
        const res = await fetch(API_URL + '/devices');
        const data = await res.json();
        if (data.success) { devices = data.devices; renderDevices(devices); updateStats(data.stats); }
      } catch (err) { console.error('Erro:', err); }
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
          '<div class="info-item"><span class="icon">🔋</span><div class="battery"><div class="battery-bar"><div class="battery-level ' + batteryClass + '" style="width:' + battery + '%"></div></div><span class="value">' + battery + '%</span></div></div>' +
          '<div class="info-item"><span class="icon">' + (info.batteryStatus === 'charging' ? '⚡' : '') + '</span><span class="value">' + (info.batteryStatus === 'charging' ? 'Carregando' : '') + '</span></div>' +
          '<div class="info-item"><span class="icon">📶</span><span class="value">' + network + '</span></div>' +
          '<div class="info-item"><span class="icon">🌐</span><span class="value">' + ip + '</span></div>' +
          '<div class="info-item"><span class="icon">📱</span><span class="value">' + model + '</span></div>' +
          '<div class="info-item"><span class="icon">🤖</span><span class="value">Android ' + android + '</span></div>' +
          '<div class="info-item"><span class="icon">💾</span><span class="value">' + storage + '</span></div>' +
          '</div>' +
          '<div class="task-stats"><div class="task-stat"><div class="task-stat-value">' + (device.pending || 0) + '</div><div class="task-stat-label">Pendentes</div></div></div>' +
          '<div class="device-actions"><button class="btn btn-secondary" onclick="viewDevice(\'' + device.id + '\')">📋 Detalhes</button><button class="btn btn-danger" onclick="clearQueue(\'' + device.id + '\')" title="Limpar fila">🧹 Limpar Fila</button></div>' +
          '</div>';
      }).join('');
      const select = document.getElementById('send-device');
      select.innerHTML = '<option value="">Selecione...</option>' + devices.filter(d => d.isOnline).map(d => '<option value="' + d.id + '">' + d.id + '</option>').join('');
    }

    function openSendModal() { document.getElementById('send-modal').classList.add('active'); }
    function openMediaModal() {
      const select = document.getElementById('media-device');
      select.innerHTML = '<option value="">Selecione...</option>' + devices.filter(d => d.isOnline).map(d => '<option value="' + d.id + '">' + d.id + '</option>').join('');
      document.getElementById('media-modal').classList.add('active');
    }
    function closeModal(id) { document.getElementById(id).classList.remove('active'); }

    async function downloadMedia(e) {
      e.preventDefault();
      const deviceId = document.getElementById('media-device').value;
      const url = document.getElementById('media-url').value;
      const filename = document.getElementById('media-filename').value || null;
      try {
        const res = await fetch(API_URL + '/task', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId, action: 'download_media', payload: { url, filename } }) });
        const data = await res.json();
        if (data.success) { showToast('✅ Download adicionado!'); closeModal('media-modal'); loadDevices(); }
        else showToast('❌ Erro: ' + data.error);
      } catch { showToast('❌ Erro ao adicionar download'); }
    }

    async function downloadMediaBatch(e) {
      e.preventDefault();
      const url = document.getElementById('batch-url').value;
      const filename = document.getElementById('batch-filename').value || null;
      const onlineDevices = devices.filter(d => d.isOnline);
      if (onlineDevices.length === 0) { showToast('❌ Nenhum device online'); return; }
      if (!confirm('📦 Baixar em ' + onlineDevices.length + ' devices?')) return;
      let success = 0;
      for (const device of onlineDevices) {
        try {
          const res = await fetch(API_URL + '/task', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId: device.id, action: 'download_media', payload: { url, filename } }) });
          const data = await res.json();
          if (data.success) success++;
        } catch {}
      }
      showToast('✅ Download em ' + success + '/' + onlineDevices.length + ' devices');
      closeModal('media-modal'); loadDevices();
    }

    async function sendMessage(e) {
      e.preventDefault();
      const deviceId = document.getElementById('send-device').value;
      const phone = document.getElementById('send-phone').value;
      const message = document.getElementById('send-message').value;
      try {
        const res = await fetch(API_URL + '/task', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ deviceId, action: 'send_message', payload: { phone, message } }) });
        const data = await res.json();
        if (data.success) { showToast('✅ Mensagem adicionada!'); closeModal('send-modal'); document.getElementById('send-phone').value = ''; document.getElementById('send-message').value = ''; loadDevices(); }
        else showToast('❌ Erro: ' + data.error);
      } catch { showToast('❌ Erro ao enviar'); }
    }

    async function viewDevice(deviceId) {
      document.getElementById('coords-modal').classList.add('active');
      document.getElementById('coords-loading').style.display = 'block';
      document.getElementById('coords-form').style.display = 'none';
      document.getElementById('coords-device-name').textContent = deviceId;
      try {
        const res = await fetch(N8N_WEBHOOK_GET + '?device_id=' + deviceId);
        const data = await res.json();
        if (data && data.length > 0) { fillCoordsForm(data[0]); }
        else { document.getElementById('coords-device-id').value = deviceId; document.getElementById('coords-id').value = ''; showToast('ℹ️ Device não cadastrado. Preencha os dados.'); }
        document.getElementById('coords-loading').style.display = 'none';
        document.getElementById('coords-form').style.display = 'block';
      } catch (err) { console.error('Erro:', err); showToast('❌ Erro ao buscar coordenadas'); closeModal('coords-modal'); }
    }

    function fillCoordsForm(device) {
      document.getElementById('coords-id').value = device.id || '';
      document.getElementById('coords-device-id').value = device.device_id || '';
      document.getElementById('coords-nome').value = device.nome || '';
      document.getElementById('coords-ip').value = device.ip_adb || '';
      document.getElementById('coords-resolucao').value = device.resolucao || '';
      document.getElementById('coords-ativo').checked = device.ativo || false;
      const parseCoord = (jsonStr) => { try { return typeof jsonStr === 'string' ? JSON.parse(jsonStr) : jsonStr || {}; } catch { return {}; } };
      const buscaLupa = parseCoord(device.busca_lupa); document.getElementById('coords-busca-lupa-x').value = buscaLupa.x || ''; document.getElementById('coords-busca-lupa-y').value = buscaLupa.y || '';
      const buscaCampo = parseCoord(device.busca_campo); document.getElementById('coords-busca-campo-x').value = buscaCampo.x || ''; document.getElementById('coords-busca-campo-y').value = buscaCampo.y || '';
      const primeiroResultado = parseCoord(device.primeiro_resultado); document.getElementById('coords-primeiro-resultado-x').value = primeiroResultado.x || ''; document.getElementById('coords-primeiro-resultado-y').value = primeiroResultado.y || '';
      const campoMsg = parseCoord(device.campo_msg); document.getElementById('coords-campo-msg-x').value = campoMsg.x || ''; document.getElementById('coords-campo-msg-y').value = campoMsg.y || '';
      const enviarMsg = parseCoord(device.enviar_msg); document.getElementById('coords-enviar-msg-x').value = enviarMsg.x || ''; document.getElementById('coords-enviar-msg-y').value = enviarMsg.y || '';
      const anexo = parseCoord(device.anexo); document.getElementById('coords-anexo-x').value = anexo.x || ''; document.getElementById('coords-anexo-y').value = anexo.y || '';
      const audio = parseCoord(device.audio); document.getElementById('coords-audio-x').value = audio.x || ''; document.getElementById('coords-audio-y').value = audio.y || '';
      const enviarAudio = parseCoord(device.enviar_audio); document.getElementById('coords-enviar-audio-x').value = enviarAudio.x || ''; document.getElementById('coords-enviar-audio-y').value = enviarAudio.y || '';
      const pesquisaLupa = parseCoord(device.pesquisa_lupa); document.getElementById('coords-pesquisa-lupa-x').value = pesquisaLupa.x || ''; document.getElementById('coords-pesquisa-lupa-y').value = pesquisaLupa.y || '';
      const pesquisaCampo = parseCoord(device.pesquisa_campo); document.getElementById('coords-pesquisa-campo-x').value = pesquisaCampo.x || ''; document.getElementById('coords-pesquisa-campo-y').value = pesquisaCampo.y || '';
      const arquivoResultado = parseCoord(device.arquivo_resultado); document.getElementById('coords-arquivo-resultado-x').value = arquivoResultado.x || ''; document.getElementById('coords-arquivo-resultado-y').value = arquivoResultado.y || '';
      const confirmarEnvio = parseCoord(device.confirmar_envio); document.getElementById('coords-confirmar-envio-x').value = confirmarEnvio.x || ''; document.getElementById('coords-confirmar-envio-y').value = confirmarEnvio.y || '';
      const confirmarCompartilhar = parseCoord(device.confirmar_compartilhar); document.getElementById('coords-confirmar-compartilhar-x').value = confirmarCompartilhar.x || ''; document.getElementById('coords-confirmar-compartilhar-y').value = confirmarCompartilhar.y || '';
      const caption = parseCoord(device.caption_compartilhar); document.getElementById('coords-caption-x').value = caption.x || ''; document.getElementById('coords-caption-y').value = caption.y || '';
      const viewonce = parseCoord(device.viewonce_compartilhar); document.getElementById('coords-viewonce-x').value = viewonce.x || ''; document.getElementById('coords-viewonce-y').value = viewonce.y || '';
      const enviarCompartilhar = parseCoord(device.enviar_compartilhar); document.getElementById('coords-enviar-compartilhar-x').value = enviarCompartilhar.x || ''; document.getElementById('coords-enviar-compartilhar-y').value = enviarCompartilhar.y || '';
    }

    async function saveCoords(e) {
      e.preventDefault();
      const getCoord = (xId, yId) => JSON.stringify({ x: parseInt(document.getElementById(xId).value) || 0, y: parseInt(document.getElementById(yId).value) || 0 });
      const payload = {
        id: document.getElementById('coords-id').value || null,
        device_id: document.getElementById('coords-device-id').value,
        nome: document.getElementById('coords-nome').value,
        ip_adb: document.getElementById('coords-ip').value,
        resolucao: document.getElementById('coords-resolucao').value,
        ativo: document.getElementById('coords-ativo').checked,
        busca_lupa: getCoord('coords-busca-lupa-x', 'coords-busca-lupa-y'),
        busca_campo: getCoord('coords-busca-campo-x', 'coords-busca-campo-y'),
        primeiro_resultado: getCoord('coords-primeiro-resultado-x', 'coords-primeiro-resultado-y'),
        campo_msg: getCoord('coords-campo-msg-x', 'coords-campo-msg-y'),
        enviar_msg: getCoord('coords-enviar-msg-x', 'coords-enviar-msg-y'),
        anexo: getCoord('coords-anexo-x', 'coords-anexo-y'),
        audio: getCoord('coords-audio-x', 'coords-audio-y'),
        enviar_audio: getCoord('coords-enviar-audio-x', 'coords-enviar-audio-y'),
        pesquisa_lupa: getCoord('coords-pesquisa-lupa-x', 'coords-pesquisa-lupa-y'),
        pesquisa_campo: getCoord('coords-pesquisa-campo-x', 'coords-pesquisa-campo-y'),
        arquivo_resultado: getCoord('coords-arquivo-resultado-x', 'coords-arquivo-resultado-y'),
        confirmar_envio: getCoord('coords-confirmar-envio-x', 'coords-confirmar-envio-y'),
        confirmar_compartilhar: getCoord('coords-confirmar-compartilhar-x', 'coords-confirmar-compartilhar-y'),
        caption_compartilhar: getCoord('coords-caption-x', 'coords-caption-y'),
        viewonce_compartilhar: getCoord('coords-viewonce-x', 'coords-viewonce-y'),
        enviar_compartilhar: getCoord('coords-enviar-compartilhar-x', 'coords-enviar-compartilhar-y')
      };
      try {
        const res = await fetch(N8N_WEBHOOK_POST, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
        if (res.ok) { showToast('✅ Coordenadas salvas!'); closeModal('coords-modal'); loadDevices(); }
        else { const data = await res.json(); showToast('❌ Erro: ' + (data.error || 'Erro')); }
      } catch (err) { console.error('Erro:', err); showToast('❌ Erro ao salvar'); }
    }

    async function clearQueue(deviceId) {
      const device = devices.find(d => d.id === deviceId);
      const pending = device?.pending || 0;
      if (pending === 0) { showToast('ℹ️ Fila vazia'); return; }
      if (!confirm('🧹 Limpar fila do ' + deviceId + '?\n\n⚠️ ' + pending + ' mensagens serão removidas!')) return;
      try {
        const res = await fetch(API_URL + '/device/' + deviceId + '/queue', { method: 'DELETE', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ reason: 'manual_dashboard' }) });
        const data = await res.json();
        if (data.success) { showToast('✅ Fila limpa! ' + data.cleared + ' removidas'); loadDevices(); }
        else showToast('❌ Erro: ' + data.error);
      } catch { showToast('❌ Erro ao limpar'); }
    }

    function showToast(msg) { const t = document.getElementById('toast'); t.textContent = msg; t.classList.add('active'); setTimeout(() => t.classList.remove('active'), 3000); }

    loadDevices();
    setInterval(loadDevices, 5000);
    document.querySelectorAll('.modal').forEach(m => m.addEventListener('click', e => { if (e.target === m) m.classList.remove('active'); }));
  </script>
</body>
</html>
HTMLEOF

echo ""
echo "✅ Dashboard atualizado!"
echo ""
echo "📊 Acesse: http://192.168.10.61:3000/dashboard"
echo ""

