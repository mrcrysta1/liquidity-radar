package com.liquidityradar.app;

import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;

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
 */
@CapacitorPlugin(name = "AppShell")
public class AppShellPlugin extends Plugin {

    private static final String APK_NAME = "LiquidityRadar-update.apk";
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

    /** Whether a downloaded update is waiting to be installed. */
    @PluginMethod
    public void hasDownloadedApk(PluginCall call) {
        File f = apkFile();
        JSObject r = new JSObject();
        r.put("ready", f != null && f.exists() && f.length() > 0);
        call.resolve(r);
    }

    /** Throw away a downloaded update (an older release, or after installing). */
    @PluginMethod
    public void discardApk(PluginCall call) {
        File f = apkFile();
        if (f != null && f.exists()) f.delete();
        call.resolve();
    }

    /**
     * Download the APK at `url` into the app's own files directory. Resolves
     * when the download has been queued; the "apkDownload" event reports the
     * outcome ({ ok, reason }).
     */
    @PluginMethod
    public void downloadApk(PluginCall call) {
        String url = call.getString("url");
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
        if (out.exists()) out.delete();
        DownloadManager dm = (DownloadManager) ctx.getSystemService(Context.DOWNLOAD_SERVICE);
        if (dm == null) {
            call.reject("no download manager");
            return;
        }
        DownloadManager.Request req = new DownloadManager.Request(Uri.parse(url))
                .setTitle("Liquidity Radar update")
                .setDescription("Downloading the new app version")
                .setMimeType("application/vnd.android.package-archive")
                .setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE)
                .setDestinationInExternalFilesDir(ctx, Environment.DIRECTORY_DOWNLOADS, APK_NAME);
        registerReceiver();
        downloadId = dm.enqueue(req);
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
                ev.put("ok", status == DownloadManager.STATUS_SUCCESSFUL);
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
        if (apk == null || !apk.exists() || apk.length() == 0) {
            call.reject("no downloaded apk");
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
