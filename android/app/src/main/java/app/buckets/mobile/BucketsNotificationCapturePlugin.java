package app.buckets.mobile;

import android.content.Intent;
import android.provider.Settings;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONArray;

@CapacitorPlugin(name = "NotificationCapture")
public class BucketsNotificationCapturePlugin extends Plugin {
    static final String ACTION_CAPTURED = "app.buckets.mobile.NOTIFICATION_CAPTURED";

    @com.getcapacitor.PluginMethod
    public void openNotificationAccessSettings(PluginCall call) {
        getContext().startActivity(new Intent(Settings.ACTION_NOTIFICATION_LISTENER_SETTINGS));
        call.resolve();
    }

    @com.getcapacitor.PluginMethod
    public void drain(PluginCall call) {
        try {
            JSONArray queue = BucketsNotificationListenerService.drain(getContext());
            JSObject result = new JSObject();
            result.put("items", queue.toString());
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Could not read notification queue", error);
        }
    }
}
