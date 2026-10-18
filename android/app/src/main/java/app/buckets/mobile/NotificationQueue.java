package app.buckets.mobile;

import android.content.Context;
import android.content.SharedPreferences;
import org.json.JSONArray;
import org.json.JSONObject;
import java.text.SimpleDateFormat;
import java.util.HashSet;
import java.util.Locale;
import java.util.Set;
import java.util.TimeZone;

/** One lock covers the listener and bridge; reads are acknowledged only after IDB commits. */
final class NotificationQueue {
    private static final String KEY = "queue";
    private static final long MAX_AGE_MS = 7L * 24 * 60 * 60 * 1000;

    private static boolean fresh(JSONObject item) {
        try {
            String value = item.getString("occurredAt");
            if (!value.matches("\\d{4}-\\d{2}-\\d{2}T\\d{2}:\\d{2}:\\d{2}\\.\\d{3}Z")) return false;
            SimpleDateFormat format = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss.SSS'Z'", Locale.US);
            format.setLenient(false);
            format.setTimeZone(TimeZone.getTimeZone("UTC"));
            long timestamp = format.parse(value).getTime();
            long now = System.currentTimeMillis();
            return timestamp > now - MAX_AGE_MS && timestamp <= now + 5 * 60 * 1000;
        } catch (Exception ignored) { return false; }
    }

    private static void persist(SharedPreferences preferences, JSONArray items) throws Exception {
        if (!preferences.edit().putString(KEY, items.toString()).commit()) throw new IllegalStateException();
    }

    private static JSONArray load(Context context) throws Exception {
        SharedPreferences encrypted = NotificationPrivacy.queuePreferences(context);
        SharedPreferences legacy = context.getSharedPreferences("buckets-notification-capture", Context.MODE_PRIVATE);
        JSONArray current = new JSONArray(encrypted.getString(KEY, "[]"));
        JSONArray old = new JSONArray(legacy.getString(KEY, "[]"));
        JSONArray merged = new JSONArray();
        Set<String> ids = new HashSet<>();
        // Legacy rows are appended first so the capacity limit keeps the newest arrivals.
        for (JSONArray batch : new JSONArray[] { old, current }) {
            for (int index = 0; index < batch.length(); index++) {
                JSONObject item = batch.optJSONObject(index);
                if (item != null && fresh(item) && ids.add(item.getString("id"))) merged.put(item);
            }
        }
        JSONArray retained = new JSONArray();
        for (int index = Math.max(0, merged.length() - 100); index < merged.length(); index++) retained.put(merged.get(index));
        if (legacy.contains(KEY) || !retained.toString().equals(current.toString())) persist(encrypted, retained);
        // Remove plaintext only after the encrypted copy is committed. A failed
        // cleanup is retried on the next read; IDs make the migration idempotent.
        if (legacy.contains(KEY) && !legacy.edit().remove(KEY).commit()) throw new IllegalStateException();
        return retained;
    }

    static synchronized JSONArray read(Context context) throws Exception { return load(context); }

    static synchronized void append(Context context, JSONObject item) throws Exception {
        JSONArray items = load(context);
        JSONArray retained = new JSONArray();
        for (int index = Math.max(0, items.length() - 99); index < items.length(); index++) retained.put(items.get(index));
        retained.put(item);
        persist(NotificationPrivacy.queuePreferences(context), retained);
    }

    static synchronized void acknowledge(Context context, JSONArray ids) throws Exception {
        Set<String> acknowledged = new HashSet<>();
        for (int index = 0; index < ids.length(); index++) acknowledged.add(ids.getString(index));
        JSONArray items = load(context);
        JSONArray retained = new JSONArray();
        for (int index = 0; index < items.length(); index++) {
            JSONObject item = items.getJSONObject(index);
            if (!acknowledged.contains(item.getString("id"))) retained.put(item);
        }
        persist(NotificationPrivacy.queuePreferences(context), retained);
    }

    // Compatibility for older clients; new shells use read + acknowledge.
    static synchronized JSONArray drain(Context context) throws Exception {
        JSONArray items = load(context);
        persist(NotificationPrivacy.queuePreferences(context), new JSONArray());
        return items;
    }
}
