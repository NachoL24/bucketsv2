package app.buckets.mobile;

import android.content.SharedPreferences;

import androidx.security.crypto.EncryptedSharedPreferences;
import androidx.security.crypto.MasterKey;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.annotation.CapacitorPlugin;

import org.json.JSONObject;

@CapacitorPlugin(name = "SecureSession")
public class SecureSessionPlugin extends Plugin {
    private static final String PREFERENCES_NAME = "buckets-secure-session";
    private static final String ACCESS_TOKEN = "accessToken";
    private static final String REFRESH_TOKEN = "refreshToken";
    private static final String USER_ID = "userId";
    private static final String USER_EMAIL = "userEmail";
    private static final String USER_NAME = "userName";

    private SharedPreferences encryptedPreferences() throws Exception {
        MasterKey masterKey = new MasterKey.Builder(getContext())
            .setKeyScheme(MasterKey.KeyScheme.AES256_GCM)
            .build();

        return EncryptedSharedPreferences.create(
            getContext(),
            PREFERENCES_NAME,
            masterKey,
            EncryptedSharedPreferences.PrefKeyEncryptionScheme.AES256_SIV,
            EncryptedSharedPreferences.PrefValueEncryptionScheme.AES256_GCM
        );
    }

    @com.getcapacitor.PluginMethod
    public void saveSession(PluginCall call) {
        String accessToken = call.getString(ACCESS_TOKEN);
        String refreshToken = call.getString(REFRESH_TOKEN);
        JSObject user = call.getObject("user");
        String userId = user == null ? null : user.optString("id", null);
        String userEmail = user == null ? null : user.optString("email", null);

        if (accessToken == null || refreshToken == null || userId == null || userEmail == null) {
            call.reject("accessToken, refreshToken, and user.id/email are required");
            return;
        }

        try {
            SharedPreferences.Editor editor = encryptedPreferences().edit()
                .putString(ACCESS_TOKEN, accessToken)
                .putString(REFRESH_TOKEN, refreshToken)
                .putString(USER_ID, userId)
                .putString(USER_EMAIL, userEmail);

            if (user.isNull("name")) {
                editor.remove(USER_NAME);
            } else {
                editor.putString(USER_NAME, user.optString("name", null));
            }
            editor.apply();
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not securely save mobile session", error);
        }
    }

    @com.getcapacitor.PluginMethod
    public void getSession(PluginCall call) {
        try {
            SharedPreferences preferences = encryptedPreferences();
            String accessToken = preferences.getString(ACCESS_TOKEN, null);
            String refreshToken = preferences.getString(REFRESH_TOKEN, null);
            String userId = preferences.getString(USER_ID, null);
            String userEmail = preferences.getString(USER_EMAIL, null);

            JSObject result = new JSObject();
            if (accessToken == null || refreshToken == null || userId == null || userEmail == null) {
                result.put("session", JSONObject.NULL);
                call.resolve(result);
                return;
            }

            JSObject user = new JSObject();
            user.put("id", userId);
            user.put("email", userEmail);
            String userName = preferences.getString(USER_NAME, null);
            user.put("name", userName == null ? JSONObject.NULL : userName);

            JSObject session = new JSObject();
            session.put(ACCESS_TOKEN, accessToken);
            session.put(REFRESH_TOKEN, refreshToken);
            session.put("user", user);
            result.put("session", session);
            call.resolve(result);
        } catch (Exception error) {
            call.reject("Could not securely read mobile session", error);
        }
    }

    @com.getcapacitor.PluginMethod
    public void clearSession(PluginCall call) {
        try {
            encryptedPreferences().edit().clear().apply();
            call.resolve();
        } catch (Exception error) {
            call.reject("Could not clear mobile session", error);
        }
    }
}
