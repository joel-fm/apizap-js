# ZapSafe Notifier

App Android para capturar notificações do WhatsApp e enviar para o servidor via HTTP.

## Como Compilar

### Opção 1: Android Studio
1. Abra o Android Studio
2. File → Open → Selecione a pasta `android-notification-app`
3. Aguarde o Gradle sincronizar
4. Build → Build APK

### Opção 2: Linha de Comando
```bash
cd android-notification-app
./gradlew assembleDebug
```

O APK será gerado em: `app/build/outputs/apk/debug/app-debug.apk`

## Como Usar

1. **Instale o APK** no celular
2. Abra o app **ZapSafe Notifier**
3. Configure:
   - **Webhook URL**: URL do seu servidor (ex: `https://seu-servidor.com/webhook/notifications`)
   - **Device ID**: Identificador único do dispositivo (ex: `device_001`)
4. Toque em **"Conceder Permissão de Notificações"**
5. Na tela que abrir, ative o **ZapSafe Notifier**
6. Toque em **"Testar Conexão"** para verificar

## Payload Enviado

```json
{
  "device_id": "device_001",
  "timestamp": 1703187600000,
  "app": "com.whatsapp.w4b",
  "sender": "João",
  "message": "Olá, tudo bem?"
}
```

## Endpoint no Servidor

Adicione este endpoint no seu dispatcher:

```javascript
app.post('/webhook/notifications', (req, res) => {
  const { device_id, sender, message, app, timestamp } = req.body;
  
  console.log(`[${device_id}] ${sender}: ${message}`);
  
  // Processar notificação aqui...
  
  res.json({ success: true });
});
```

## Vantagens

- ✅ Não usa ADB para capturar notificações
- ✅ Tempo real (instantâneo)
- ✅ Funciona em background
- ✅ Inicia automaticamente com o celular
- ✅ Baixo consumo de bateria
- ✅ Funciona com WiFi, 4G ou VPN

## Permissões Necessárias

- `INTERNET` - Para enviar notificações ao servidor
- `BIND_NOTIFICATION_LISTENER_SERVICE` - Para capturar notificações
- `RECEIVE_BOOT_COMPLETED` - Para iniciar com o celular

