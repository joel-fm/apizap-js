# 🤖 ZAP Worker - ADB WhatsApp

Worker que executa tarefas de WhatsApp via ADB.

## 📋 Pré-requisitos

- Node.js 18+
- ADB instalado e no PATH
- Device Android conectado via ADB

## 🚀 Instalação

```bash
npm install
```

## ⚙️ Configuração

Edite `config.json`:

```json
{
  "device_id": "device_001",        // ID único do worker no dispatcher
  "adb_device": "192.168.10.221:5555",  // IP:porta do device ADB
  "dispatcher_url": "http://192.168.10.61:3000",
  "poll_interval_ms": 1500,         // Intervalo de polling (ms)
  "retry_max": 3                    // Tentativas antes de falhar
}
```

## ▶️ Executar

```bash
npm start
```

## 📱 Conectar Device ADB

### Via WiFi (recomendado para produção):

```bash
# No device, ative depuração USB e conecte via cabo
adb tcpip 5555

# Desconecte o cabo e conecte via WiFi
adb connect 192.168.10.221:5555

# Verifique
adb devices
```

### Via USB:

```bash
# Apenas conecte o cabo USB com depuração ativa
adb devices
```

## 🔄 Replicar para Múltiplos Devices

```bash
# Copia worker para novo device
./clone_worker.sh device_002 192.168.10.222:5555
```

## 📡 Actions Suportadas

| Action | Payload | Status |
|--------|---------|--------|
| `send_message` | `{ phone, message }` | ✅ Implementado |
| `send_text` | `{ phone, text }` | ✅ Implementado |
| `send_image` | `{ phone, imageUrl, caption }` | 🚧 TODO |
| `check_online` | `{ phone }` | 🚧 TODO |

## 🐛 Troubleshooting

### Device não encontrado
```bash
adb kill-server
adb start-server
adb connect IP:5555
```

### Coordenadas erradas
```bash
# Descubra as coordenadas corretas do seu device
adb shell getevent -l
# Toque na tela e veja as coordenadas
```

### Caracteres especiais
O script converte acentos para ASCII. Se precisar de emojis, use códigos Unicode.

