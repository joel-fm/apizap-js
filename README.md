# 📱 ADB WhatsApp Dispatcher

Sistema de fila FIFO para automação de WhatsApp via ADB.

## 🏗️ Arquitetura

```
┌─────────────┐     ┌─────────────────┐     ┌─────────────┐
│    n8n      │────▶│   Dispatcher    │────▶│   Redis     │
│  (webhook)  │     │   (Node.js)     │     │   (Fila)    │
└─────────────┘     └─────────────────┘     └─────────────┘
                           ▲
                           │ pull
                    ┌──────┴──────┐
                    │             │
              ┌─────────┐   ┌─────────┐
              │ Worker  │   │ Worker  │
              │ Device1 │   │ Device2 │
              └─────────┘   └─────────┘
```

## 🚀 Quick Start

### Com Docker (recomendado)

```bash
# Sobe tudo
docker-compose up -d

# Verifica logs
docker-compose logs -f dispatcher
```

### Sem Docker

```bash
# Instala dependências
npm install

# Copia e configura .env
cp .env.example .env

# Inicia (precisa de Redis rodando)
npm start
```

## 📡 API Endpoints

### Adicionar Task (n8n → Dispatcher)

```bash
POST /task
Content-Type: application/json

{
  "deviceId": "device_001",
  "action": "send_message",
  "payload": {
    "phone": "5511999999999",
    "message": "Olá, tudo bem?"
  },
  "callbackUrl": "https://n8n.exemplo.com/webhook/callback"
}
```

**Resposta:**
```json
{
  "success": true,
  "task": {
    "id": "uuid-da-task",
    "deviceId": "device_001",
    "action": "send_message",
    "status": "pending",
    "createdAt": "2024-01-01T00:00:00.000Z"
  },
  "queuePosition": 1
}
```

### Worker Puxa Próxima Task

```bash
GET /task/:deviceId/next
```

**Resposta (task disponível):**
```json
{
  "success": true,
  "task": {
    "id": "uuid-da-task",
    "deviceId": "device_001",
    "action": "send_message",
    "payload": { ... },
    "status": "processing"
  }
}
```

**Resposta (fila vazia ou ocupado):**
```json
{
  "success": true,
  "task": null,
  "reason": "queue_empty"  // ou "device_busy"
}
```

### Marcar Task Completa

```bash
POST /task/:taskId/complete
Content-Type: application/json

{
  "result": {
    "sent": true,
    "timestamp": "..."
  }
}
```

### Marcar Task Falha

```bash
POST /task/:taskId/fail
Content-Type: application/json

{
  "error": {
    "code": "TIMEOUT",
    "message": "Elemento não encontrado"
  },
  "requeue": true  // Recoloca na fila (máx 3 retries)
}
```

### Status Geral

```bash
GET /status
```

**Resposta:**
```json
{
  "status": "ok",
  "devices": {
    "device_001": {
      "pending": 5,
      "device": {
        "id": "device_001",
        "status": "idle",
        "lastSeen": "..."
      }
    }
  }
}
```

### Health Check

```bash
GET /health
```

## 📋 Actions Disponíveis

| Action | Descrição | Payload |
|--------|-----------|---------|
| `send_message` | Envia mensagem | `{ phone, message }` |
| `send_image` | Envia imagem | `{ phone, imageUrl, caption? }` |
| `check_online` | Verifica online | `{ phone }` |
| `get_chats` | Lista conversas | `{}` |

## 🔧 Configuração

| Variável | Descrição | Default |
|----------|-----------|---------|
| `PORT` | Porta da API | `3000` |
| `REDIS_HOST` | Host do Redis | `localhost` |
| `REDIS_PORT` | Porta do Redis | `6379` |

## 📊 Monitoramento

- **Redis Commander**: http://localhost:8081 (visualizar filas)
- **Health**: http://localhost:3000/health
- **Status**: http://localhost:3000/status

## 🔄 Fluxo da Task

```
1. n8n envia POST /task
   ↓
2. Task entra na fila FIFO do device (status: pending)
   ↓
3. Worker faz GET /task/:deviceId/next
   ↓
4. Task muda para "processing"
   ↓
5. Worker executa (ADB)
   ↓
6. Worker faz POST /task/:taskId/complete (ou /fail)
   ↓
7. Dispatcher notifica n8n via callbackUrl (TODO)
```

## 📝 Próximas Etapas

- [ ] **Etapa 2**: Worker base com ADB
- [ ] **Etapa 3**: Contrato definitivo e retry
- [ ] Callback para n8n
- [ ] Dashboard de monitoramento
- [ ] Métricas e logs estruturados

