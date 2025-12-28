package com.zapsafe.notifier;

import android.app.Notification;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;
import android.util.Log;

import org.json.JSONObject;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.HashSet;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class NotificationService extends NotificationListenerService {
    private static final String TAG = "ZapSafeNotifier";
    private static final Set<String> WHATSAPP_PACKAGES = new HashSet<>();
    
    private ExecutorService executor;
    private Set<String> sentNotifications = new HashSet<>();
    
    static {
        WHATSAPP_PACKAGES.add("com.whatsapp");
        WHATSAPP_PACKAGES.add("com.whatsapp.w4b");
    }

    @Override
    public void onCreate() {
        super.onCreate();
        executor = Executors.newSingleThreadExecutor();
        Log.d(TAG, "Serviço de notificações iniciado");
    }

    @Override
    public void onDestroy() {
        super.onDestroy();
        if (executor != null) {
            executor.shutdown();
        }
        Log.d(TAG, "Serviço de notificações parado");
    }

    @Override
    public void onNotificationPosted(StatusBarNotification sbn) {
        String packageName = sbn.getPackageName();
        
        // Filtra apenas WhatsApp
        if (!WHATSAPP_PACKAGES.contains(packageName)) {
            return;
        }

        Notification notification = sbn.getNotification();
        if (notification == null) return;

        Bundle extras = notification.extras;
        if (extras == null) return;

        String title = extras.getString(Notification.EXTRA_TITLE, "");
        String text = extras.getString(Notification.EXTRA_TEXT, "");
        String bigText = extras.getString(Notification.EXTRA_BIG_TEXT, "");
        
        // Usa bigText se disponível (mensagem completa)
        String message = (bigText != null && !bigText.isEmpty()) ? bigText : text;
        
        // Ignora notificações agrupadas
        if (message.contains("mensagens") || message.contains("messages")) {
            return;
        }
        
        // Ignora se já foi enviada (dedup)
        String key = title + "|" + message;
        if (sentNotifications.contains(key)) {
            return;
        }
        sentNotifications.add(key);
        
        // Limpa cache se muito grande
        if (sentNotifications.size() > 500) {
            sentNotifications.clear();
        }

        Log.d(TAG, "Nova notificação: " + title + " - " + message);
        
        // Envia para o servidor em background
        final String finalTitle = title;
        final String finalMessage = message;
        final String finalPackage = packageName;
        
        executor.execute(() -> sendToServer(finalPackage, finalTitle, finalMessage));
    }

    @Override
    public void onNotificationRemoved(StatusBarNotification sbn) {
        // Não faz nada quando notificação é removida
    }

    private void sendToServer(String app, String sender, String message) {
        SharedPreferences prefs = getSharedPreferences("config", MODE_PRIVATE);
        String webhookUrl = prefs.getString("webhook_url", "");
        String deviceId = prefs.getString("device_id", "");
        
        if (webhookUrl.isEmpty() || deviceId.isEmpty()) {
            Log.w(TAG, "Webhook ou Device ID não configurados");
            return;
        }

        try {
            JSONObject payload = new JSONObject();
            payload.put("device_id", deviceId);
            payload.put("timestamp", System.currentTimeMillis());
            payload.put("app", app);
            payload.put("sender", sender);
            payload.put("message", message);

            URL url = new URL(webhookUrl);
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("POST");
            conn.setRequestProperty("Content-Type", "application/json");
            conn.setDoOutput(true);
            conn.setConnectTimeout(10000);
            conn.setReadTimeout(10000);

            try (OutputStream os = conn.getOutputStream()) {
                byte[] input = payload.toString().getBytes(StandardCharsets.UTF_8);
                os.write(input, 0, input.length);
            }

            int responseCode = conn.getResponseCode();
            if (responseCode == 200 || responseCode == 201) {
                Log.d(TAG, "Notificação enviada com sucesso");
            } else {
                Log.w(TAG, "Erro ao enviar: HTTP " + responseCode);
            }
            
            conn.disconnect();
        } catch (Exception e) {
            Log.e(TAG, "Erro ao enviar notificação: " + e.getMessage());
        }
    }
}

