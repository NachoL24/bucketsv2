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
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class BucketsNotificationListenerService extends NotificationListenerService {
    private static final String PREFS = "buckets-notification-capture";
    private static final String KEY_QUEUE = "queue";
    private static final Pattern AMOUNT = Pattern.compile("(?:[$€]|ARS\\s*)?\\s*([0-9][0-9.,]*)");

    @Override
    public void onNotificationPosted(StatusBarNotification notification) {
        String packageName = notification.getPackageName();
        if (!isSupportedPackage(packageName)) return;

        CharSequence titleValue = notification.getNotification().extras.getCharSequence("android.title");
        String title = titleValue == null ? "" : titleValue.toString();
        String rawText = extractNotificationText(notification, title);
        if (!isPaymentNotification(rawText)) return;
        Matcher matcher = AMOUNT.matcher(rawText);
        if (!matcher.find()) return;

        String amount = normalizeAmount(matcher.group(1));
        try {
            JSONObject candidate = new JSONObject();
            candidate.put("id", UUID.randomUUID().toString());
            candidate.put("source", sourceName(packageName));
            candidate.put("amount", amount);
            candidate.put("currency", rawText.contains("USD") ? "USD" : "ARS");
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
        String normalizedPackage = packageName.toLowerCase(Locale.ROOT);
        return normalizedPackage.contains("google.android.apps.walletnfcrel")
            || normalizedPackage.contains("galicia");
    }

    private boolean isPaymentNotification(String value) {
        String normalized = value.toLowerCase(Locale.ROOT);
        if (normalized.contains("clima") || normalized.contains("pronóstico")
            || normalized.contains("pronostico") || normalized.contains("weather")
            || normalized.contains("nubla") || normalized.contains("temperatura")
            || normalized.contains("humedad") || normalized.contains("lluvia")
            || normalized.contains("grados")) return false;
        return normalized.contains("pago") || normalized.contains("compra")
            || normalized.contains("consumo") || normalized.contains("gastaste")
            || normalized.contains("merchant") || normalized.contains("purchase")
            || normalized.contains("charged") || normalized.contains("debit")
            || normalized.contains("recibiste") || normalized.contains("recibió")
            || normalized.contains("recibio") || normalized.contains("te envió")
            || normalized.contains("te envio") || normalized.contains("transferencia")
            || normalized.contains("acreditado") || normalized.contains("acreditada")
            || normalized.contains("depósito") || normalized.contains("deposito");
    }

    private String sourceName(String packageName) {
        if (packageName.contains("google")) return "Google Pay";
        return "Galicia";
    }

    private String normalizeAmount(String value) {
        String normalized = value.trim();
        int lastDot = normalized.lastIndexOf('.');
        int lastComma = normalized.lastIndexOf(',');
        if (lastDot >= 0 && lastComma >= 0) {
            if (lastDot > lastComma) {
                normalized = normalized.replace(",", "");
            } else {
                normalized = normalized.replace(".", "").replace(",", ".");
            }
        } else if (lastDot >= 0) {
            int decimals = normalized.length() - lastDot - 1;
            if (decimals == 3) normalized = normalized.replace(".", "");
        } else if (lastComma >= 0) {
            int decimals = normalized.length() - lastComma - 1;
            if (decimals == 3) normalized = normalized.replace(",", "");
            else normalized = normalized.replace(",", ".");
        }
        return normalized;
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
