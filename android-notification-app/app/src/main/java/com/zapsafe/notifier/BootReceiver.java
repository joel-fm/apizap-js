package com.zapsafe.notifier;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.util.Log;

public class BootReceiver extends BroadcastReceiver {
    private static final String TAG = "ZapSafeNotifier";

    @Override
    public void onReceive(Context context, Intent intent) {
        if (Intent.ACTION_BOOT_COMPLETED.equals(intent.getAction())) {
            Log.d(TAG, "Boot completed - serviço de notificações será ativado automaticamente");
            // O NotificationListenerService é gerenciado pelo sistema
            // Não precisa iniciar manualmente
        }
    }
}

