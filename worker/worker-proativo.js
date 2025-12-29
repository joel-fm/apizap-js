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
let currentTaskCoords = {};
let shuttingDown = false;
let consecutiveErrors = 0;
const MAX_CONSECUTIVE_ERRORS = 5;
const WEBHOOK_WHATSAPP_OFFLINE = "https://webhook_1.zapsafe.online/webhook/whts-erro-worker1";

// =======================================================
// POLLING ADAPTATIVO - Reduz requests quando fila vazia
// =======================================================
let consecutiveEmptyPolls = 0;
let currentPollInterval = poll_interval_ms;
let pollTimeoutId = null;

const POLL_CONFIG = {
  min: 1000,           // Mínimo: 1s (quando tem tasks)
  normal: poll_interval_ms, // Normal: valor do config (1.5s)
  slow: 5000,          // Lento: 5s (após 10 polls vazios)
  verySlow: 10000,     // Muito lento: 10s (após 30 polls vazios)
  idle: 15000,         // Idle: 15s (após 60 polls vazios - ~1.5 min)
  
  // Thresholds para mudar de velocidade
  slowAfter: 10,       // Polls vazios para ir para slow
  verySlowAfter: 30,   // Polls vazios para ir para very slow  
  idleAfter: 60,       // Polls vazios para ir para idle
};

function updatePollInterval(hasTask) {
  if (hasTask) {
    // Se recebeu task, volta para polling rápido
    if (consecutiveEmptyPolls > 0) {
      log("POLL", `📈 Voltando para polling rápido (tinha ${consecutiveEmptyPolls} polls vazios)`);
    }
    consecutiveEmptyPolls = 0;
    currentPollInterval = POLL_CONFIG.min;
  } else {
    consecutiveEmptyPolls++;
    
    // Ajusta intervalo baseado em quantos polls vazios
    const oldInterval = currentPollInterval;
    
    if (consecutiveEmptyPolls >= POLL_CONFIG.idleAfter) {
      currentPollInterval = POLL_CONFIG.idle;
    } else if (consecutiveEmptyPolls >= POLL_CONFIG.verySlowAfter) {
      currentPollInterval = POLL_CONFIG.verySlow;
    } else if (consecutiveEmptyPolls >= POLL_CONFIG.slowAfter) {
      currentPollInterval = POLL_CONFIG.slow;
    } else {
      currentPollInterval = POLL_CONFIG.normal;
    }
    
    // Log apenas quando muda de intervalo
    if (currentPollInterval !== oldInterval) {
      log("POLL", `📉 Fila vazia (${consecutiveEmptyPolls}x) - polling a cada ${currentPollInterval/1000}s`);
    }
  }
  
  return currentPollInterval;
}

// Função para agendar próximo poll com intervalo adaptativo
function scheduleNextPoll() {
  if (shuttingDown) return;
  
  if (pollTimeoutId) {
    clearTimeout(pollTimeoutId);
  }
  
  pollTimeoutId = setTimeout(async () => {
    await loop();
    scheduleNextPoll();
  }, currentPollInterval);
}

// =======================================================
// MÉTRICAS LOCAIS - Estatísticas do Worker
// =======================================================
const metrics = {
  // Contadores
  tasksProcessed: 0,
  tasksSuccess: 0,
  tasksFailed: 0,
  
  // Por tipo de ação
  byAction: {},
  
  // Tempos (em ms)
  totalProcessingTime: 0,
  lastTaskDuration: 0,
  
  // Sessão
  startTime: Date.now(),
  lastTaskAt: null,
  
  // Erros
  lastError: null,
  errorCount: 0,
};

function trackTaskStart() {
  metrics.lastTaskStartTime = Date.now();
}

function trackTaskEnd(action, success, error = null) {
  const duration = Date.now() - (metrics.lastTaskStartTime || Date.now());
  
  metrics.tasksProcessed++;
  metrics.totalProcessingTime += duration;
  metrics.lastTaskDuration = duration;
  metrics.lastTaskAt = new Date().toISOString();
  
  if (success) {
    metrics.tasksSuccess++;
  } else {
    metrics.tasksFailed++;
    metrics.errorCount++;
    metrics.lastError = {
      message: error?.message || 'Unknown',
      at: new Date().toISOString()
    };
  }
  
  // Contagem por ação
  if (!metrics.byAction[action]) {
    metrics.byAction[action] = { success: 0, failed: 0, totalTime: 0 };
  }
  metrics.byAction[action].totalTime += duration;
  if (success) {
    metrics.byAction[action].success++;
  } else {
    metrics.byAction[action].failed++;
  }
}

function getMetricsSummary() {
  const uptime = Math.round((Date.now() - metrics.startTime) / 1000);
  const avgTime = metrics.tasksProcessed > 0 
    ? Math.round(metrics.totalProcessingTime / metrics.tasksProcessed) 
    : 0;
  const successRate = metrics.tasksProcessed > 0 
    ? Math.round((metrics.tasksSuccess / metrics.tasksProcessed) * 100) 
    : 0;
  
  return {
    uptime: `${Math.floor(uptime / 3600)}h ${Math.floor((uptime % 3600) / 60)}m`,
    tasksProcessed: metrics.tasksProcessed,
    tasksSuccess: metrics.tasksSuccess,
    tasksFailed: metrics.tasksFailed,
    successRate: `${successRate}%`,
    avgProcessingTime: `${avgTime}ms`,
    lastTaskDuration: `${metrics.lastTaskDuration}ms`,
    byAction: metrics.byAction,
    pollInterval: `${currentPollInterval}ms`,
    consecutiveEmptyPolls
  };
}

// =======================================================
// CONFIGURACOES DE HUMANIZACAO (ANTI-BAN)
// =======================================================
const HUMAN_CONFIG = {
  // Delay apos enviar mensagem/midia (ms)
  afterSendDelay: { min: 3000, max: 6000 },
  
  // Delay entre tarefas (ms)
  betweenTasksDelay: { min: 5000, max: 12000 },
  
  // Delay apos abrir conversa (ms)
  afterOpenConversation: { min: 1500, max: 3000 },
  
  // Delay apos clicar em elementos (ms)
  afterTap: { min: 300, max: 800 },
  
  // Velocidade de digitacao (70% mais rapido que original)
  typingSpeed: { min: 42, max: 147 },
  
  // Chance de "pensar" antes de digitar (0-1)
  thinkBeforeTyping: 0.3,
  thinkDelay: { min: 500, max: 2000 },
  
  // Chance de erro de digitacao (0-1) - DESATIVADO para evitar bugs em pesquisas
  typoChance: 0,
};

// Funcao para delay aleatorio humanizado
function humanDelay(config) {
  const delay = Math.floor(Math.random() * (config.max - config.min + 1)) + config.min;
  return sleep(delay);
}

// Flag para evitar verificacoes duplicadas
let lastProactiveCheck = 0;
let isCheckingWhatsApp = false; // Evita verificacoes paralelas
const PROACTIVE_CHECK_INTERVAL = 60000; // Verifica a cada 1 minuto no maximo

// =======================================================
// SISTEMA DE COORDENADAS PERCENTUAIS (MULTI-RESOLUCAO)
// =======================================================

// Resolucao do dispositivo (detectada automaticamente)
let screenWidth = 720;  // Padrao, sera atualizado
let screenHeight = 1600; // Padrao, sera atualizado

// Mapa de coordenadas em PERCENTUAL (0-100)
// Baseado no dispositivo de referencia: 720x1600
const COORDS_PERCENT = {
  // Tela principal do WhatsApp
  busca_lupa:           { x: 25.0,  y: 13.75 },  // 180/720, 220/1600
  busca_campo:          { x: 18.0,  y: 9.25 },   // 130/720, 148/1600
  primeiro_resultado:   { x: 33.3,  y: 17.5 },   // 240/720, 280/1600
  
  // Campo de mensagem (parte inferior da tela)
  campo_msg:            { x: 50.0,  y: 91.5 },   // Centro horizontal, inferior da tela
  enviar_msg:           { x: 93.6,  y: 91.5 },   // Botão enviar mensagem (direita, inferior)
  
  // Anexos
  anexo:                { x: 70.5,  y: 91.5 },   // 508/720, 1465/1600
  galeria:              { x: 61.0,  y: 60.0 },   // 440/720, 961/1600
  documento:            { x: 82.0,  y: 60.3 },   // 590/720, 965/1600
  
  // Selecao de imagem
  recentes:             { x: 50.0,  y: 49.6 },   // 361/720, 794/1600
  downloads:            { x: 47.2,  y: 78.0 },   // 340/720, 1250/1600
  
  // Caption e envio de imagem
  caption_campo:        { x: 24.3,  y: 90.9 },   // 175/720, 1454/1600
  viewonce:             { x: 79.4,  y: 89.1 },   // 572/720, 1426/1600
  enviar_imagem:        { x: 91.4,  y: 90.9 },   // 658/720, 1455/1600
  
  // Pesquisa de documento/audio
  pesquisa_lupa:        { x: 93.0,  y: 8.0 },    // 670/720, 128/1600
  pesquisa_campo:       { x: 18.0,  y: 10.3 },   // 130/720, 165/1600
  arquivo_resultado:    { x: 47.9,  y: 15.0 },   // 345/720, 240/1600
  
  // Envio de audio/documento
  enviar_documento:     { x: 89.5,  y: 90.0 },   // 645/720, 1440/1600
  confirmar_envio:      { x: 77.8,  y: 51.9 },   // 560/720, 830/1600
  
  // Tela de compartilhamento (Intent SEND)
  // Coordenadas mapeadas pelo usuario para 720x1604
  confirmar_compartilhar: { x: 78.6, y: 51.7 },  // Botão OK do popup (x:566, y:830)
  caption_compartilhar: { x: 12.8,  y: 85.0 },   // Campo de legenda (x:92, y:1364)
  enviar_compartilhar:  { x: 91.7,  y: 89.4 },   // Botão enviar (x:660, y:1434)
  viewonce_compartilhar:{ x: 91.7,  y: 84.4 },   // Botão view once (x:660, y:1354)
};

// Coordenadas customizadas do config.json (opcional)
const customCoords = config.coords || {};

// Funcao para detectar resolucao do dispositivo
async function detectarResolucao() {
  try {
    const wmSize = await adb("shell wm size");
    // Formato: "Physical size: 720x1600"
    const match = wmSize.match(/(\d+)x(\d+)/);
    if (match) {
      screenWidth = parseInt(match[1]);
      screenHeight = parseInt(match[2]);
      log("SCREEN", `Resolucao detectada: ${screenWidth}x${screenHeight}`);
      return true;
    }
  } catch (err) {
    log("WARN", "Nao foi possivel detectar resolucao, usando padrao");
  }
  return false;
}

// Funcao principal para tap com coordenadas nomeadas
async function tap(coordName, offsetX = 0, offsetY = 0) {
  let x, y;
  
  // Primeiro verifica se tem coordenada da task atual (prioridade máxima)
  if (typeof currentTaskCoords !== 'undefined' && currentTaskCoords && currentTaskCoords[coordName]) {
    x = currentTaskCoords[coordName].x;
    y = currentTaskCoords[coordName].y;
    log("TAP", `${coordName} [task]: ${x}, ${y}`);
  }
  // Depois verifica se tem coordenada customizada no config.json
  else if (customCoords[coordName]) {
    x = customCoords[coordName].x;
    y = customCoords[coordName].y;
    log("TAP", `${coordName} (custom): ${x}, ${y}`);
  }
  // Senao, usa a coordenada percentual
  else if (COORDS_PERCENT[coordName]) {
    const coord = COORDS_PERCENT[coordName];
    x = Math.round(screenWidth * coord.x / 100) + offsetX;
    y = Math.round(screenHeight * coord.y / 100) + offsetY;
  }
  else {
    throw new Error(`Coordenada desconhecida: ${coordName}`);
  }
  
  await adb(`shell input tap ${x} ${y}`);
}

// Funcao para tap com coordenadas absolutas (para payload dinamico)
async function tapXY(x, y) {
  await adb(`shell input tap ${x} ${y}`);
}

// Funcao para tap com coordenadas percentuais diretas
async function tapPercent(xPercent, yPercent) {
  const x = Math.round(screenWidth * xPercent / 100);
  const y = Math.round(screenHeight * yPercent / 100);
  await adb(`shell input tap ${x} ${y}`);
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }
function log(emoji, msg) { console.log("[" + new Date().toISOString().substr(11, 8) + "] " + emoji + " " + msg); }

// Flag para controle de reconexao
let lastAdbReconnect = 0;
let lastAdbCommand = 0;
const ADB_RECONNECT_INTERVAL = 5000; // Reconecta apenas se passou mais de 5s desde ultimo comando (evita reconexoes desnecessarias)
const VPN_MODE = true; // Ativa modo VPN com reconexoes frequentes

// Verifica se dispositivo está conectado
async function isDeviceConnected() {
  try {
    const devices = await new Promise((resolve, reject) => {
      exec("adb devices", { timeout: 5000 }, (err, stdout) => {
        if (err) return reject(err);
        resolve(stdout);
      });
    });
    // Verifica se dispositivo está na lista E está como "device" (autorizado)
    const isInList = devices.includes(adb_device);
    const isAuthorized = devices.includes("device");
    return isInList && isAuthorized;
  } catch {
    return false;
  }
}

// Verifica se há conexão TCP (mesmo que não autorizada ainda)
async function isDeviceTCPConnected() {
  try {
    const devices = await new Promise((resolve, reject) => {
      exec("adb devices", { timeout: 5000 }, (err, stdout) => {
        if (err) return reject(err);
        resolve(stdout);
      });
    });
    // Aceita se estiver na lista, mesmo que offline ou unauthorized
    return devices.includes(adb_device);
  } catch {
    return false;
  }
}

async function adbReconnect(force = false) {
  const now = Date.now();
  if (!force && now - lastAdbReconnect < ADB_RECONNECT_INTERVAL) return false;
  
  lastAdbReconnect = now;
  // Log silencioso para VPN (muitas reconexoes)
  if (!VPN_MODE) log("RECONECT", "Reconectando ADB a " + adb_device + "...");
  
  // Verifica se já está conectado antes de reconectar
  if (await isDeviceConnected()) {
    return true;
  }
  
  return new Promise((resolve) => {
    // Desconecta apenas se necessário (evita desconectar se já está offline)
    exec("adb disconnect " + adb_device, { timeout: 3000 }, () => {
      // Aguarda um pouco antes de reconectar
      setTimeout(() => {
        exec("adb connect " + adb_device, { timeout: 25000 }, async (err, stdout) => {
          if (stdout && stdout.includes("connected")) {
            // Aguarda mais tempo para conexão estabilizar (aumentado de 1s para 3s)
            await sleep(3000);
            
            // Verifica se realmente conectou e está autorizado
            let connected = await isDeviceConnected();
            
            // Se não está autorizado mas TCP está conectado, tenta warm-up
            if (!connected) {
              const tcpConnected = await isDeviceTCPConnected();
              if (tcpConnected) {
                // Estado intermediário: TCP OK mas não autorizado
                // Tenta um comando simples para forçar autorização/estabilização
                try {
                  await new Promise((resolve, reject) => {
                    exec("adb -s " + adb_device + " shell echo test", { timeout: 5000 }, (err) => {
                      if (err) return reject(err);
                      resolve();
                    });
                  });
                  // Aguarda mais um pouco após warm-up
                  await sleep(2000);
                  // Verifica novamente
                  connected = await isDeviceConnected();
                } catch (warmupErr) {
                  // Warm-up falhou, mas pode estar estabilizando
                  await sleep(2000);
                  connected = await isDeviceConnected();
                }
              }
            }
            
            if (connected) {
              if (!VPN_MODE) log("OK", "ADB reconectado e estabilizado!");
              resolve(true);
            } else {
              // Verifica se pelo menos TCP está conectado (estado intermediário aceitável)
              const tcpConnected = await isDeviceTCPConnected();
              if (tcpConnected) {
                log("WARN", "ADB TCP conectado mas aguardando autorizacao - continuando...");
                // Aceita conexão TCP mesmo sem autorização completa (pode estabilizar durante uso)
                resolve(true);
              } else {
                log("WARN", "ADB conectado mas dispositivo nao encontrado");
                resolve(false);
              }
            }
          } else {
            log("WARN", "Falha na reconexao ADB");
            resolve(false);
          }
        });
      }, 500);
    });
  });
}

function adb(cmd, retryCount = 0) {
  return new Promise(async (resolve, reject) => {
    const MAX_RETRIES = 2;
    
    // Detecta comandos pesados que precisam de timeout maior
    // uiautomator dump pode demorar 10-20s ou mais, especialmente em dispositivos lentos
    const isHeavyCommand = cmd.includes("uiautomator dump") || cmd.includes("uiautomator");
    const commandTimeout = isHeavyCommand ? 60000 : 30000; // 60s para uiautomator, 30s para outros
    
    // VPN Mode: reconecta apenas se passou tempo suficiente desde ultimo comando
    if (VPN_MODE) {
      const now = Date.now();
      if (now - lastAdbCommand > ADB_RECONNECT_INTERVAL) {
        // Verifica se dispositivo está conectado antes de reconectar
        const connected = await isDeviceConnected();
        if (!connected) {
          await adbReconnect(true);
          await sleep(2000); // Aguarda reconexão estabilizar (aumentado de 1s para 2s)
        }
      }
      lastAdbCommand = Date.now();
    }
    
    // Verifica se dispositivo está conectado antes de executar
    const connected = await isDeviceConnected();
    if (!connected && retryCount === 0) {
      // Tenta reconectar uma vez antes de falhar
      const reconnected = await adbReconnect(true);
      if (reconnected) {
        await sleep(2000); // Aguarda reconexão estabilizar (aumentado de 1s para 2s)
        // Retry recursivo
        return resolve(await adb(cmd, retryCount + 1));
      }
    }
    
    // Para comandos pesados, adiciona log de debug e keep-alive
    let keepAliveInterval = null;
    if (isHeavyCommand) {
      log("DEBUG", "Comando pesado detectado, usando timeout de " + (commandTimeout/1000) + "s");
      // Keep-alive: executa um comando simples a cada 5s para manter conexão viva
      keepAliveInterval = setInterval(() => {
        exec("adb -s " + adb_device + " shell echo .", { timeout: 3000 }, (err) => {
          // Ignora erros do keep-alive (não queremos interromper o comando principal)
        });
      }, 5000);
    }
    
    exec("adb -s " + adb_device + " " + cmd, { timeout: commandTimeout }, async (err, stdout, stderr) => {
      // Para keep-alive quando comando terminar
      if (keepAliveInterval) {
        clearInterval(keepAliveInterval);
        keepAliveInterval = null;
      }
      lastAdbCommand = Date.now();
      
      // Se der erro de conexao, tenta reconectar
      const errMsg = stderr || err?.message || "";
      if (err && (errMsg.includes("not found") || errMsg.includes("offline") || errMsg.includes("closed") || errMsg.includes("authorizing"))) {
        // Aumenta número de retries para conexões instáveis
        const maxRetries = errMsg.includes("not found") ? 4 : MAX_RETRIES;
        
        if (retryCount >= maxRetries) {
          // Em vez de rejeitar, tenta uma última reconexão forçada
          log("WARN", "ADB erro após " + maxRetries + " tentativas, tentando reconexão forçada...");
          await adbReconnect(true);
          await sleep(5000); // Aumentado de 3s para 5s para dar mais tempo
          
          // Verifica se reconectou antes de rejeitar (aceita TCP também)
          const stillConnected = await isDeviceConnected();
          const tcpConnected = await isDeviceTCPConnected();
          if (!stillConnected && !tcpConnected) {
            return reject(new Error("Erro ADB após " + maxRetries + " tentativas: " + errMsg));
          }
          // Se reconectou (mesmo que só TCP), tenta mais uma vez
          if (!stillConnected && tcpConnected) {
            log("WARN", "Conexão TCP OK, tentando estabilizar com comando...");
            await sleep(2000);
          }
          return resolve(await adb(cmd, retryCount + 1));
        }
        
        // Se for "authorizing", aguarda mais tempo antes de reconectar
        if (errMsg.includes("authorizing")) {
          await sleep(3000); // Aguarda 3s para autorização completar
        }
        
        // Para "not found", tenta reconectar com mais agressividade
        if (errMsg.includes("not found")) {
          log("WARN", "Dispositivo não encontrado, tentando reconectar... (tentativa " + (retryCount + 1) + "/" + maxRetries + ")");
          // Mata o servidor ADB e reconecta
          exec("adb kill-server", () => {});
          await sleep(1000);
        }
        
        const reconnected = await adbReconnect(true);
        if (reconnected) {
          await sleep(3000); // Aumentado de 2s para 3s após reconexão para estabilizar
          // Retry recursivo com backoff
          const backoffDelay = Math.min(1000 * Math.pow(2, retryCount), 5000);
          await sleep(backoffDelay);
          return resolve(await adb(cmd, retryCount + 1));
        } else {
          return reject(new Error("Nao foi possivel reconectar ADB: " + errMsg));
        }
      }
      
      // Para keep-alive se ainda estiver rodando (caso de sucesso)
      if (keepAliveInterval) {
        clearInterval(keepAliveInterval);
        keepAliveInterval = null;
      }
      
      if (err) return reject(new Error(errMsg));
      resolve(stdout.trim());
    });
    
    // Garante que keep-alive seja limpo se a Promise for rejeitada antes do callback
    // (isso não deve acontecer, mas é uma segurança)
    setTimeout(() => {
      if (keepAliveInterval) {
        clearInterval(keepAliveInterval);
        keepAliveInterval = null;
      }
    }, commandTimeout + 1000);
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
    const workerMetrics = getMetricsSummary();
    await axios.post(dispatcher_url + "/device/" + device_id + "/heartbeat", { 
      deviceInfo, 
      busy, 
      currentTaskId,
      metrics: workerMetrics  // Envia métricas junto com heartbeat
    }, { timeout: 5000 });
  } catch {}
}

async function pullTask() {
  try { 
    const res = await axios.get(dispatcher_url + "/task/" + device_id + "/next", { timeout: 5000 }); 
    if (res.data.success && res.data.task) { 
      log("PULL", "Task recebida: " + (res.data.task.id || res.data.task.action || "N/A"));
      if (res.data.task.task) return res.data.task.task; 
      if (res.data.task.action) return res.data.task; 
    } else {
      if (res.data.reason) {
        log("PULL", "Sem task - motivo: " + res.data.reason);
      }
    }
    return null; 
  } catch (err) { 
    log("PULL", "Erro ao buscar task: " + err.message);
    return null; 
  }
}

async function reportSuccess(taskId, result = {}) { 
  try { 
    log("DEBUG", "Completando task: " + taskId); 
    await axios.post(dispatcher_url + "/task/" + taskId + "/complete", { result }, { timeout: 5000 }); 
    log("OK", "Task " + taskId.substr(0, 8) + "... SUCESSO"); 
  } catch (err) { 
    log("ERR", "Erro ao reportar sucesso: " + err.message); 
  } 
}

async function reportFailure(taskId, error = {}, requeue = false) { 
  try { 
    await axios.post(dispatcher_url + "/task/" + taskId + "/fail", { error, requeue }, { timeout: 5000 }); 
    log("X", "Task " + taskId.substr(0, 8) + "... FALHA"); 
  } catch {} 
}

async function digitarCaractere(c) { 
  const escaped = c.replace(/'/g, "'\\''"); 
  await adb("shell \"am broadcast -a ADB_INPUT_TEXT --es msg '" + escaped + "'\""); 
}

async function digitarHumano(texto, speedConfig) {
  const speed = speedConfig || getDefaultSpeed();
  const delayMin = speed.min || 80, delayMax = speed.max || 250, erroChance = speed.errorChance || 6;
  log("TECLADO", "Vel: " + delayMin + "-" + delayMax + "ms");
  
  if (speed.instant) { 
    // Escapa o texto corretamente para o shell
    const escaped = texto.replace(/'/g, "'\\''").replace(/"/g, '\\"');
    log("TECLADO", "Digitando instantaneo: " + texto.substring(0, 20) + (texto.length > 20 ? "..." : ""));
    // IMPORTANTE: O campo de texto PRECISA estar focado para o broadcast funcionar
    // O broadcast ADB_INPUT_TEXT funciona mesmo sem ativar o IME, mas precisa:
    // 1. ADB Keyboard instalado
    // 2. Campo de texto focado
    await adb("shell \"am broadcast -a ADB_INPUT_TEXT --es msg '" + escaped + "'\"");
    await sleep(200); // Pequeno delay para garantir que o texto foi inserido
    return; 
  }
  
  const chars = Array.from(texto);
  for (let i = 0; i < chars.length; i++) {
    const c = chars[i];
    if (/[a-zA-Z]/.test(c) && Math.random() * 100 < erroChance) { 
      await digitarCaractere("x"); 
      await sleep(100); 
      await adb("shell input keyevent 67"); 
      await sleep(150); 
    }
    await digitarCaractere(c);
    let delay = delayMin + Math.random() * (delayMax - delayMin);
    if (c === " ") delay = delay * 2 + Math.random() * 200;
    await sleep(delay);
  }
}

async function abrirConversaNatural(phone, app) {
  const appPackage = app || DEFAULT_APP;
  log("CONVERSA", "Abrindo conversa via Intent com " + phone);
  
  // Usa Intent SENDTO para abrir conversa diretamente (muito mais rapido!)
  await adb(`shell am start -a android.intent.action.SENDTO -d "smsto:${phone}" -p ${appPackage}`);
  await sleep(2500);
  
  log("OK", "Conversa aberta!");
}

// Metodo antigo via pesquisa (fallback se necessario)
async function abrirConversaPesquisa(phone, app) {
  const appPackage = app || DEFAULT_APP;
  log("CONVERSA", "Abrindo conversa via pesquisa com " + phone);
  await adb("shell am start -n " + appPackage + "/com.whatsapp.Main");
  await sleep(2000);
  log("BUSCA", "Clicando na lupa...");
  await tap("busca_lupa");
  await sleep(1000);
  await tap("busca_campo");
  await sleep(500);
  log("BUSCA", "Digitando numero (instantaneo)...");
  // Digitação instantânea do número (tudo de uma vez)
  await digitarHumano(phone, { instant: true });
  await sleep(1500);
  log("SELECT", "Selecionando contato...");
  await tap("primeiro_resultado");
  await sleep(2000);
  log("OK", "Conversa aberta!");
}

async function abrirConversaLink(phone, app) {
  const appPackage = app || DEFAULT_APP;
  await adb('shell am start -a android.intent.action.VIEW -d "https://api.whatsapp.com/send?phone=' + phone + '" ' + appPackage);
}

// Abre conversa via Intent SENDTO (mais rápido e direto)
async function abrirConversaIntent(phone, app) {
  const appPackage = app || DEFAULT_APP;
  log("INTENT", "Abrindo conversa via Intent...");
  await adb(`shell am start -a android.intent.action.SENDTO -d "smsto:${phone}" -p ${appPackage}`);
  await humanDelay({ min: 2000, max: 3000 });
}

async function abrirConversa(phone, app, useIntent) {
  const usarIntent = useIntent === true || useIntent === "true";
  if (usarIntent) {
    await abrirConversaIntent(phone, app);
  } else {
    await abrirConversaPesquisa(phone, app);
  }
}

async function sendMsg(phone, msg, devicePhone, app, speed, useIntent) {
  const appPackage = app || DEFAULT_APP;
  log("MSG", "Enviando para " + phone);
  log("APP", appPackage);
  
  // Simula "pensar" antes de agir
  if (Math.random() < HUMAN_CONFIG.thinkBeforeTyping) {
    log("THINK", "Pensando...");
    await humanDelay(HUMAN_CONFIG.thinkDelay);
  }
  
  // Abre conversa usando método especificado (useIntent=true) ou pesquisa (padrão)
  await abrirConversa(phone, appPackage, useIntent);
  await humanDelay(HUMAN_CONFIG.afterOpenConversation);
  
  // Tap no campo de mensagem (parte inferior) - IMPORTANTE: campo precisa estar focado
  log("FOCUS", "Focando campo de mensagem...");
  await tap("campo_msg");
  await humanDelay(HUMAN_CONFIG.afterTap);
  await tap("campo_msg");
  await humanDelay({ min: 800, max: 1500 });
  
  // Aguarda um pouco para garantir que o campo está focado antes de digitar
  // O broadcast ADB_INPUT_TEXT só funciona se o campo estiver focado
  await sleep(300);
  
  // Usa velocidade humanizada se não foi especificada
  const typingSpeed = speed || HUMAN_CONFIG.typingSpeed;
  log("TECLADO", "Iniciando digitacao da mensagem...");
  await digitarHumano(msg, typingSpeed);
  await humanDelay({ min: 600, max: 1200 });
  
  log("SEND", "Enviando mensagem...");
  // Usa coordenadas de enviar mensagem em vez de keyevent
  await tap("enviar_msg");
  
  // Delay MAIOR após enviar (anti-ban)
  await humanDelay(HUMAN_CONFIG.afterSendDelay);
  
  log("BACK", "Voltando para tela de conversas...");
  await adb("shell input keyevent 4"); // Sai da conversa
  await humanDelay({ min: 500, max: 1000 });
  
  // Se tiver devicePhone, abre a conversa do dispositivo
  if (devicePhone) { 
    log("DEVICE", "Abrindo conversa dispositivo (" + devicePhone + ")..."); 
    await abrirConversa(devicePhone, appPackage, false); // Usa pesquisa para dispositivo
    await humanDelay({ min: 1000, max: 2000 }); 
  } else {
    // Se não tiver devicePhone, garante que está na tela de conversas
    // (já está após o primeiro keyevent 4)
    log("OK", "Na tela de conversas");
  }
  
  log("OK", "Enviado para " + phone);
  return { sent: true, type: "message", phone, app: appPackage };
}

async function sendImage(phone, imageX, imageY, caption, viewonce, devicePhone, app, speed) {
  log("IMG", "Enviando imagem para " + phone);
  await abrirConversa(phone, app); 
  await sleep(3000);
  
  log("ANEXO", "Abrindo anexo...");
  await tap("anexo"); await sleep(1500);
  
  log("GALERIA", "Abrindo galeria...");
  await tap("galeria"); await sleep(2000);
  
  log("RECENTES", "Selecionando recentes...");
  await tap("recentes"); await sleep(1500);
  
  log("DOWNLOADS", "Abrindo downloads...");
  await tap("downloads"); await sleep(2000);
  
  log("SELECT", "Selecionando imagem...");
  // imageX e imageY sao coordenadas absolutas do payload
  await tapXY(imageX, imageY); await sleep(2000);
  
  if (caption && caption.trim()) { 
    log("CAPTION", "Adicionando legenda...");
    await tap("caption_campo"); 
    await sleep(1000); 
    await digitarHumano(caption, speed); 
    await sleep(500); 
  }
  
  if (viewonce === true) { 
    log("VIEWONCE", "Ativando visualizacao unica...");
    await tap("viewonce"); 
    await sleep(1000); 
  }
  
  log("ENVIAR", "Enviando imagem...");
  await tap("enviar_imagem"); await sleep(2000);
  
  log("BACK", "Saindo da conversa...");
  await adb("shell input keyevent 4"); await sleep(1000);
  
  if (devicePhone) { 
    await abrirConversa(devicePhone, app); 
    await sleep(1000); 
  }
  return { sent: true, type: "image", phone };
}

// =======================================================
// ENVIAR IMAGEM VIA INTENT (SEM COORDENADAS!)
// =======================================================

async function sendImageIntent(phone, imagePath, caption, viewonce, devicePhone, app, speed) {
  const appPackage = app || DEFAULT_APP;
  const jid = phone + "@s.whatsapp.net";
  
  log("IMG", "Enviando imagem via Intent para " + phone);
  log("ARQUIVO", imagePath);
  
  // Garante que o arquivo existe
  try {
    await adb(`shell ls "${imagePath}"`);
  } catch (err) {
    throw new Error("Arquivo nao encontrado: " + imagePath);
  }
  
  // Simula "pensar" antes de enviar
  if (Math.random() < HUMAN_CONFIG.thinkBeforeTyping) {
    log("THINK", "Preparando...");
    await humanDelay(HUMAN_CONFIG.thinkDelay);
  }
  
  // Monta e executa o comando de Intent
  const intentCmd = `shell am start -a android.intent.action.SEND -t "image/*" --eu android.intent.extra.STREAM "file://${imagePath}" --es jid "${jid}" -p ${appPackage}`;
  
  log("INTENT", "Abrindo compartilhamento...");
  await adb(intentCmd);
  await humanDelay({ min: 2000, max: 3500 });
  
  // Clica no botão OK do popup de confirmação
  log("CONFIRM", "Confirmando compartilhamento...");
  await tap("confirmar_compartilhar");
  await humanDelay({ min: 2000, max: 3500 });
  
  // Se tiver caption, digita
  if (caption && caption.trim()) {
    log("CAPTION", "Adicionando legenda...");
    
    // Toca no campo de legenda (coordenadas mapeadas)
    await tap("caption_compartilhar");
    await humanDelay({ min: 600, max: 1200 });
    
    // Digita a legenda com velocidade humanizada
    const typingSpeed = speed || HUMAN_CONFIG.typingSpeed;
    await digitarHumano(caption, typingSpeed);
    await humanDelay({ min: 500, max: 1000 });
  }
  
  // Se for view once
  if (viewonce === true) {
    log("VIEWONCE", "Ativando visualizacao unica...");
    await tap("viewonce_compartilhar");
    await humanDelay(HUMAN_CONFIG.afterTap);
  }
  
  // Clica no botão enviar
  log("ENVIAR", "Enviando...");
  await tap("enviar_compartilhar");
  
  // Delay MAIOR após enviar (anti-ban)
  await humanDelay(HUMAN_CONFIG.afterSendDelay);
  
  // Sai da conversa
  log("BACK", "Saindo da conversa...");
  await adb("shell input keyevent 4");
  await humanDelay({ min: 1000, max: 2000 });
  
  // Volta para conversa do dispositivo se especificado
  if (devicePhone) {
    log("BACK", "Abrindo conversa dispositivo...");
    await abrirConversa(devicePhone, appPackage);
    await humanDelay({ min: 1000, max: 2000 });
  }
  
  log("OK", "Imagem enviada via Intent para " + phone);
  return { sent: true, type: "image_intent", phone, path: imagePath, app: appPackage };
}

// =======================================================
// ENVIAR VIDEO VIA INTENT (SEM COORDENADAS!)
// =======================================================

async function sendVideoIntent(phone, videoPath, caption, viewonce, devicePhone, app, speed) {
  const appPackage = app || DEFAULT_APP;
  const jid = phone + "@s.whatsapp.net";
  
  log("VIDEO", "Enviando video via Intent para " + phone);
  log("ARQUIVO", videoPath);
  
  // Garante que o arquivo existe
  try {
    await adb(`shell ls "${videoPath}"`);
  } catch (err) {
    throw new Error("Arquivo nao encontrado: " + videoPath);
  }
  
  // Simula "pensar" antes de enviar
  if (Math.random() < HUMAN_CONFIG.thinkBeforeTyping) {
    log("THINK", "Preparando...");
    await humanDelay(HUMAN_CONFIG.thinkDelay);
  }
  
  // Monta e executa o comando de Intent
  const intentCmd = `shell am start -a android.intent.action.SEND -t "video/*" --eu android.intent.extra.STREAM "file://${videoPath}" --es jid "${jid}" -p ${appPackage}`;
  
  log("INTENT", "Abrindo compartilhamento...");
  await adb(intentCmd);
  await humanDelay({ min: 2500, max: 4000 });
  
  // Clica no botão OK do popup de confirmação
  log("CONFIRM", "Confirmando compartilhamento...");
  await tap("confirmar_compartilhar");
  await humanDelay({ min: 2500, max: 4000 }); // Video pode demorar mais pra carregar
  
  // Se tiver caption, digita
  if (caption && caption.trim()) {
    log("CAPTION", "Adicionando legenda...");
    
    // Toca no campo de legenda (coordenadas mapeadas)
    await tap("caption_compartilhar");
    await humanDelay({ min: 600, max: 1200 });
    
    // Digita a legenda com velocidade humanizada
    const typingSpeed = speed || HUMAN_CONFIG.typingSpeed;
    await digitarHumano(caption, typingSpeed);
    await humanDelay({ min: 500, max: 1000 });
  }
  
  // Se for view once
  if (viewonce === true) {
    log("VIEWONCE", "Ativando visualizacao unica...");
    await tap("viewonce_compartilhar");
    await humanDelay(HUMAN_CONFIG.afterTap);
  }
  
  // Clica no botão enviar
  log("ENVIAR", "Enviando...");
  await tap("enviar_compartilhar");
  
  // Delay MAIOR após enviar video (anti-ban)
  await humanDelay({ min: 4000, max: 7000 });
  
  // Sai da conversa
  log("BACK", "Saindo da conversa...");
  await adb("shell input keyevent 4");
  await humanDelay({ min: 1000, max: 2000 });
  
  // Volta para conversa do dispositivo se especificado
  if (devicePhone) {
    log("BACK", "Abrindo conversa dispositivo...");
    await abrirConversa(devicePhone, appPackage);
    await humanDelay({ min: 1000, max: 2000 });
  }
  
  log("OK", "Video enviado via Intent para " + phone);
  return { sent: true, type: "video_intent", phone, path: videoPath, app: appPackage };
}

async function sendAudio(phone, audioName, devicePhone, app, speed, useIntent) {
  const appPackage = app || DEFAULT_APP;
  log("AUDIO", "Enviando audio para " + phone);
  log("APP", appPackage);
  log("ARQUIVO", audioName);
  
  // Simula "pensar" antes de enviar
  if (Math.random() < HUMAN_CONFIG.thinkBeforeTyping) {
    log("THINK", "Preparando...");
    await humanDelay(HUMAN_CONFIG.thinkDelay);
  }
  
  // Abre conversa usando método especificado (useIntent=true) ou pesquisa (padrão)
  await abrirConversa(phone, appPackage, useIntent);
  await humanDelay({ min: 2500, max: 4000 });
  
  log("ANEXO", "Abrindo anexo...");
  await tap("anexo");
  await humanDelay({ min: 1200, max: 2000 });
  
  log("DOCUMENTO", "Abrindo documentos...");
  await tap("documento");
  await humanDelay({ min: 1800, max: 2800 });
  
  log("PESQUISA", "Abrindo pesquisa...");
  await tap("pesquisa_lupa");
  await humanDelay({ min: 800, max: 1500 });
  
  log("BUSCA", "Digitando nome do arquivo (instantaneo)...");
  await tap("pesquisa_campo");
  await humanDelay({ min: 400, max: 800 });
  
  // Digitação instantânea do nome do arquivo (tudo de uma vez)
  await digitarHumano(audioName, { instant: true });
  await humanDelay({ min: 1200, max: 2000 });
  
  log("SELECT", "Selecionando arquivo...");
  await tap("arquivo_resultado");
  await humanDelay({ min: 1800, max: 2800 });
  
  log("ENVIAR", "Clicando enviar...");
  await tap("enviar_documento");
  await humanDelay({ min: 1200, max: 2000 });
  
  log("CONFIRMA", "Confirmando envio...");
  await tap("confirmar_envio");
  
  // Delay MAIOR após enviar (anti-ban)
  await humanDelay(HUMAN_CONFIG.afterSendDelay);
  
  log("BACK", "Saindo da conversa...");
  await adb("shell input keyevent 4");
  await humanDelay({ min: 1000, max: 2000 });
  
  if (devicePhone) { 
    log("BACK", "Abrindo conversa dispositivo..."); 
    await abrirConversa(devicePhone, appPackage); 
    await humanDelay({ min: 1000, max: 2000 }); 
  }
  log("OK", "Audio enviado para " + phone);
  return { sent: true, type: "audio", phone, audioName, app: appPackage };
}

async function downloadMedia(url, filename, devicePhone, app) {
  const appPackage = app || DEFAULT_APP;
  let finalName = filename;
  if (!finalName) { 
    finalName = url.split('/').pop().split('?')[0]; 
  }
  finalName = finalName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const tempPath = "/tmp/" + finalName;
  const destPath = "/sdcard/Download/" + finalName;
  log("DOWNLOAD", "Baixando: " + url);
  log("ARQUIVO", "Nome: " + finalName);
  
  try {
    log("WGET", "Baixando para servidor...");
    await new Promise((resolve, reject) => {
      // Usa curl com User-Agent para evitar bloqueio do Cloudflare
      const curlCmd = 'curl -L --user-agent "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36" --max-time 120 --connect-timeout 30 -o "' + tempPath + '" "' + url + '"';
      exec(curlCmd, { timeout: 120000 }, (err, stdout, stderr) => {
        if (err) {
          // Verifica se o arquivo foi baixado mesmo com erro (alguns servidores retornam erro mas baixam)
          const fs = require('fs');
          if (fs.existsSync(tempPath)) {
            const stats = fs.statSync(tempPath);
            if (stats.size > 0) {
              return resolve(); // Arquivo baixado, ignora erro
            }
          }
          return reject(new Error("Erro no download: " + (stderr || err.message)));
        }
        resolve();
      });
    });
    
    const stats = await new Promise((resolve, reject) => {
      exec('stat -c%s "' + tempPath + '"', (err, stdout) => {
        if (err) return reject(err);
        resolve(parseInt(stdout.trim()));
      });
    });
    
    const sizeMB = (stats / 1024 / 1024).toFixed(2);
    log("SIZE", "Tamanho: " + sizeMB + " MB");
    
    if (stats > 50 * 1024 * 1024) { 
      exec('rm -f "' + tempPath + '"'); 
      throw new Error("Arquivo muito grande: " + sizeMB + "MB (max 50MB)"); 
    }
    
    log("PUSH", "Enviando para celular...");
    await adb('push "' + tempPath + '" "' + destPath + '"');
    exec('rm -f "' + tempPath + '"');
    
    log("SCAN", "Atualizando galeria...");
    await adb('shell am broadcast -a android.intent.action.MEDIA_SCANNER_SCAN_FILE -d file://' + destPath);
    
    if (devicePhone) { 
      log("BACK", "Abrindo conversa dispositivo..."); 
      await abrirConversa(devicePhone, appPackage); 
      await sleep(1000); 
    }
    
    log("OK", "Midia salva em: " + destPath);
    return { 
      success: true, 
      type: "download_media", 
      url, 
      filename: finalName, 
      size: sizeMB + " MB", 
      path: destPath 
    };
  } catch (err) { 
    exec('rm -f "' + tempPath + '"'); 
    throw err; 
  }
}

// =======================================================
// VERIFICACAO PROATIVA DE WHATSAPP
// =======================================================

async function verificarTelaWhatsApp() {
  try {
    // Aguarda um pouco para garantir que a tela carregou
    await sleep(500);
    
    // Verifica se dispositivo está conectado antes de tentar
    let connected = await isDeviceConnected();
    if (!connected) {
      log("WARN", "Dispositivo ADB nao conectado - tentando reconectar...");
      const reconnected = await adbReconnect(true);
      if (!reconnected) {
        log("WARN", "Nao foi possivel reconectar - pulando verificacao");
        return { ok: true, reason: "adb_not_connected", skip: true }; // Não trata como banimento
      }
      await sleep(2000); // Aguarda conexão estabilizar
      connected = await isDeviceConnected();
      if (!connected) {
        log("WARN", "Dispositivo ainda nao conectado apos reconexao - pulando verificacao");
        return { ok: true, reason: "adb_not_connected", skip: true };
      }
    }
    
    // Usa /data/local/tmp que tem permissoes melhores
    let dumpResult;
    try {
      // Verifica conexão uma última vez antes do dump (comando pesado)
      connected = await isDeviceConnected();
      if (!connected) {
        log("WARN", "Conexao caiu antes do dump - reconectando...");
        await adbReconnect(true);
        await sleep(2000);
      }
      
      dumpResult = await adb("shell uiautomator dump /data/local/tmp/ui_check.xml 2>&1");
      
      // Verifica conexão após o dump
      connected = await isDeviceConnected();
      if (!connected) {
        log("WARN", "Conexao caiu durante o dump - tentando reconectar...");
        await adbReconnect(true);
        await sleep(2000);
      }
    } catch (err) {
      // Se falhou por erro de conexão ADB, não trata como banimento
      const errMsg = err.message || "";
      if (errMsg.includes("not found") || errMsg.includes("offline") || errMsg.includes("device")) {
        log("WARN", "Erro de conexao ADB durante verificacao - pulando");
        return { ok: true, reason: "adb_connection_error", skip: true }; // Não trata como banimento
      }
      // Se for outro tipo de erro, tenta alternativa
      log("WARN", "Falha no dump do uiautomator: " + errMsg);
    }
    
    // Verifica se o dump foi bem sucedido
    if (!dumpResult || (!dumpResult.includes("UI hierance") && !dumpResult.includes("dumped"))) {
      log("WARN", "Falha no dump do uiautomator, tentando alternativa...");
      // Tenta alternativa: dump direto para stdout
      // Verifica conexão antes da alternativa
      connected = await isDeviceConnected();
      if (!connected) {
        log("WARN", "Conexao caiu - reconectando antes da alternativa...");
        await adbReconnect(true);
        await sleep(2000);
      }
      
      try {
        const xml = await adb("shell uiautomator dump /dev/tty");
        if (xml && xml.length > 100) {
          log("DEBUG", "XML obtido via stdout, tamanho: " + xml.length);
          return verificarConteudoXML(xml);
        }
      } catch (e) {
        log("WARN", "Falha na alternativa de dump: " + e.message);
        // Se ambas falharam, pode ser problema de conexão ADB
        if (e.message.includes("not found") || e.message.includes("offline")) {
          return { ok: true, reason: "adb_connection_error", skip: true };
        }
      }
      
      // Se falhou completamente e não é erro de conexão, pode ser problema real
      log("WARN", "Nao foi possivel fazer dump da tela do WhatsApp");
      return { ok: true, reason: "dump_failed", skip: true }; // Assume OK se não conseguir verificar (evita falsos positivos)
    }
    
    await sleep(500); // Mais tempo para garantir que arquivo foi escrito
    let xml;
    try {
      xml = await adb("shell cat /data/local/tmp/ui_check.xml 2>/dev/null");
      await adb("shell rm -f /data/local/tmp/ui_check.xml").catch(() => {});
    } catch (err) {
      log("WARN", "Erro ao ler XML: " + err.message);
      return { ok: true, reason: "xml_read_error", skip: true }; // Não trata como banimento
    }
    
    if (!xml || xml.length < 100) {
      log("WARN", "XML vazio ou invalido (tamanho: " + (xml ? xml.length : 0) + ")");
      return { ok: true, reason: "empty_xml", skip: true }; // Assume OK se XML vazio (evita falsos positivos)
    }
    
    log("DEBUG", "XML obtido, tamanho: " + xml.length + " caracteres");
    const result = verificarConteudoXML(xml);
    
    if (!result.ok) {
      log("ALERTA", "WhatsApp com problema: " + result.reason);
    }
    
    return result;
  } catch (err) { 
    // Se o erro for de conexão ADB, não trata como banimento
    const errMsg = err.message || "";
    if (errMsg.includes("not found") || errMsg.includes("offline") || errMsg.includes("device")) {
      log("WARN", "Erro de conexao ADB - pulando verificacao");
      return { ok: true, reason: "adb_connection_error", skip: true };
    }
    
    log("ERR", "Erro ao verificar WhatsApp: " + errMsg);
    return { ok: true, reason: "verification_error", skip: true }; // Assume OK em caso de erro desconhecido (evita falsos positivos)
  }
}

function verificarConteudoXML(xml) {
  // Normaliza XML para busca case-insensitive
  const xmlLower = xml.toLowerCase();
  
  // Problemas criticos (ban, verificacao, etc) - lista expandida
  const problems = [
    // Verificação de número
    "verificar", "verify", "verification", "verificacao",
    "numero de telefone", "phone number", "phone verification",
    "verificar numero", "verify phone",
    
    // Banimento
    "banned", "banido", "suspenso", "suspended", "ban",
    "conta suspensa", "account suspended", "conta banida",
    "this account is banned", "esta conta foi suspensa",
    
    // Erros e problemas
    "tente novamente", "try again", "tryagain",
    "erro", "error", "falha", "failed",
    "nao foi possivel", "could not", "unable to",
    
    // Tela de bloqueio/verificação
    "concordar e continuar", "agree and continue",
    "termos de servico", "terms of service",
    "politica de privacidade", "privacy policy",
    
    // Mensagens de erro específicas do WhatsApp
    "whatsapp precisa ser atualizado", "whatsapp needs to be updated",
    "conexao perdida", "connection lost",
    "sessao expirada", "session expired",
    
    // Mensagens específicas de banimento
    "sua conta foi", "your account has been",
    "conta temporariamente", "account temporarily",
    "conta permanentemente", "account permanently",
    
    // Tela de banimento do WhatsApp Business (específica)
    "esta conta não pode mais usar", "this account can no longer use",
    "não pode mais usar o whatsapp", "can no longer use whatsapp",
    "termos de servico do whatsapp business", "whatsapp business terms of service",
    "uso aceitavel", "acceptable use",
    "atividade recente dessa conta", "recent activity on this account",
    "não segue os termos", "does not follow the terms",
    "pedir análise", "request review",
    "conversas e os dados da empresa", "business conversations and data"
  ];
  
  // Verifica cada problema
  for (const p of problems) { 
    if (xmlLower.includes(p.toLowerCase())) { 
      log("ALERTA", "Problema detectado no WhatsApp: " + p); 
      return { ok: false, reason: p }; 
    } 
  }
  
  // Verifica se há elementos de erro comuns na UI
  const errorIndicators = [
    "android.widget.textview", // Textos de erro geralmente são TextViews
    "error", "erro",
    "dialog", // Diálogos de erro
    "alert" // Alertas
  ];
  
  // Se encontrar muitos elementos de erro, pode ser problema
  let errorCount = 0;
  for (const indicator of errorIndicators) {
    const matches = xmlLower.match(new RegExp(indicator, 'g'));
    if (matches) errorCount += matches.length;
  }
  
  // Se houver muitos elementos de erro E não encontrar elementos normais do WhatsApp
  const whatsappNormal = xmlLower.includes("chat") || xmlLower.includes("conversa") || xmlLower.includes("message");
  if (errorCount > 5 && !whatsappNormal) {
    log("ALERTA", "Muitos elementos de erro detectados na tela");
    return { ok: false, reason: "multiple_errors_detected" };
  }
  
  return { ok: true };
}

async function verificacaoProativa() {
  const now = Date.now();
  
  // Nao verifica se foi verificado recentemente
  if (now - lastProactiveCheck < PROACTIVE_CHECK_INTERVAL) {
    return { ok: true, cached: true };
  }
  
  // Evita verificacoes paralelas
  if (isCheckingWhatsApp) {
    return { ok: true, cached: true };
  }
  
  isCheckingWhatsApp = true;
  // Atualiza ANTES para evitar loop infinito em caso de erro
  lastProactiveCheck = Date.now();
  
  log("CHECK", "Verificacao proativa do WhatsApp...");
  
  try {
    // Abre o WhatsApp para verificar
    log("DEBUG", "Abrindo WhatsApp para verificacao...");
    await adb("shell am start -n " + DEFAULT_APP + "/com.whatsapp.Main");
    await sleep(4000); // Mais tempo para tela carregar completamente
    
    // Aguarda um pouco mais se estiver em VPN (pode demorar mais)
    if (VPN_MODE) {
      await sleep(2000);
    }
    
    const result = await verificarTelaWhatsApp();
    
    if (result.ok) {
      log("OK", "WhatsApp OK - pronto para tarefas");
    }
    
    return result;
  } catch (err) {
    log("WARN", "Erro na verificacao: " + err.message);
    return { ok: true }; // Em caso de erro, continua
  } finally {
    isCheckingWhatsApp = false;
  }
}

async function reportarWhatsAppOffline(reason) {
  log("ALERTA", "WHATSAPP OFFLINE! Razao: " + reason + " | Erros: " + consecutiveErrors);
  
  try { 
    await axios.post(dispatcher_url + "/device/" + device_id + "/whatsapp-offline", { 
      reason, 
      consecutiveErrors, 
      webhookUrl: WEBHOOK_WHATSAPP_OFFLINE 
    }, { timeout: 10000 }); 
    log("OK", "Fila limpa e webhook enviado"); 
  } catch (err) { 
    log("ERR", err.message); 
  }
  
  consecutiveErrors = 0;
  log("PAUSA", "Aguardando 2 minutos antes de continuar...");
  await sleep(120000);
}

// =======================================================
// LOOP PRINCIPAL COM VERIFICACAO PROATIVA E POLLING ADAPTATIVO
// =======================================================

async function loop() {
  if (busy || shuttingDown) return;
  
  // *** VERIFICACAO PROATIVA ANTES DE PEGAR TAREFA ***
  const proactiveCheck = await verificacaoProativa();
  if (!proactiveCheck.ok) {
    log("STOP", "WhatsApp com problema - nao pegando novas tarefas");
    await reportarWhatsAppOffline(proactiveCheck.reason || "proactive_check_failed");
    return;
  }
  
  const task = await pullTask();
  
  // *** POLLING ADAPTATIVO - ajusta intervalo baseado se tem task ou não ***
  updatePollInterval(!!task);
  
  if (!task) return;
  
  busy = true; 
  currentTaskId = task.id;
  
  // *** INICIA TRACKING DE MÉTRICAS ***
  trackTaskStart();
  
  // *** SETA COORDENADAS DA TASK ***
  currentTaskCoords = task.coords || {};
  if (Object.keys(currentTaskCoords).length > 0) {
    log("COORDS", "Usando " + Object.keys(currentTaskCoords).length + " coords da task");
  }
  let success = false, result = null, lastError = null;
  const { devicePhone, app, speed } = task.payload || {};
  
  for (let i = 1; i <= retry_max; i++) {
    try {
      // Força reconexão ADB antes de cada tentativa (importante para VPN)
      log("TRY", "Tentativa " + i + "/" + retry_max);
      await adbReconnect(true); // force=true para garantir reconexão
      await sleep(3000); // Aguarda 3s para conexão estabilizar
      switch (task.action) {
        case "download_media":
          if (!task.payload.url) throw new Error("Payload precisa ter url");
          result = await downloadMedia(task.payload.url, task.payload.filename, devicePhone, app);
          break;
        case "send_audio":
          if (!task.payload.audioName) throw new Error("Payload precisa ter audioName");
          result = await sendAudio(task.payload.phone, task.payload.audioName, devicePhone, app, speed, task.payload.intent);
          break;
        case "send_message": 
        case "send_text":
          result = await sendMsg(task.payload.phone, task.payload.message || task.payload.text, devicePhone, app, speed, task.payload.intent);
          break;
        case "send_image":
          // Novo método: via Intent (recomendado)
          if (task.payload.imagePath) {
            result = await sendImageIntent(
              task.payload.phone, 
              task.payload.imagePath, 
              task.payload.caption, 
              task.payload.viewonce, 
              devicePhone, 
              app, 
              speed
            );
          }
          // Método antigo: via coordenadas (compatibilidade)
          else if (task.payload.imageX && task.payload.imageY) {
            result = await sendImage(
              task.payload.phone, 
              task.payload.imageX, 
              task.payload.imageY, 
              task.payload.caption, 
              task.payload.viewonce, 
              devicePhone, 
              app, 
              speed
            );
          }
          else {
            throw new Error("Precisa imagePath (recomendado) ou imageX/imageY");
          }
          break;
        
        case "send_video":
          if (!task.payload.videoPath) throw new Error("Precisa videoPath");
          result = await sendVideoIntent(
            task.payload.phone, 
            task.payload.videoPath, 
            task.payload.caption, 
            task.payload.viewonce, 
            devicePhone, 
            app, 
            speed
          );
          break;
        default: 
          throw new Error("Action desconhecida: " + task.action);
      }
      success = true; 
      break;
    } catch (err) { 
      lastError = err; 
      log("ERR", err.message); 
      if (i < retry_max) await sleep(2000); 
    }
  }
  
  if (success) {
    // Registra métricas de sucesso
    trackTaskEnd(task.action, true);
    await reportSuccess(task.id, result);
    consecutiveErrors = 0;
    log("STATS", `📊 ${metrics.tasksSuccess}/${metrics.tasksProcessed} (${Math.round(metrics.tasksSuccess/metrics.tasksProcessed*100)}%) | Última: ${metrics.lastTaskDuration}ms`);
  } else {
    // Registra métricas de falha
    trackTaskEnd(task.action, false, lastError);
    await reportFailure(task.id, { message: lastError?.message }, false);
    consecutiveErrors++;
    log("WARN", "Erros consecutivos: " + consecutiveErrors + "/" + MAX_CONSECUTIVE_ERRORS);
    
    if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
      const check = await verificarTelaWhatsApp();
      if (!check.ok) { 
        await reportarWhatsAppOffline(check.reason || "consecutive_errors"); 
      } else { 
        log("INFO", "Tela OK, resetando contador"); 
        consecutiveErrors = 0; 
      }
    }
  }
  
  busy = false; 
  currentTaskId = null;
  currentTaskCoords = {};
  
  // Delay entre tarefas (anti-ban) - simula pausa humana
  if (success) {
    log("PAUSE", "Aguardando antes da proxima tarefa...");
    await humanDelay(HUMAN_CONFIG.betweenTasksDelay);
  }
}

// =======================================================
// GRACEFUL SHUTDOWN
// =======================================================

process.on('SIGINT', async () => {
  log("STOP", "Encerrando..."); 
  shuttingDown = true;
  
  // Para o polling adaptativo
  if (pollTimeoutId) {
    clearTimeout(pollTimeoutId);
    pollTimeoutId = null;
  }
  
  if (busy) { 
    log("WAIT", "Aguardando task..."); 
    const s = Date.now(); 
    while (busy && Date.now() - s < 30000) await sleep(500); 
    if (busy && currentTaskId) await reportFailure(currentTaskId, { message: "Shutdown" }, false); 
  }
  
  log("BYE", "Worker encerrado!"); 
  process.exit(0);
});

process.on('SIGTERM', async () => {
  log("STOP", "SIGTERM recebido..."); 
  shuttingDown = true;
  
  // Para o polling adaptativo
  if (pollTimeoutId) {
    clearTimeout(pollTimeoutId);
    pollTimeoutId = null;
  }
  
  if (busy) { 
    log("WAIT", "Aguardando task..."); 
    const s = Date.now(); 
    while (busy && Date.now() - s < 30000) await sleep(500); 
    if (busy && currentTaskId) await reportFailure(currentTaskId, { message: "Shutdown" }, false); 
  }
  
  log("BYE", "Worker encerrado!"); 
  process.exit(0);
});

// =======================================================
// INICIALIZACAO
// =======================================================

console.log("\n========================================");
console.log("       ZAP WORKER - ADB WHATSAPP       ");
console.log("       COM VERIFICACAO PROATIVA        ");
console.log("       COORDENADAS PERCENTUAIS         ");
console.log("========================================");
console.log("  Device ID:    " + device_id);
console.log("  ADB Device:   " + adb_device);
console.log("  Dispatcher:   " + dispatcher_url);
console.log("  Check Interval: " + (PROACTIVE_CHECK_INTERVAL/1000) + "s");
console.log("========================================\n");

try { 
  await axios.get(dispatcher_url + "/health", { timeout: 5000 }); 
  log("OK", "Conectado ao Dispatcher"); 
} catch (err) { 
  log("X", "Dispatcher offline"); 
  process.exit(1); 
}

try { 
  // Conecta ao dispositivo (importante para conexoes de rede/VPN)
  log("ADB", "Conectando a " + adb_device + "...");
  await adb("connect " + adb_device);
  await sleep(1000);
  
  const d = await adb("devices"); 
  if (d.includes(adb_device)) log("OK", "ADB: " + adb_device + " conectado!"); 
  else log("WARN", "Device nao encontrado"); 
} catch (err) {
  log("ERR", "Erro ao conectar ADB: " + err.message);
}

// Detecta resolucao do dispositivo
log("SCREEN", "Detectando resolucao...");
await detectarResolucao();
log("INFO", `Coordenadas serao calculadas para ${screenWidth}x${screenHeight}`);

// =======================================================
// VERIFICA ADB KEYBOARD (importante para digitação rápida)
// =======================================================
try {
  const packages = await adb("shell pm list packages | grep -i adb");
  const hasAdbKeyboard = packages.toLowerCase().includes("adbkeyboard") || 
                         packages.toLowerCase().includes("com.android.adbkeyboard");
  
  if (hasAdbKeyboard) {
    log("OK", "ADB Keyboard instalado ✓");
    
    // Verifica se está habilitado como IME
    const imeList = await adb("shell ime list -s");
    const isAdbKeyboardEnabled = imeList.toLowerCase().includes("adbkeyboard");
    
    if (isAdbKeyboardEnabled) {
      log("OK", "ADB Keyboard habilitado como teclado ✓");
    } else {
      log("WARN", "⚠️ ADB Keyboard instalado mas NÃO habilitado!");
      log("WARN", "   Execute: adb shell ime enable com.android.adbkeyboard/.AdbIME");
      log("WARN", "   Depois:  adb shell ime set com.android.adbkeyboard/.AdbIME");
    }
  } else {
    log("WARN", "⚠️ ADB Keyboard NÃO instalado!");
    log("WARN", "   A digitação será LENTA (caractere por caractere)");
    log("WARN", "   Instale: https://github.com/nicnocquee/ADBKeyboard");
    log("WARN", "   APK: adb install ADBKeyboard.apk");
  }
} catch (err) {
  log("WARN", "Não foi possível verificar ADB Keyboard: " + err.message);
}

// Verificacao inicial do WhatsApp
log("CHECK", "Verificando WhatsApp na inicializacao...");
const initialCheck = await verificarTelaWhatsApp();
if (!initialCheck.ok) {
  log("ALERTA", "WhatsApp com problema na inicializacao: " + initialCheck.reason);
} else {
  log("OK", "WhatsApp OK na inicializacao");
}

log("RUN", "Aguardando tasks...\n");
log("POLL", `Polling adaptativo ativo: ${POLL_CONFIG.min/1000}s -> ${POLL_CONFIG.idle/1000}s`);

// Usa polling adaptativo em vez de setInterval fixo
scheduleNextPoll();

// Heartbeat continua fixo a cada 30s
setInterval(sendHeartbeat, 30000);
sendHeartbeat();

