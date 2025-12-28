import re

with open("/opt/workers/device_001/worker.js", "r") as f:
    content = f.read()

# 1. Adiciona variaveis
vars_add = '''
// Contador de erros consecutivos para detectar WhatsApp offline
let consecutiveErrors = 0;
const MAX_CONSECUTIVE_ERRORS = 5;
const WEBHOOK_WHATSAPP_OFFLINE = null; // URL do n8n para receber alerta
'''
content = content.replace("let shuttingDown = false;", "let shuttingDown = false;" + vars_add)

# 2. Adiciona funcoes antes do loop
funcs_add = '''
// =======================================================
// VERIFICACAO DE WHATSAPP (DETECTA BAN/PROBLEMAS)
// =======================================================

async function verificarTelaWhatsApp() {
  try {
    await adb("shell uiautomator dump /sdcard/ui_check.xml");
    await sleep(500);
    const xml = await adb("shell cat /sdcard/ui_check.xml");
    await adb("shell rm /sdcard/ui_check.xml").catch(() => {});
    const problems = ["Verificar", "verificar", "verify", "numero de telefone", "phone number", "banned", "banido", "suspenso", "Tente novamente", "Try again"];
    for (const p of problems) { if (xml.includes(p)) { log("ALERTA", "Problema: " + p); return { ok: false, reason: p }; } }
    return { ok: true };
  } catch (err) { return { ok: true }; }
}

async function reportarWhatsAppOffline(reason) {
  log("ALERTA", "WHATSAPP OFFLINE! Razao: " + reason + " | Erros: " + consecutiveErrors);
  try { await axios.post(dispatcher_url + "/device/" + device_id + "/whatsapp-offline", { reason, consecutiveErrors, webhookUrl: WEBHOOK_WHATSAPP_OFFLINE }, { timeout: 10000 }); log("OK", "Fila limpa"); } catch (err) { log("ERR", err.message); }
  consecutiveErrors = 0;
  log("PAUSA", "Aguardando 2 minutos...");
  await sleep(120000);
}

'''
content = content.replace("async function loop() {", funcs_add + "async function loop() {")

# 3. Modifica loop para contar erros
old = '''if (success) await reportSuccess(task.id, result);
  else await reportFailure(task.id, { message: lastError?.message }, false);
  busy = false; currentTaskId = null;
}'''

new = '''if (success) {
    await reportSuccess(task.id, result);
    consecutiveErrors = 0;
  } else {
    await reportFailure(task.id, { message: lastError?.message }, false);
    consecutiveErrors++;
    log("WARN", "Erros consecutivos: " + consecutiveErrors + "/" + MAX_CONSECUTIVE_ERRORS);
    if (consecutiveErrors >= MAX_CONSECUTIVE_ERRORS) {
      const check = await verificarTelaWhatsApp();
      if (!check.ok) { await reportarWhatsAppOffline(check.reason || "consecutive_errors"); }
      else { log("INFO", "Tela OK, resetando contador"); consecutiveErrors = 0; }
    }
  }
  busy = false; currentTaskId = null;
}'''

content = content.replace(old, new)

with open("/opt/workers/device_001/worker.js", "w") as f:
    f.write(content)

print("OK - Worker atualizado!")

