package au.com.civicmaps.platewatch;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.content.pm.SigningInfo;
import android.net.Uri;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * In-app APK updates (owner 10/12/2026). Reports the installed version and native fingerprint, and
 * installs a newer APK from the PlateWatch server: it downloads to the app's cache, checks the
 * SHA-256 the server published and that the APK is signed with this app's own certificate, then
 * hands it to Android's installer, which asks the officer to confirm. Android itself refuses an
 * APK signed with a different key; the signer check here gives a clear message instead.
 */
@CapacitorPlugin(name = "AppUpdate")
public class AppUpdate extends Plugin {
    private final ExecutorService io = Executors.newSingleThreadExecutor();

    private PackageInfo self() throws PackageManager.NameNotFoundException {
        PackageManager pm = getContext().getPackageManager();
        return Build.VERSION.SDK_INT >= 28
            ? pm.getPackageInfo(getContext().getPackageName(), PackageManager.GET_SIGNING_CERTIFICATES)
            : pm.getPackageInfo(getContext().getPackageName(), PackageManager.GET_SIGNATURES);
    }

    static String hex(byte[] b) {
        StringBuilder s = new StringBuilder();
        for (byte x : b) s.append(String.format(Locale.ROOT, "%02x", x));
        return s.toString();
    }

    @SuppressWarnings("deprecation")
    private static Signature[] signers(PackageInfo p) {
        if (Build.VERSION.SDK_INT >= 28) {
            SigningInfo si = p.signingInfo;
            if (si == null) return new Signature[0];
            return si.hasMultipleSigners() ? si.getApkContentsSigners() : si.getSigningCertificateHistory();
        }
        return p.signatures == null ? new Signature[0] : p.signatures;
    }

    private static String signerSha256(PackageInfo p) throws Exception {
        Signature[] s = signers(p);
        if (s.length == 0) return "";
        // The current signer is the last in the history.
        return hex(MessageDigest.getInstance("SHA-256").digest(s[s.length - 1].toByteArray()));
    }

    private boolean canInstall() {
        return Build.VERSION.SDK_INT < 26 || getContext().getPackageManager().canRequestPackageInstalls();
    }

    @PluginMethod
    @SuppressWarnings("deprecation")
    public void getInfo(PluginCall call) {
        try {
            PackageInfo p = self();
            JSObject out = new JSObject();
            out.put("versionName", p.versionName);
            out.put("versionCode", Build.VERSION.SDK_INT >= 28 ? p.getLongVersionCode() : p.versionCode);
            out.put("nativeHash", getContext().getString(R.string.native_hash));
            out.put("signerSha256", signerSha256(p));
            out.put("canInstall", canInstall());
            call.resolve(out);
        } catch (Exception e) {
            call.reject(e.getMessage());
        }
    }

    /** Opens Android's "Install unknown apps" setting for PlateWatch. */
    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        Intent i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES, Uri.parse("package:" + getContext().getPackageName()));
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    /** { url, sha256, size }: download, verify, then start Android's installer. */
    @PluginMethod
    public void install(PluginCall call) {
        String url = call.getString("url");
        String sha = call.getString("sha256", "").toLowerCase(Locale.ROOT);
        long size = call.getLong("size", 0L);
        if (url == null || !url.startsWith("https://") || !sha.matches("[0-9a-f]{64}")) {
            call.reject("An HTTPS url and a SHA-256 are required.");
            return;
        }
        if (!canInstall()) {
            call.reject("PlateWatch is not allowed to install updates yet.", "install_not_allowed");
            return;
        }
        io.execute(() -> {
            File dir = new File(getContext().getCacheDir(), "updates");
            File apk = new File(dir, "platewatch-update.apk");
            try {
                if (!dir.isDirectory() && !dir.mkdirs()) throw new Exception("Cannot write the update to the cache.");
                MessageDigest md = MessageDigest.getInstance("SHA-256");
                HttpURLConnection c = (HttpURLConnection) new URL(url).openConnection();
                c.setConnectTimeout(20_000);
                c.setReadTimeout(60_000);
                long got = 0;
                try (InputStream in = c.getInputStream(); OutputStream out = new FileOutputStream(apk)) {
                    if (c.getResponseCode() != 200) throw new Exception("The server answered " + c.getResponseCode() + ".");
                    byte[] buf = new byte[64 * 1024];
                    for (int n; (n = in.read(buf)) > 0; ) {
                        md.update(buf, 0, n);
                        out.write(buf, 0, n);
                        got += n;
                        if (size > 0) {
                            JSObject p = new JSObject();
                            p.put("received", got);
                            p.put("size", size);
                            notifyListeners("progress", p);
                        }
                    }
                } finally {
                    c.disconnect();
                }
                if (!hex(md.digest()).equals(sha)) throw new Exception("The download does not match the published SHA-256.");
                PackageManager pm = getContext().getPackageManager();
                @SuppressWarnings("deprecation")
                PackageInfo update = Build.VERSION.SDK_INT >= 28
                    ? pm.getPackageArchiveInfo(apk.getPath(), PackageManager.GET_SIGNING_CERTIFICATES)
                    : pm.getPackageArchiveInfo(apk.getPath(), PackageManager.GET_SIGNATURES);
                if (update == null || !getContext().getPackageName().equals(update.packageName)) throw new Exception("The download is not a PlateWatch APK.");
                String mine = signerSha256(self());
                if (!mine.isEmpty() && !mine.equals(signerSha256(update))) {
                    throw new Exception("The update is signed with a different key from this app, so Android would refuse it.");
                }
                Uri uri = FileProvider.getUriForFile(getContext(), getContext().getPackageName() + ".fileprovider", apk);
                Intent i = new Intent(Intent.ACTION_VIEW);
                i.setDataAndType(uri, "application/vnd.android.package-archive");
                i.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                getContext().startActivity(i);
                call.resolve();
            } catch (Exception e) {
                //noinspection ResultOfMethodCallIgnored
                apk.delete();
                call.reject(e.getMessage());
            }
        });
    }
}
