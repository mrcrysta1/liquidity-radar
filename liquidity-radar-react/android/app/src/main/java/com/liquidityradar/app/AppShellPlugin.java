package com.liquidityradar.app;

import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import androidx.core.content.pm.PackageInfoCompat;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileInputStream;
import java.io.InputStream;
import java.security.MessageDigest;
import java.util.Arrays;
import java.util.HashSet;
import java.util.Set;

/**
 * The few native things the web app cannot do itself (driven from
 * src/native.ts):
 *
 * - Self-update of the app binary. When a release carries a new native shell,
 *   the APK is downloaded by Android's DownloadManager (progress in the
 *   status bar, survives the app going to the background) and then handed to
 *   the package installer, so the user taps Install once instead of finding
 *   the file in a browser's downloads. Android never installs without that
 *   tap, and the first time it asks the user to allow this app to install
 *   updates (openInstallSettings takes them to that switch).
 * - Opening this app's notification settings, for when the permission was
 *   refused and Android will not show the prompt again.
 *
 * A downloaded APK is only ever offered or installed after checkApk() says it
 * is whole and right: its SHA-256 matches the release asset (when the release
 * gives one), Android can parse it, it is this app, signed by the same key,
 * and newer than what is installed. Anything else is deleted. An interrupted
 * or half-written download used to be offered as "downloaded", and Android's
 * installer then said "App not installed as package appears to be invalid".
 */
@CapacitorPlugin(name = "AppShell")
public class AppShellPlugin extends Plugin {

    private static final String APK_NAME = "LiquidityRadar-update.apk";
    private static final String PREFS = "lr-appshell";
    private static final String PREF_SHA = "apkSha256";
    private static final String PREF_ID = "apkDownloadId";
    private long downloadId = -1;
    private BroadcastReceiver receiver;

    private File apkFile() {
        File dir = getContext().getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
        return dir == null ? null : new File(dir, APK_NAME);
    }

    private boolean canRequestInstalls() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return getContext().getPackageManager().canRequestPackageInstalls();
        }
        return true;
    }

    private SharedPreferences prefs() {
        return getContext().getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    private static String sha256Of(File f) throws Exception {
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        try (InputStream in = new FileInputStream(f)) {
            byte[] buf = new byte[64 * 1024];
            int n;
            while ((n = in.read(buf)) > 0) md.update(buf, 0, n);
        }
        StringBuilder sb = new StringBuilder();
        for (byte b : md.digest()) sb.append(String.format("%02x", b));
        return sb.toString();
    }

    @SuppressWarnings("deprecation")
    private static Set<String> signerDigests(PackageInfo pi) throws Exception {
        Signature[] sigs = null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            if (pi.signingInfo != null) sigs = pi.signingInfo.getApkContentsSigners();
        } else {
            sigs = pi.signatures;
        }
        Set<String> out = new HashSet<>();
        if (sigs == null) return out;
        MessageDigest md = MessageDigest.getInstance("SHA-256");
        for (Signature sig : sigs) out.add(Arrays.toString(md.digest(sig.toByteArray())));
        return out;
    }

    /**
     * Why the downloaded APK must not be installed, or null when it is fine.
     * Reasons: "missing", "checksum", "unreadable", "other-app", "signature",
     * "not-newer".
     */
    @SuppressWarnings("deprecation")
    private String checkApk(File apk) {
        if (apk == null || !apk.exists() || apk.length() == 0) return "missing";
        try {
            String want = prefs().getString(PREF_SHA, null);
            if (want != null && !want.isEmpty() && !want.equalsIgnoreCase(sha256Of(apk))) return "checksum";
            PackageManager pm = getContext().getPackageManager();
            int flags = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                    ? PackageManager.GET_SIGNING_CERTIFICATES
                    : PackageManager.GET_SIGNATURES;
            PackageInfo archive = pm.getPackageArchiveInfo(apk.getAbsolutePath(), flags);
            if (archive == null) return "unreadable";
            String me = getContext().getPackageName();
            if (!me.equals(archive.packageName)) return "other-app";
            PackageInfo installed = pm.getPackageInfo(me, flags);
            Set<String> a = signerDigests(archive);
            Set<String> b = signerDigests(installed);
            // Older Androids may not read a v2-only archive's signers: skip then.
            if (!a.isEmpty() && !b.isEmpty() && !a.equals(b)) return "signature";
            if (PackageInfoCompat.getLongVersionCode(archive) <= PackageInfoCompat.getLongVersionCode(installed)) {
                return "not-newer";
            }
            return null;
        } catch (Exception e) {
            return "unreadable";
        }
    }

    private void deleteApk() {
        File f = apkFile();
        if (f != null && f.exists()) f.delete();
    }

    /** A download this plugin queued is still running (survives an app restart). */
    private boolean isDownloading() {
        long id = downloadId >= 0 ? downloadId : prefs().getLong(PREF_ID, -1);
        if (id < 0) return false;
        DownloadManager dm = (DownloadManager) getContext().getSystemService(Context.DOWNLOAD_SERVICE);
        if (dm == null) return false;
        Cursor cur = dm.query(new DownloadManager.Query().setFilterById(id));
        if (cur == null) return false;
        try {
            if (!cur.moveToFirst()) return false;
            int st = cur.getInt(cur.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
            return st == DownloadManager.STATUS_PENDING
                    || st == DownloadManager.STATUS_RUNNING
                    || st == DownloadManager.STATUS_PAUSED;
        } finally {
            cur.close();
        }
    }

    /** Whether Android lets this app start an install (the "Install unknown apps" switch). */
    @PluginMethod
    public void canInstall(PluginCall call) {
        JSObject r = new JSObject();
        r.put("allowed", canRequestInstalls());
        call.resolve(r);
    }

    /** The system screen with this app's "Allow from this source" switch. */
    @PluginMethod
    public void openInstallSettings(PluginCall call) {
        Intent i;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            i = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getContext().getPackageName()));
        } else {
            i = new Intent(Settings.ACTION_SECURITY_SETTINGS);
        }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    /** The system screen for this app's notifications (channels, sound, lock screen). */
    @PluginMethod
    public void openNotificationSettings(PluginCall call) {
        Intent i;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            i = new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS);
            i.putExtra(Settings.EXTRA_APP_PACKAGE, getContext().getPackageName());
        } else {
            i = new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.parse("package:" + getContext().getPackageName()));
        }
        i.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(i);
        call.resolve();
    }

    /**
     * Whether a downloaded update is waiting to be installed: only a whole,
     * newer APK of this app counts. A broken or stale one is deleted and
     * { ready: false, reason } comes back.
     */
    @PluginMethod
    public void hasDownloadedApk(PluginCall call) {
        JSObject r = new JSObject();
        if (isDownloading()) {
            r.put("ready", false);
            r.put("reason", "downloading");
            call.resolve(r);
            return;
        }
        String bad = checkApk(apkFile());
        if (bad != null && !"missing".equals(bad)) deleteApk();
        r.put("ready", bad == null);
        if (bad != null) r.put("reason", bad);
        call.resolve(r);
    }

    /** Throw away a downloaded update (an older release, or after installing). */
    @PluginMethod
    public void discardApk(PluginCall call) {
        deleteApk();
        prefs().edit().remove(PREF_SHA).apply();
        call.resolve();
    }

    /**
     * Download the APK at `url` into the app's own files directory. Resolves
     * when the download has been queued; the "apkDownload" event reports the
     * outcome ({ ok, reason, invalid? }): ok only once checkApk() passes.
     * `sha256` (hex, optional) is the release asset's digest.
     */
    @PluginMethod
    public void downloadApk(PluginCall call) {
        String url = call.getString("url");
        String sha = call.getString("sha256");
        if (url == null || url.isEmpty()) {
            call.reject("url required");
            return;
        }
        Context ctx = getContext();
        File out = apkFile();
        if (out == null) {
            call.reject("no storage");
            return;
        }
        DownloadManager dm = (DownloadManager) ctx.getSystemService(Context.DOWNLOAD_SERVICE);
        if (dm == null) {
            call.reject("no download manager");
            return;
        }
        // A previous download still writing to the same file would leave a
        // mix of two files: stop it first.
        long prev = downloadId >= 0 ? downloadId : prefs().getLong(PREF_ID, -1);
        if (prev >= 0) {
            try {
                dm.remove(prev);
            } catch (Exception ignored) {
                /* already gone */
            }
        }
        if (out.exists()) out.delete();
        SharedPreferences.Editor ed = prefs().edit();
        if (sha != null && sha.matches("[0-9a-fA-F]{64}")) ed.putString(PREF_SHA, sha.toLowerCase());
        else ed.remove(PREF_SHA);
        DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url))
                .setTitle("Liquidity Radar update")
                .setDescription("Downloading the new app version")
                .setMimeType("application/vnd.android.package-archive")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
                .setDestinationInExternalFilesDir(ctx, Environment.DIRECTORY_DOWNLOADS, APK_NAME);
        registerReceiver();
        downloadId = dm.enqueue(req);
        ed.putLong(PREF_ID, downloadId).apply();
        JSObject r = new JSObject();
        r.put("id", downloadId);
        call.resolve(r);
    }

    private void registerReceiver() {
        if (receiver != null) return;
        receiver = new BroadcastReceiver() {
            @Override
            public void onReceive(Context c, Intent intent) {
                long id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1);
                if (id != downloadId) return;
                int status = DownloadManager.STATUS_FAILED;
                int reason = 0;
                DownloadManager dm = (DownloadManager) c.getSystemService(Context.DOWNLOAD_SERVICE);
                if (dm != null) {
                    DownloadManager.Query q = new DownloadManager.Query();
                    q.setFilterById(id);
                    Cursor cur = dm.query(q);
                    if (cur != null) {
                        if (cur.moveToFirst()) {
                            status = cur.getInt(cur.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS));
                            reason = cur.getInt(cur.getColumnIndexOrThrow(DownloadManager.COLUMN_REASON));
                        }
                        cur.close();
                    }
                }
                JSObject ev = new JSObject();
                boolean ok = status == DownloadManager.STATUS_SUCCESSFUL;
                if (ok) {
                    String bad = checkApk(apkFile());
                    if (bad != null) {
                        ok = false;
                        ev.put("invalid", bad);
                        deleteApk();
                    }
                } else {
                    deleteApk();
                }
                prefs().edit().remove(PREF_ID).apply();
                ev.put("ok", ok);
                ev.put("reason", reason);
                notifyListeners("apkDownload", ev, true);
            }
        };
        IntentFilter f = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            getContext().registerReceiver(receiver, f, Context.RECEIVER_EXPORTED);
        } else {
            getContext().registerReceiver(receiver, f);
        }
    }

    /**
     * Hand the downloaded APK to the package installer. Resolves
     * { started: true } once the installer is up, or { started: false,
     * needsPermission: true } when Android first wants the user to allow
     * installs from this app (see openInstallSettings).
     */
    @PluginMethod
    public void installApk(PluginCall call) {
        Context ctx = getContext();
        File apk = apkFile();
        String bad = checkApk(apk);
        if (bad != null) {
            // Never hand Android a broken file: it would answer "package
            // appears to be invalid". The web side downloads it again.
            if (!"missing".equals(bad)) deleteApk();
            call.reject("invalid apk: " + bad, bad);
            return;
        }
        JSObject r = new JSObject();
        if (!canRequestInstalls()) {
            r.put("started", false);
            r.put("needsPermission", true);
            call.resolve(r);
            return;
        }
        Uri uri = FileProvider.getUriForFile(ctx, ctx.getPackageName() + ".fileprovider", apk);
        Intent i = new Intent(Intent.ACTION_VIEW)
                .setDataAndType(uri, "application/vnd.android.package-archive")
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_GRANT_READ_URI_PERMISSION);
        ctx.startActivity(i);
        r.put("started", true);
        call.resolve(r);
    }

    @Override
    protected void handleOnDestroy() {
        if (receiver != null) {
            try {
                getContext().unregisterReceiver(receiver);
            } catch (Exception ignored) {
                /* already gone */
            }
            receiver = null;
        }
    }
}
