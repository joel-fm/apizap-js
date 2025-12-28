package com.zapsafe.notifier;

import android.app.Activity;
import android.content.ComponentName;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Bundle;
import android.provider.Settings;
import android.text.TextUtils;
import android.view.View;
import android.widget.Button;
import android.widget.EditText;
import android.widget.TextView;
import android.widget.Toast;

public class MainActivity extends Activity {
    private EditText etWebhookUrl;
    private EditText etDeviceId;
    private Button btnSave;
    private Button btnPermission;
    private Button btnTest;
    private TextView tvStatus;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        
        // Layout programático simples
        android.widget.LinearLayout layout = new android.widget.LinearLayout(this);
        layout.setOrientation(android.widget.LinearLayout.VERTICAL);
        layout.setPadding(40, 40, 40, 40);

        TextView title = new TextView(this);
        title.setText("ZapSafe Notifier");
        title.setTextSize(24);
        title.setPadding(0, 0, 0, 40);
        layout.addView(title);

        TextView labelWebhook = new TextView(this);
        labelWebhook.setText("Webhook URL:");
        layout.addView(labelWebhook);

        etWebhookUrl = new EditText(this);
        etWebhookUrl.setHint("https://seu-servidor.com/webhook");
        etWebhookUrl.setSingleLine(true);
        layout.addView(etWebhookUrl);

        TextView labelDevice = new TextView(this);
        labelDevice.setText("Device ID:");
        labelDevice.setPadding(0, 20, 0, 0);
        layout.addView(labelDevice);

        etDeviceId = new EditText(this);
        etDeviceId.setHint("device_001");
        etDeviceId.setSingleLine(true);
        layout.addView(etDeviceId);

        btnSave = new Button(this);
        btnSave.setText("Salvar Configuração");
        btnSave.setOnClickListener(v -> saveConfig());
        layout.addView(btnSave);

        btnPermission = new Button(this);
        btnPermission.setText("Conceder Permissão de Notificações");
        btnPermission.setOnClickListener(v -> openNotificationSettings());
        layout.addView(btnPermission);

        btnTest = new Button(this);
        btnTest.setText("Testar Conexão");
        btnTest.setOnClickListener(v -> testConnection());
        layout.addView(btnTest);

        tvStatus = new TextView(this);
        tvStatus.setPadding(0, 40, 0, 0);
        tvStatus.setTextSize(14);
        layout.addView(tvStatus);

        setContentView(layout);
        
        loadConfig();
        updateStatus();
    }

    @Override
    protected void onResume() {
        super.onResume();
        updateStatus();
    }

    private void loadConfig() {
        SharedPreferences prefs = getSharedPreferences("config", MODE_PRIVATE);
        etWebhookUrl.setText(prefs.getString("webhook_url", ""));
        etDeviceId.setText(prefs.getString("device_id", ""));
    }

    private void saveConfig() {
        String webhookUrl = etWebhookUrl.getText().toString().trim();
        String deviceId = etDeviceId.getText().toString().trim();

        if (webhookUrl.isEmpty() || deviceId.isEmpty()) {
            Toast.makeText(this, "Preencha todos os campos", Toast.LENGTH_SHORT).show();
            return;
        }

        SharedPreferences prefs = getSharedPreferences("config", MODE_PRIVATE);
        prefs.edit()
            .putString("webhook_url", webhookUrl)
            .putString("device_id", deviceId)
            .apply();

        Toast.makeText(this, "Configuração salva!", Toast.LENGTH_SHORT).show();
        updateStatus();
    }

    private void openNotificationSettings() {
        Intent intent = new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS);
        startActivity(intent);
    }

    private boolean isNotificationServiceEnabled() {
        String pkgName = getPackageName();
        String flat = Settings.Secure.getString(getContentResolver(), "enabled_notification_listeners");
        if (!TextUtils.isEmpty(flat)) {
            String[] names = flat.split(":");
            for (String name : names) {
                ComponentName cn = ComponentName.unflattenFromString(name);
                if (cn != null && TextUtils.equals(pkgName, cn.getPackageName())) {
                    return true;
                }
            }
        }
        return false;
    }

    private void updateStatus() {
        StringBuilder status = new StringBuilder();
        
        SharedPreferences prefs = getSharedPreferences("config", MODE_PRIVATE);
        String webhookUrl = prefs.getString("webhook_url", "");
        String deviceId = prefs.getString("device_id", "");
        
        status.append("📱 Device ID: ").append(deviceId.isEmpty() ? "Não configurado" : deviceId).append("\n");
        status.append("🌐 Webhook: ").append(webhookUrl.isEmpty() ? "Não configurado" : "Configurado").append("\n");
        status.append("🔔 Permissão: ").append(isNotificationServiceEnabled() ? "✅ Concedida" : "❌ Não concedida").append("\n");
        
        if (!webhookUrl.isEmpty() && !deviceId.isEmpty() && isNotificationServiceEnabled()) {
            status.append("\n✅ PRONTO! Capturando notificações do WhatsApp.");
        } else {
            status.append("\n⚠️ Configure todos os itens acima.");
        }
        
        tvStatus.setText(status.toString());
    }

    private void testConnection() {
        SharedPreferences prefs = getSharedPreferences("config", MODE_PRIVATE);
        String webhookUrl = prefs.getString("webhook_url", "");
        String deviceId = prefs.getString("device_id", "");

        if (webhookUrl.isEmpty() || deviceId.isEmpty()) {
            Toast.makeText(this, "Configure webhook e device ID primeiro", Toast.LENGTH_SHORT).show();
            return;
        }

        Toast.makeText(this, "Testando conexão...", Toast.LENGTH_SHORT).show();

        new Thread(() -> {
            try {
                org.json.JSONObject payload = new org.json.JSONObject();
                payload.put("device_id", deviceId);
                payload.put("timestamp", System.currentTimeMillis());
                payload.put("app", "com.zapsafe.notifier");
                payload.put("sender", "TESTE");
                payload.put("message", "Conexão OK!");

                java.net.URL url = new java.net.URL(webhookUrl);
                java.net.HttpURLConnection conn = (java.net.HttpURLConnection) url.openConnection();
                conn.setRequestMethod("POST");
                conn.setRequestProperty("Content-Type", "application/json");
                conn.setDoOutput(true);
                conn.setConnectTimeout(10000);
                conn.setReadTimeout(10000);

                try (java.io.OutputStream os = conn.getOutputStream()) {
                    byte[] input = payload.toString().getBytes(java.nio.charset.StandardCharsets.UTF_8);
                    os.write(input, 0, input.length);
                }

                int responseCode = conn.getResponseCode();
                conn.disconnect();

                runOnUiThread(() -> {
                    if (responseCode == 200 || responseCode == 201) {
                        Toast.makeText(this, "✅ Conexão OK!", Toast.LENGTH_LONG).show();
                    } else {
                        Toast.makeText(this, "❌ Erro: HTTP " + responseCode, Toast.LENGTH_LONG).show();
                    }
                });
            } catch (Exception e) {
                runOnUiThread(() -> {
                    Toast.makeText(this, "❌ Erro: " + e.getMessage(), Toast.LENGTH_LONG).show();
                });
            }
        }).start();
    }
}

