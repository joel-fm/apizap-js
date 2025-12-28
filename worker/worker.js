import axios from "axios";
import { exec } from "child_process";
import fs from "fs";
import path from "path";
import { fileURLToPath } from "url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const config = JSON.parse(fs.readFileSync(path.join(__dirname, "config.json")));
const { device_id, adb_device, dispatcher_url, poll_interval_ms, retry_max } = config;

// =======================================================
// APP PADRÃO (se não vier no payload)
// =======================================================
const DEFAULT_APP = "com.whatsapp.w4b";

// =======================================================
// VELOCIDADE PADRÃO POR HORÁRIO
// =======================================================
function getDefaultSpeed() {
  const hora = new Date().getHours();
  if (hora >= 7 && hora <= 11) return { min: 60, max: 180 };      // Manhã - rápido
  if (hora >= 12 && hora <= 17) return { min: 80, max: 250 };     // Tarde - normal
  if (hora >= 18 && hora <= 22) return { min: 120, max: 350 };    // Noite - mais lento
  return { min: 180, max: 450 };                                   // Madrugada - cansado
}

let busy = false;

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

function log(emoji, msg) {
  const ts = new Date().toISOString().substr(11, 8);
  console.log("[" + ts + "] " + emoji + " " + msg);
}

function adb(cmd) {
  return new Promise((resolve, reject) => {
    exec("adb -s " + adb_device + " " + cmd, { timeout: 30000 }, (err, stdout, stderr) => {
      if (err) return reject(new Error(stderr || err.message));
      resolve(stdout.trim());
    });
  });
}

// =======================================================
// COMUNICAÇÃO COM DISPATCHER
// =======================================================

async function pullTask() {
  try {
    const res = await axios.get(dispatcher_url + "/task/" + device_id + "/next", { timeout: 5000 });
    if (res.data.success && res.data.task) return res.data.task;
    return null;
  } catch { return null; }
}

async function reportSuccess(taskId, result = {}) {
  try {
    await axios.post(dispatcher_url + "/task/" + taskId + "/complete", { result }, { timeout: 5000 });
    log("✅", "Task " + taskId.substr(0, 8) + "... SUCESSO");
  } catch {}
}

async function reportFailure(taskId, error = {}, requeue = false) {
  try {
    await axios.post(dispatcher_url + "/task/" + taskId + "/fail", { error, requeue }, { timeout: 5000 });
    log("❌", "Task " + taskId.substr(0, 8) + "... FALHA");
  } catch {}
}

// =======================================================
// DIGITAÇÃO HUMANIZADA AVANÇADA
// =======================================================

async function digitarHumano(texto, speedConfig) {
  const speed = speedConfig || getDefaultSpeed();
  const delayMin = speed.min || 80;
  const delayMax = speed.max || 250;
  const erroChance = speed.errorChance || 6;
  
  log("⌨️", "Velocidade: " + delayMin + "-" + delayMax + "ms, erro: " + erroChance + "%");
  
  // Remove acentos
  const clean = texto.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
  
  for (let i = 0; i < clean.length; i++) {
    const c = clean[i];
    
    // Espaço - pausa maior entre palavras
    if (c === " ") {
      await adb("shell input text %s");
      await sleep(250 + Math.random() * 350);
      continue;
    }
    
    // Nova linha
    if (c === "\n") {
      await adb("shell input keyevent 66");
      await sleep(200);
      continue;
    }
    
    // Simula erro humano ocasional
    if (Math.random() * 100 < erroChance) {
      await adb("shell input text x");
      await sleep(100);
      await adb("shell input keyevent 67"); // backspace
      await sleep(150);
    }
    
    // Digita o caractere - escapa corretamente
    let escaped = c;
    if (c === "'" || c === '"' || c === "\\" || c === "$" || c === "`") {
      escaped = "\\" + c;
    }
    await adb('shell input text "' + escaped + '"');
    
    // Delay humanizado
    const delay = delayMin + Math.random() * (delayMax - delayMin);
    await sleep(delay);
  }
}

// =======================================================
// ABRIR CONVERSA
// =======================================================

async function abrirConversa(phone, app) {
  const appPackage = app || DEFAULT_APP;
  await adb('shell am start -a android.intent.action.VIEW -d "https://api.whatsapp.com/send?phone=' + phone + '" ' + appPackage);
}

// =======================================================
// ENVIAR MENSAGEM
// =======================================================

async function sendMsg(phone, msg, devicePhone, app, speed) {
  const appPackage = app || DEFAULT_APP;
  log("🚀", "Enviando mensagem para " + phone);
  log("📱", "App: " + appPackage);
  
  // 1. Abre conversa
  await abrirConversa(phone, appPackage);
  await sleep(3000);
  
  // 2. Double tap no campo de texto (coordenadas específicas)
  await adb("shell input tap 1345 1006");
  await sleep(300);
  await adb("shell input tap 1345 1006");
  await sleep(1000);
  
  // 3. Digita humanizado
  await digitarHumano(msg, speed);
  await sleep(600);
  
  // 4. Envia
  log("📤", "Enviando...");
  await adb("shell input keyevent 66");
  await sleep(1000);
  
  // 5. Volta para conversa do dispositivo (se configurado)
  if (devicePhone) {
    log("🔄", "Abrindo conversa com dispositivo (" + devicePhone + ")...");
    await abrirConversa(devicePhone, appPackage);
    await sleep(1000);
  }
  
  log("✅", "Mensagem enviada para " + phone);
  return { sent: true, type: "message", phone, app: appPackage };
}

// =======================================================
// ENVIAR IMAGEM (por coordenadas)
// =======================================================

async function sendImage(phone, imageX, imageY, devicePhone, app) {
  const appPackage = app || DEFAULT_APP;
  log("📸", "Enviando imagem para " + phone);
  log("📱", "App: " + appPackage);
  log("🎯", "Coordenadas: (" + imageX + ", " + imageY + ")");
  
  // 1. Abre conversa
  await abrirConversa(phone, appPackage);
  await sleep(3000);
  
  // 2. Clica no anexo
  log("📎", "Abrindo anexo...");
  await adb("shell input tap 508 1465");
  await sleep(1500);
  
  // 3. Clica na galeria
  log("🖼️", "Abrindo galeria...");
  await adb("shell input tap 440 961");
  await sleep(2000);
  
  // 4. Seleciona imagem pelas coordenadas
  log("👆", "Selecionando imagem...");
  await adb("shell input tap " + imageX + " " + imageY);
  await sleep(2000);
  
  // 5. Envia
  log("📤", "Enviando...");
  await adb("shell input tap 658 1455");
  await sleep(2000);
  
  // 6. Volta para conversa do dispositivo
  if (devicePhone) {
    log("🔄", "Abrindo conversa com dispositivo (" + devicePhone + ")...");
    await abrirConversa(devicePhone, appPackage);
    await sleep(1000);
  }
  
  log("✅", "Imagem enviada para " + phone);
  return { sent: true, type: "image", phone, imageX, imageY, app: appPackage };
}

// =======================================================
// LOOP PRINCIPAL
// =======================================================

async function loop() {
  if (busy) return;
  const task = await pullTask();
  if (!task) return;
  
  busy = true;
  let success = false, result = null, lastError = null;
  
  // Extrai dados do payload
  const { devicePhone, app, speed } = task.payload || {};
  
  for (let i = 1; i <= retry_max; i++) {
    try {
      log("🔄", "Tentativa " + i + "/" + retry_max);
      
      switch (task.action) {
        case "send_message":
        case "send_text":
          result = await sendMsg(
            task.payload.phone,
            task.payload.message || task.payload.text,
            devicePhone,
            app,
            speed
          );
          break;
          
        case "send_image":
          const imgX = task.payload.imageX;
          const imgY = task.payload.imageY;
          if (!imgX || !imgY) throw new Error("Payload precisa ter imageX e imageY");
          result = await sendImage(task.payload.phone, imgX, imgY, devicePhone, app);
          break;
          
        default:
          throw new Error("Action desconhecida: " + task.action);
      }
      
      success = true;
      break;
    } catch (err) {
      lastError = err;
      log("⚠️", "Erro: " + err.message);
      if (i < retry_max) await sleep(2000);
    }
  }
  
  if (success) await reportSuccess(task.id, result);
  else await reportFailure(task.id, { message: lastError?.message }, false);
  
  busy = false;
}

// =======================================================
// INICIALIZAÇÃO
// =======================================================

console.log("");
console.log("╔════════════════════════════════════════╗");
console.log("║      🤖 ZAP WORKER - ADB WHATSAPP      ║");
console.log("╠════════════════════════════════════════╣");
console.log("║  Device ID:    " + device_id.padEnd(23) + " ║");
console.log("║  ADB Device:   " + adb_device.padEnd(23) + " ║");
console.log("║  Dispatcher:   " + dispatcher_url.substring(0, 23).padEnd(23) + " ║");
console.log("║  Default App:  " + DEFAULT_APP.padEnd(23) + " ║");
console.log("╚════════════════════════════════════════╝");
console.log("");

try {
  await axios.get(dispatcher_url + "/health", { timeout: 5000 });
  log("✅", "Conectado ao Dispatcher");
} catch (err) {
  log("❌", "Dispatcher offline: " + err.message);
  process.exit(1);
}

try {
  const devices = await adb("devices");
  if (devices.includes(adb_device)) log("✅", "ADB: " + adb_device);
  else log("⚠️", "Device " + adb_device + " não encontrado");
} catch (err) {
  log("⚠️", "ADB erro: " + err.message);
}

log("🟢", "Aguardando tasks...");
console.log("");

setInterval(loop, poll_interval_ms);
setInterval(() => axios.get(dispatcher_url + "/task/" + device_id + "/next").catch(() => {}), 30000);

