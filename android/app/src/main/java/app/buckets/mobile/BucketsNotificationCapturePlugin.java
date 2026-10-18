package app.buckets.mobile;

import android.content.Intent;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;
import java.util.HashSet;
import java.util.Set;
import java.util.Locale;

@CapacitorPlugin(name = "NotificationCapture")
public class BucketsNotificationCapturePlugin extends Plugin {
    static final String ACTION_CAPTURED = "app.buckets.mobile.NOTIFICATION_CAPTURED";

    @com.getcapacitor.PluginMethod
    public void openNotificationAccessSettings(PluginCall call) {
        getContext().startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS));
        call.resolve();
    }

    @com.getcapacitor.PluginMethod
    public void configure(PluginCall call) {
        try {
            Set<String> packages = readTerms(call.getArray("packageFragments"));
            Set<String> terms = readTerms(call.getArray("financialTerms"));
            getContext().getSharedPreferences("buckets-notification-capture", android.content.Context.MODE_PRIVATE)
                .edit().putStringSet("parser_packages", packages).putStringSet("parser_terms", terms).apply();
            call.resolve();
        } catch (Exception error) {
            call.reject("Invalid parser configuration");
        }
    }

    private Set<String> readTerms(JSONArray values) throws Exception {
        if (values == null || values.length() == 0 || values.length() > 64) throw new IllegalArgumentException();
        Set<String> terms = new HashSet<>();
        for (int index = 0; index < values.length(); index++) {
            String value = values.getString(index).trim().toLowerCase(Locale.ROOT);
            if (value.isEmpty() || value.length() > 100) throw new IllegalArgumentException();
            terms.add(value);
        }
        return terms;
    }

    @com.getcapacitor.PluginMethod
    public void drain(PluginCall call) {
        try {
            JSONArray queue = BucketsNotificationListenerService.drain(getContext());
            JSObject result = new JSObject();
            result.put("items", queue.toString());
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Could not read notification queue");
        }
    }

    @com.getcapacitor.PluginMethod
    public void readPending(PluginCall call) {
        try {
            JSObject result = new JSObject();
            result.put("items", BucketsNotificationListenerService.readPending(getContext()).toString());
            call.resolve(result);
        } catch (Exception error) { call.reject("Could not read notification queue"); }
    }

    @com.getcapacitor.PluginMethod
    public void acknowledge(PluginCall call) {
        try {
            JSONArray ids = call.getArray("ids");
            if (ids == null || ids.length() > 100) throw new IllegalArgumentException();
            BucketsNotificationListenerService.acknowledge(getContext(), ids);
            call.resolve();
        } catch (Exception error) { call.reject("Could not acknowledge notifications"); }
    }

    @com.getcapacitor.PluginMethod
    public void sealText(PluginCall call) {
        try {
            String id = call.getString("id");
            String text = call.getString("text");
            if (id == null || id.isEmpty() || id.length() > 256 || text == null || text.length() > 65536) throw new IllegalArgumentException();
            JSObject result = new JSObject();
            result.put("ciphertext", NotificationPrivacy.seal(id, text));
            call.resolve(result);
        } catch (Exception error) { call.reject("Could not protect notification text"); }
    }

    @com.getcapacitor.PluginMethod
    public void openText(PluginCall call) {
        try {
            String id = call.getString("id");
            String ciphertext = call.getString("ciphertext");
            if (id == null || id.isEmpty() || id.length() > 256 || ciphertext == null || ciphertext.length() > 100000) throw new IllegalArgumentException();
            JSObject result = new JSObject();
            result.put("text", NotificationPrivacy.open(id, ciphertext));
            call.resolve(result);
        } catch (Exception error) { call.reject("Could not read protected notification text"); }
    }
}
