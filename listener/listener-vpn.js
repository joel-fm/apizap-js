import axios from "axios";
import { exec } from "child_process";
import fs from "fs";

const config = JSON.parse(fs.readFileSync("./config.json"));
const { device_id, adb_device, webhook_url, poll_interval_ms, apps_to_monitor } = config;

let seen = new Set();
let lastReconnect = 0;
const RECONNECT_INTERVAL = 60000; // Reconecta no maximo a cada 60s (nao conflitar com worker)

function log(m) {
  console.log("[" + new Date().toISOString().substr(11,8) + "] " + m);
}

function adb(cmd, timeout) {
  return new Promise(function(resolve, reject) {
    exec("adb -s " + adb_device + " " + cmd, { timeout: timeout || 30000, maxBuffer: 10485760 }, function(err, stdout) {
      if (err) reject(err);
      else resolve(stdout);
    });
  });
}

async function reconnectAdb() {
  const now = Date.now();
  if (now - lastReconnect < RECONNECT_INTERVAL) {
    return false; // Nao reconecta se foi recente
  }
  
  lastReconnect = now;
  log("Reconectando ADB...");
  
  try {
    // NAO faz disconnect para nao atrapalhar o worker
    await adb("connect " + adb_device, 10000);
    log("ADB reconectado!");
    return true;
  } catch (e) {
    log("Falha reconectar: " + e.message);
    return false;
  }
}

function parseNotifs(output) {
  var notifs = [];
  var records = output.split("NotificationRecord(");
  
  for (var i = 1; i < records.length; i++) {
    var rec = records[i];
    var pkgM = rec.match(/pkg=([^\s]+)/);
    if (!pkgM) continue;
    
    var pkg = pkgM[1];
    var isWA = apps_to_monitor.some(function(a) { return pkg.indexOf(a) >= 0; });
    if (!isWA) continue;
    
    var titleM = rec.match(/android\.title=String \(([^)]*)\)/);
    var title = titleM ? titleM[1] : "";
    
    var textM = rec.match(/android\.text=String \(([^)]*)\)/);
    var text = textM ? textM[1] : "";
    
    var bigM = rec.match(/android\.bigText=String \(([^)]*)\)/);
    var big = bigM ? bigM[1] : "";
    
    var msg = big || text;
    
    // Filtra mensagens agrupadas
    if (msg && msg.indexOf("mensagens") < 0 && msg.indexOf("new messages") < 0 && title) {
      notifs.push({ app: pkg, sender: title, message: msg });
    }
  }
  return notifs;
}

async function sendWebhook(notifs) {
  try {
    await axios.post(webhook_url, {
      device_id: device_id,
      timestamp: new Date().toISOString(),
      notifications: notifs
    }, { timeout: 10000 });
    log("Webhook enviado: " + notifs.length + " notificacoes");
  } catch (e) {
    log("Erro webhook: " + e.message);
  }
}

async function poll() {
  try {
    var out = await adb("shell dumpsys notification --noredact");
    var notifs = parseNotifs(out);
    var fresh = [];
    
    for (var i = 0; i < notifs.length; i++) {
      var n = notifs[i];
      var k = n.sender + "|" + n.message;
      if (!seen.has(k)) {
        seen.add(k);
        fresh.push(n);
      }
    }
    
    if (fresh.length > 0) {
      log("Novas: " + fresh.length);
      await sendWebhook(fresh);
    }
    
    // Limpa cache a cada 1000 entradas
    if (seen.size > 1000) {
      seen.clear();
      log("Cache limpo");
    }
    
  } catch (e) {
    // Em caso de erro, tenta reconectar (respeitando intervalo)
    if (e.message && (e.message.includes("not found") || e.message.includes("closed") || e.message.includes("offline"))) {
      await reconnectAdb();
    }
  }
}

// Startup
console.log("\nNOTIFICATION LISTENER v7 (VPN)");
console.log("Device: " + adb_device);
console.log("Webhook: " + webhook_url);
console.log("Intervalo: " + poll_interval_ms + "ms\n");

// Conecta inicialmente
await reconnectAdb();
log("Monitorando...");

// Loop principal
setInterval(poll, poll_interval_ms);

