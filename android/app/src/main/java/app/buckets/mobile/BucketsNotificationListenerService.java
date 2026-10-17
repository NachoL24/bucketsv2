package app.buckets.mobile;

import android.content.Intent;
import android.service.notification.NotificationListenerService;
import android.service.notification.StatusBarNotification;

import org.json.JSONArray;
import org.json.JSONObject;

import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;
import java.util.TimeZone;
import java.util.UUID;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

public class BucketsNotificationListenerService extends NotificationListenerService {
    private static final String PREFS = "buckets-notification-capture";
    private static final String KEY_QUEUE = "queue";

    @Override
    public void onNotificationPosted(StatusBarNotification notification) {
        String packageName = notification.getPackageName();
        if (!isSupportedPackage(packageName)) return;

        CharSequence titleValue = notification.getNotification().extras.getCharSequence("android.title");
        String title = titleValue == null ? "" : titleValue.toString();
        String rawText = extractNotificationText(notification, title);
        if (!isPaymentNotification(rawText)) return;
        try {
            JSONObject candidate = new JSONObject();
            candidate.put("id", UUID.randomUUID().toString());
            candidate.put("source", sourceName(packageName));
            candidate.put("packageName", packageName);
            candidate.put("occurredAt", isoDate(notification.getPostTime()));
            candidate.put("rawText", rawText);
            append(candidate);
        } catch (Exception ignored) {
            // A malformed notification must never crash the listener.
        }
    }

    private String extractNotificationText(StatusBarNotification notification, String title) {
        android.os.Bundle extras = notification.getNotification().extras;
        StringBuilder content = new StringBuilder(title == null ? "" : title);
        String[] keys = {"android.text", "android.bigText", "android.subText", "android.infoText"};
        for (String key : keys) {
            CharSequence value = extras.getCharSequence(key);
            if (value != null) content.append(' ').append(value);
        }
        CharSequence[] lines = extras.getCharSequenceArray("android.textLines");
        if (lines != null) {
            for (CharSequence line : lines) {
                if (line != null) content.append(' ').append(line);
            }
        }
        CharSequence ticker = notification.getNotification().tickerText;
        if (ticker != null) content.append(' ').append(ticker);
        return content.toString().trim();
    }

    private String isoDate(long timestamp) {
        SimpleDateFormat formatter = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
        formatter.setTimeZone(TimeZone.getTimeZone("UTC"));
        return formatter.format(new Date(timestamp));
    }

    private boolean isSupportedPackage(String packageName) {
        String normalized = packageName.toLowerCase(Locale.ROOT);
        Set<String> defaults = new HashSet<>(Arrays.asList("google.android.apps.walletnfcrel", "galicia"));
        for (String fragment : getSharedPreferences(PREFS, MODE_PRIVATE).getStringSet("parser_packages", defaults)) {
            if (normalized.contains(fragment)) return true;
        }
        return false;
    }

    private boolean isPaymentNotification(String value) {
        String normalized = value.toLowerCase(Locale.ROOT);
        Set<String> defaults = new HashSet<>(Arrays.asList("pago", "compra", "consumo", "gastaste", "purchase", "charged", "recibiste", "transferencia", "acreditado", "deposito", "depósito", "refund"));
        for (String term : getSharedPreferences(PREFS, MODE_PRIVATE).getStringSet("parser_terms", defaults)) {
            if (normalized.contains(term)) return true;
        }
        return false;
    }

    private String sourceName(String packageName) {
        if (packageName.contains("google")) return "Google Pay";
        return packageName.contains("galicia") ? "Galicia" : packageName;
    }

    private synchronized void append(JSONObject candidate) throws Exception {
        String existing = getSharedPreferences(PREFS, MODE_PRIVATE).getString(KEY_QUEUE, "[]");
        JSONArray queue = new JSONArray(existing);
        queue.put(candidate);
        getSharedPreferences(PREFS, MODE_PRIVATE).edit().putString(KEY_QUEUE, queue.toString()).apply();
        sendBroadcast(new Intent(BucketsNotificationCapturePlugin.ACTION_CAPTURED));
    }

    static JSONArray drain(android.content.Context context) throws Exception {
        android.content.SharedPreferences preferences = context.getSharedPreferences(PREFS, MODE_PRIVATE);
        JSONArray queue = new JSONArray(preferences.getString(KEY_QUEUE, "[]"));
        preferences.edit().remove(KEY_QUEUE).apply();
        return queue;
    }
}
