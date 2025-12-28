# 📱 ADB WhatsApp Automation - Guia Completo

Sistema para automação de WhatsApp via ADB com Node.js.

---

## 📋 Índice

1. [Visão Geral](#-visão-geral)
2. [Arquitetura](#-arquitetura)
3. [Requisitos](#-requisitos)
4. [Instalação do Dispatcher](#-instalação-do-dispatcher)
5. [Instalação do Worker](#-instalação-do-worker)
6. [Configuração do ADBKeyboard](#-configuração-do-adbkeyboard)
7. [Payloads de Exemplo](#-payloads-de-exemplo)
8. [Endpoints da API](#-endpoints-da-api)
9. [Notification Listener](#-notification-listener)
10. [Troubleshooting](#-troubleshooting)
11. [Comandos Úteis](#-comandos-úteis)

---

## 🎯 Visão Geral

O sistema é composto por 3 componentes:

| Componente | Função |
|------------|--------|
| **Dispatcher** | API central que gerencia fila de tasks |
| **Worker** | Executa tasks via ADB no Android |
| **Notification Listener** | Captura notificações do WhatsApp |

---

## 🏗️ Arquitetura

```
┌─────────────┐     ┌─────────────┐     ┌─────────────┐
│    n8n      │────▶│  Dispatcher │────▶│   Worker    │
│  (webhook)  │     │  (API+Redis)│     │  (ADB)      │
└─────────────┘     └─────────────┘     └──────┬──────┘
                                               │
                                               ▼
                                        ┌─────────────┐
                                        │   Android   │
                                        │  (WhatsApp) │
                                        └─────────────┘
```

---

## 📦 Requisitos

### VM/Servidor (Dispatcher)
- Debian 12 ou Ubuntu 22.04
- Docker + Docker Compose
- Node.js 18+
- 2GB RAM, 2 vCPUs

### Android
- ADB Debug ativado via WiFi
- WhatsApp Business instalado
- ADBKeyboard instalado (para emojis)

---

## 🚀 Instalação do Dispatcher

### 1. Crie a estrutura na VM:

```bash
mkdir -p /opt/adb-jon-js/src/services /opt/adb-jon-js/src/routes
cd /opt/adb-jon-js
```

### 2. Cole o comando de deploy completo:

```bash
# package.json
cat > package.json << 'EOF'
{
  "name": "adb-whatsapp-dispatcher",
  "version": "1.0.0",
  "main": "src/server.js",
  "scripts": { "start": "node src/server.js" },
  "dependencies": {
    "express": "^4.18.2",
    "ioredis": "^5.3.2",
    "uuid": "^9.0.0",
    "dotenv": "^16.3.1",
    "cors": "^2.8.5"
  }
}
EOF

# Dockerfile
cat > Dockerfile << 'EOF'
FROM node:18-alpine
WORKDIR /app
COPY package*.json ./
RUN npm ci --only=production
COPY . .
EXPOSE 3000
CMD ["npm", "start"]
EOF

# docker-compose.yml
cat > docker-compose.yml << 'EOF'
version: '3.8'
services:
  dispatcher:
    build: .
    container_name: adb-dispatcher
    ports:
      - "3000:3000"
    environment:
      - PORT=3000
      - REDIS_HOST=redis
      - REDIS_PORT=6379
    depends_on:
      - redis
    restart: unless-stopped
  redis:
    image: redis:7-alpine
    container_name: adb-redis
    ports:
      - "6379:6379"
    volumes:
      - redis_data:/data
    command: redis-server --appendonly yes
    restart: unless-stopped
  redis-commander:
    image: rediscommander/redis-commander:latest
    container_name: adb-redis-commander
    environment:
      - REDIS_HOSTS=local:redis:6379
    ports:
      - "8081:8081"
    depends_on:
      - redis
    restart: unless-stopped
volumes:
  redis_data:
EOF
```

### 3. Crie os arquivos do servidor:

**src/server.js:**
```javascript
require('dotenv').config();
const express = require('express');
const cors = require('cors');
const taskRoutes = require('./routes/task');
const deviceManager = require('./services/deviceManager');
const queue = require('./services/queue');

const app = express();
const PORT = process.env.PORT || 3000;

app.use(cors());
app.use(express.json());
app.use('/task', taskRoutes);

app.get('/health', (req, res) => {
  res.json({ status: 'ok', timestamp: new Date().toISOString(), service: 'dispatcher' });
});

app.get('/status', async (req, res) => {
  try {
    const devices = deviceManager.getAllDevices();
    const queues = {};
    for (const deviceId of Object.keys(devices)) {
      queues[deviceId] = { pending: await queue.getQueueLength(deviceId), device: devices[deviceId] };
    }
    res.json({ status: 'ok', devices: queues, timestamp: new Date().toISOString() });
  } catch (error) { 
    res.status(500).json({ error: error.message }); 
  }
});

async function start() {
  try {
    await queue.connect();
    app.listen(PORT, '0.0.0.0', () => {
      console.log('🚀 Dispatcher rodando na porta ' + PORT);
    });
  } catch (error) { 
    console.error('❌ Erro ao iniciar:', error); 
    process.exit(1); 
  }
}

start();
```

### 4. Suba os containers:

```bash
docker compose up -d --build
```

### 5. Verifique se está rodando:

```bash
curl http://localhost:3000/health
# Deve retornar: {"status":"ok",...}
```

---

## 👷 Instalação do Worker

### 1. Crie a estrutura:

```bash
mkdir -p /opt/workers/device_001
cd /opt/workers/device_001
```

### 2. Crie os arquivos:

**package.json:**
```json
{
  "name": "zap-worker",
  "version": "1.0.0",
  "type": "module",
  "scripts": { "start": "node worker.js" },
  "dependencies": { "axios": "^1.6.7" }
}
```

**config.json:**
```json
{
  "device_id": "device_001",
  "adb_device": "192.168.10.221:5555",
  "dispatcher_url": "http://localhost:3000",
  "poll_interval_ms": 1500,
  "retry_max": 3
}
```

### 3. Cole o worker.js (do arquivo update-worker.txt)

### 4. Instale dependências:

```bash
npm install
```

### 5. Conecte o Android via ADB:

```bash
adb connect 192.168.10.221:5555
adb devices  # Deve mostrar o device
```

### 6. Inicie o worker:

```bash
# Em foreground (para ver logs)
node worker.js

# Em background (continua rodando)
nohup node worker.js > worker.log 2>&1 &
```

---

## ⌨️ Configuração do ADBKeyboard

O ADBKeyboard é necessário para enviar **emojis** e **caracteres especiais**.

### 1. Baixe e instale:

```bash
cd /tmp
wget https://github.com/senzhk/ADBKeyBoard/raw/master/ADBKeyboard.apk
adb -s 192.168.10.221:5555 install ADBKeyboard.apk
```

### 2. Ative via ADB:

```bash
adb -s 192.168.10.221:5555 shell ime enable com.android.adbkeyboard/.AdbIME
adb -s 192.168.10.221:5555 shell ime set com.android.adbkeyboard/.AdbIME
```

### 3. Teste:

```bash
adb -s 192.168.10.221:5555 shell "am broadcast -a ADB_INPUT_TEXT --es msg 'Teste 😀🎉'"
```

---

## 📦 Payloads de Exemplo

### Enviar Mensagem de Texto

```json
{
  "deviceId": "device_001",
  "action": "send_message",
  "payload": {
    "phone": "5516974069851",
    "message": "Olá! Tudo bem? 😀🎉",
    "devicePhone": "5511957592076",
    "app": "com.whatsapp.w4b",
    "speed": {
      "min": 50,
      "max": 150,
      "errorChance": 3
    }
  }
}
```

### Enviar Imagem Simples

```json
{
  "deviceId": "device_001",
  "action": "send_image",
  "payload": {
    "phone": "5516974069851",
    "imageX": 124,
    "imageY": 980,
    "devicePhone": "5511957592076",
    "app": "com.whatsapp.w4b"
  }
}
```

### Enviar Imagem com Legenda

```json
{
  "deviceId": "device_001",
  "action": "send_image",
  "payload": {
    "phone": "5516974069851",
    "imageX": 124,
    "imageY": 980,
    "caption": "Olha essa imagem! 😍🔥",
    "devicePhone": "5511957592076",
    "app": "com.whatsapp.w4b"
  }
}
```

### Enviar Imagem com Visualização Única

```json
{
  "deviceId": "device_001",
  "action": "send_image",
  "payload": {
    "phone": "5516974069851",
    "imageX": 124,
    "imageY": 980,
    "caption": "Só você pode ver! 🤫",
    "viewonce": true,
    "devicePhone": "5511957592076",
    "app": "com.whatsapp.w4b"
  }
}
```

---

## 🔌 Endpoints da API

### Health Check
```
GET /health
```

### Status do Sistema
```
GET /status
```

### Criar Task
```
POST /task
Content-Type: application/json

{
  "deviceId": "device_001",
  "action": "send_message",
  "payload": { ... }
}
```

### Próxima Task (usado pelo Worker)
```
GET /task/:deviceId/next
```

### Completar Task
```
POST /task/:taskId/complete
Content-Type: application/json

{
  "result": { ... }
}
```

### Falhar Task
```
POST /task/:taskId/fail
Content-Type: application/json

{
  "error": { "message": "..." },
  "requeue": false
}
```

### Ver Tasks Pendentes
```
GET /task/:deviceId/pending
```

---

## 🔔 Notification Listener

Serviço separado para capturar notificações do WhatsApp.

### 1. Crie a estrutura:

```bash
mkdir -p /opt/notification-listener
cd /opt/notification-listener
```

### 2. package.json:

```json
{
  "name": "notification-listener",
  "version": "1.0.0",
  "type": "module",
  "scripts": { "start": "node listener.js" },
  "dependencies": { "axios": "^1.6.7" }
}
```

### 3. config.json:

```json
{
  "device_id": "device_001",
  "adb_device": "192.168.10.221:5555",
  "webhook_url": "https://seu-webhook.com/notifications",
  "poll_interval_ms": 3000,
  "apps_to_monitor": ["com.whatsapp", "com.whatsapp.w4b"]
}
```

### 4. listener.js:

```javascript
import { exec } from "child_process";
import axios from "axios";
import fs from "fs";

const config = JSON.parse(fs.readFileSync("./config.json"));
const { device_id, adb_device, webhook_url } = config;

let seen = new Set();

function log(m) { 
  console.log(`[${new Date().toISOString().substr(11,8)}] ${m}`); 
}

function adb(cmd) {
  return new Promise((res) => {
    exec(`adb -s ${adb_device} ${cmd}`, {timeout:15000, maxBuffer:52428800}, (e,o) => {
      res(o || "");
    });
  });
}

async function poll() {
  const out = await adb("shell dumpsys notification --noredact");
  
  if (!out.toLowerCase().includes("whatsapp")) return;
  
  const notifs = [];
  const blocks = out.split(/NotificationRecord\{/);
  
  for (const block of blocks) {
    if (!block.includes("whatsapp")) continue;
    
    const pkg = block.match(/pkg=([^\s]+)/)?.[1] || "";
    const title = block.match(/android\.title=String \(([^)]+)\)/)?.[1] || "";
    const text = block.match(/android\.text=String \(([^)]+)\)/)?.[1] || "";
    const bigText = block.match(/android\.bigText=String \(([^)]+)\)/)?.[1] || "";
    
    const message = bigText || text;
    if (!message || message.includes("mensagens de")) continue;
    
    notifs.push({ app: pkg, sender: title, message });
  }
  
  const fresh = notifs.filter(n => {
    const k = `${n.sender}-${n.message}`.substring(0,50);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  
  if (fresh.length > 0) {
    log(`🔔 ${fresh.length} notificação(ões) nova(s)!`);
    
    axios.post(webhook_url, {
      timestamp: new Date().toISOString(),
      deviceId: device_id,
      notifications: fresh
    }).catch(e => log(`⚠️ ${e.message}`));
  }
  
  if (seen.size > 200) seen = new Set();
}

console.log("🔔 Notification Listener iniciado");
setInterval(() => poll().catch(e => log(`❌ ${e.message}`)), 3000);
poll();
```

### 5. Inicie:

```bash
npm install
nohup node listener.js > listener.log 2>&1 &
```

---

## 🔧 Troubleshooting

### Task travada em "processing"

**Problema:** Task fica eternamente em "processing" e bloqueia a fila.

**Causa:** Worker foi parado no meio da execução.

**Solução:**
```bash
# 1. Verifica qual task está travada
curl http://localhost:3000/task/device_001/next

# 2. Pega o ID e força complete
curl -X POST http://localhost:3000/task/TASK_ID/complete \
  -H "Content-Type: application/json" \
  -d '{"result":{"forced":true}}'
```

### Worker não processa tasks

**Problema:** Worker mostra "Aguardando tasks..." mas não processa.

**Solução:**
1. Verifique se tem task travada (ver acima)
2. Verifique se o ADB está conectado: `adb devices`
3. Reinicie o worker

### Emojis não funcionam

**Problema:** Emojis aparecem como `?` ou dão erro.

**Solução:**
1. Instale o ADBKeyboard (ver seção acima)
2. Ative como teclado padrão
3. Teste: `adb shell "am broadcast -a ADB_INPUT_TEXT --es msg '😀'"`

### Caractere `?` vira outra letra

**Problema:** Interrogação aparece como `b` ou outro caractere.

**Solução:** O ADBKeyboard resolve isso. Certifique-se de que está ativo.

---

## 🛠️ Comandos Úteis

### Verificar status do sistema
```bash
curl http://localhost:3000/status
```

### Ver tasks pendentes
```bash
curl http://localhost:3000/task/device_001/pending
```

### Forçar complete de task travada
```bash
curl -X POST http://localhost:3000/task/TASK_ID/complete \
  -H "Content-Type: application/json" \
  -d '{"result":{"forced":true}}'
```

### Ver logs do worker
```bash
tail -f /opt/workers/device_001/worker.log
```

### Reiniciar worker
```bash
pkill -f "node worker.js"
cd /opt/workers/device_001
nohup node worker.js > worker.log 2>&1 &
```

### Verificar conexão ADB
```bash
adb devices
adb -s 192.168.10.221:5555 shell echo "OK"
```

### Testar digitação
```bash
adb -s 192.168.10.221:5555 shell "am broadcast -a ADB_INPUT_TEXT --es msg 'Teste 123'"
```

### Reiniciar containers Docker
```bash
cd /opt/adb-jon-js
docker compose restart
```

### Ver logs do Dispatcher
```bash
cd /opt/adb-jon-js
docker compose logs -f dispatcher
```

---

## 📊 Coordenadas do Dispositivo

As coordenadas dependem do seu dispositivo. Aqui estão as configuradas:

### Mensagem de Texto
| Ação | X | Y |
|------|---|---|
| Campo de texto | 1345 | 1006 |

### Envio de Imagem
| Ação | X | Y |
|------|---|---|
| Botão anexo | 508 | 1465 |
| Ícone galeria | 440 | 961 |
| Botão Recentes | 361 | 794 |
| Downloads | 340 | 1250 |
| Campo legenda | 175 | 1454 |
| Botão viewonce | 572 | 1426 |
| Botão enviar | 658 | 1455 |

### Como descobrir coordenadas
Ative nas opções do desenvolvedor:
- **Configurações** → **Sobre o telefone** → Toque 7x em "Número da versão"
- **Configurações** → **Sistema** → **Opções do desenvolvedor**
- Ative **"Localização do ponteiro"**

Agora quando tocar na tela, verá as coordenadas X e Y no topo.

---

## 📝 Estrutura de Arquivos

```
/opt/
├── adb-jon-js/                 # Dispatcher
│   ├── docker-compose.yml
│   ├── Dockerfile
│   ├── package.json
│   └── src/
│       ├── server.js
│       ├── routes/
│       │   └── task.js
│       └── services/
│           ├── queue.js
│           └── deviceManager.js
│
├── workers/
│   └── device_001/             # Worker
│       ├── package.json
│       ├── config.json
│       ├── worker.js
│       └── worker.log
│
└── notification-listener/      # Listener
    ├── package.json
    ├── config.json
    ├── listener.js
    └── listener.log
```

---

## 🎯 Próximos Passos

- [ ] Adicionar mais devices/workers
- [ ] Implementar timeout automático para tasks
- [ ] Dashboard de monitoramento
- [ ] Envio de áudio (requer root ou app especial)
- [ ] Respostas automáticas via Notification Listener

---

**Última atualização:** Dezembro 2024

