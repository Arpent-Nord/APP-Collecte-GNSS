package com.arpentnord.collecte;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.Activity;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.WindowManager;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.File;
import java.io.FileOutputStream;
import java.io.OutputStream;
import java.util.ArrayList;
import java.util.List;
import java.nio.charset.StandardCharsets;

/** Écran unique : l'interface web (assets/www) dans une WebView, reliée au module natif. */
public class MainActivity extends Activity {

    private static final int REQ_BT = 1;
    private static final int REQ_SAVE = 2;
    private static final int REQ_NOTIF = 3;
    private static final int REQ_OPEN = 4;
    private static final int REQ_LOC = 5;
    private static final int REQ_SHARE = 6;
    private static final String ONEDRIVE = "com.microsoft.skydrive";
    private String pendingShareJob;
    private int pendingShareCount;

    private WebView web;
    private GnssBridge bridge;
    private String pendingContent;
    private boolean pendingBom = true;
    private ValueCallback<Uri[]> fileCallback;
    private LocationManager locMgr;
    private LocationListener locListener;
    private boolean locWanted;

    @SuppressLint({"SetJavaScriptEnabled", "AddJavascriptInterface"})
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);

        web = new WebView(this);
        WebSettings ws = web.getSettings();
        ws.setJavaScriptEnabled(true);
        ws.setDomStorageEnabled(true);          // localStorage : réglages et points sur l'appareil
        ws.setAllowFileAccess(true);
        ws.setMediaPlaybackRequiresUserGesture(true);
        web.setWebViewClient(new WebViewClient());
        web.setWebChromeClient(new WebChromeClient() {   // boîtes de confirmation JS
            /** <input type="file"> : ouvre le sélecteur Android (reference.json depuis OneDrive, SharePoint, Téléchargements…). */
            @Override
            public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
                if (fileCallback != null) fileCallback.onReceiveValue(null);
                fileCallback = callback;
                Intent i = new Intent(Intent.ACTION_OPEN_DOCUMENT);
                i.addCategory(Intent.CATEGORY_OPENABLE);
                i.setType("*/*");
                if (params != null && params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE) i.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, true);
                // rouvrir le dernier dossier utilisé (clé USB, Téléchargements…)
                String last = getSharedPreferences("collecte", MODE_PRIVATE).getString("lastOpenUri", null);
                if (last != null) i.putExtra(android.provider.DocumentsContract.EXTRA_INITIAL_URI, Uri.parse(last));
                try {
                    startActivityForResult(i, REQ_OPEN);
                } catch (Exception e) {
                    fileCallback = null;
                    return false;
                }
                return true;
            }
        });

        bridge = new GnssBridge(this, web);
        web.addJavascriptInterface(bridge, "GnssNative");
        setContentView(web);
        web.loadUrl("file:///android_asset/www/index.html");

        if (!hasBluetoothPermission()) requestBluetoothPermission();
        else requestNotificationPermission();
    }

    // ------------------------------------------------------------------ Autorisations

    public boolean hasBluetoothPermission() {
        if (Build.VERSION.SDK_INT < 31) return true;
        return checkSelfPermission(Manifest.permission.BLUETOOTH_CONNECT) == PackageManager.PERMISSION_GRANTED;
    }

    public void requestBluetoothPermission() {
        if (Build.VERSION.SDK_INT >= 33) {
            // La notification du service de collecte est requise pour travailler écran éteint.
            requestPermissions(new String[]{Manifest.permission.BLUETOOTH_CONNECT, Manifest.permission.POST_NOTIFICATIONS}, REQ_BT);
        } else if (Build.VERSION.SDK_INT >= 31) {
            requestPermissions(new String[]{Manifest.permission.BLUETOOTH_CONNECT}, REQ_BT);
        }
    }

    private void requestNotificationPermission() {
        if (Build.VERSION.SDK_INT >= 33
                && checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, REQ_NOTIF);
        }
    }

    // ------------------------------------------------------------------ Position approchée de la tablette (carte)

    public boolean hasLocationPermission() {
        return checkSelfPermission(Manifest.permission.ACCESS_FINE_LOCATION) == PackageManager.PERMISSION_GRANTED
                || checkSelfPermission(Manifest.permission.ACCESS_COARSE_LOCATION) == PackageManager.PERMISSION_GRANTED;
    }

    /** Démarre la position de la tablette (GNSS interne, sinon réseau) ; demande l'autorisation au premier usage. */
    @SuppressLint("MissingPermission")
    public void startDeviceLocation() {
        locWanted = true;
        if (!hasLocationPermission()) {
            requestPermissions(new String[]{Manifest.permission.ACCESS_FINE_LOCATION, Manifest.permission.ACCESS_COARSE_LOCATION}, REQ_LOC);
            return;
        }
        if (locListener != null) return;
        locMgr = (LocationManager) getSystemService(LOCATION_SERVICE);
        if (locMgr == null) { bridge.onDeviceLocationError("Localisation indisponible sur cet appareil"); return; }
        locListener = new LocationListener() {
            @Override public void onLocationChanged(Location l) { bridge.onDeviceLocation(l); }
            @Override public void onStatusChanged(String p, int s, Bundle b) { }
            @Override public void onProviderEnabled(String p) { }
            @Override public void onProviderDisabled(String p) { }
        };
        boolean any = false;
        for (String prov : new String[]{LocationManager.GPS_PROVIDER, LocationManager.NETWORK_PROVIDER}) {
            try {
                if (!locMgr.isProviderEnabled(prov)) continue;
                locMgr.requestLocationUpdates(prov, 1000L, 0f, locListener);
                Location last = locMgr.getLastKnownLocation(prov);
                if (last != null && System.currentTimeMillis() - last.getTime() < 120000L) bridge.onDeviceLocation(last);
                any = true;
            } catch (Exception ignored) {
            }
        }
        if (!any) bridge.onDeviceLocationError("Localisation de la tablette désactivée (Paramètres › Localisation)");
    }

    public void stopDeviceLocation() {
        locWanted = false;
        if (locMgr != null && locListener != null) {
            try { locMgr.removeUpdates(locListener); } catch (Exception ignored) { }
        }
        locListener = null;
    }

    // ------------------------------------------------------------------ Écran et batterie

    public void setKeepScreenOn(boolean on) {
        if (on) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    /** Vrai si l'optimisation de la batterie s'applique encore à l'application. */
    public boolean batteryRestricted() {
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        return pm != null && !pm.isIgnoringBatteryOptimizations(getPackageName());
    }

    @SuppressLint("BatteryLife") // application installée hors Play Store, outil de terrain
    public void requestBatteryExemption() {
        try {
            startActivity(new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS,
                    Uri.parse("package:" + getPackageName())));
        } catch (Exception e) {
            try {
                startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
            } catch (Exception ignored) {
            }
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == REQ_BT && grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
            // Recharger la liste des appareils appariés dans l'interface.
            web.evaluateJavascript("document.getElementById('btnRefresh') && document.getElementById('btnRefresh').click()", null);
        }
        if (requestCode == REQ_LOC) {
            if (hasLocationPermission()) { if (locWanted) startDeviceLocation(); }
            else bridge.onDeviceLocationError("Autorisation de localisation refusée");
        }
    }

    // ------------------------------------------------------------------ Enregistrement de fichiers

    /** Ouvre le sélecteur Android : l'utilisateur choisit le dossier (Téléchargements, OneDrive, SharePoint…). */
    public void saveFile(String name, String mime, String content) {
        pendingContent = content;
        // BOM UTF-8 seulement pour les CSV (Excel) ; les fichiers de levé .txt (Civil 3D) n'en ont pas.
        // « ;nobom » (ex. export Flow 360) : CSV sans BOM ; le suffixe est retiré du type MIME.
        boolean noBom = mime != null && mime.endsWith(";nobom");
        if (noBom) mime = mime.substring(0, mime.length() - ";nobom".length());
        pendingBom = !noBom && (mime == null || !mime.startsWith("text/plain"));
        Intent i = new Intent(Intent.ACTION_CREATE_DOCUMENT);
        i.addCategory(Intent.CATEGORY_OPENABLE);
        i.setType(mime == null || mime.isEmpty() ? "text/plain" : mime);
        i.putExtra(Intent.EXTRA_TITLE, name);
        try {
            startActivityForResult(i, REQ_SAVE);
        } catch (Exception e) {
            bridge.onFileSaved(false, "Aucun gestionnaire de fichiers disponible");
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_OPEN) {
            ValueCallback<Uri[]> cb = fileCallback;
            fileCallback = null;
            Uri[] res = null;
            if (resultCode == RESULT_OK && data != null) {
                if (data.getClipData() != null) {
                    int n = data.getClipData().getItemCount();
                    res = new Uri[n];
                    for (int k = 0; k < n; k++) res[k] = data.getClipData().getItemAt(k).getUri();
                } else if (data.getData() != null) res = new Uri[]{ data.getData() };
                if (res != null && res.length > 0)
                    getSharedPreferences("collecte", MODE_PRIVATE).edit().putString("lastOpenUri", res[0].toString()).apply();
            }
            if (cb != null) cb.onReceiveValue(res);
            return;
        }
        if (requestCode == REQ_SHARE) {
            // OneDrive ne renvoie pas toujours de résultat : on signale le retour, l'interface demande de vérifier l'arrivée.
            bridge.onShareDone(pendingShareJob == null ? "" : pendingShareJob, true, String.valueOf(pendingShareCount));
            pendingShareJob = null;
            return;
        }
        if (requestCode != REQ_SAVE) return;
        String content = pendingContent;
        pendingContent = null;
        if (resultCode != RESULT_OK || data == null || data.getData() == null || content == null) {
            bridge.onFileSaved(false, "");
            return;
        }
        Uri uri = data.getData();
        try (OutputStream os = getContentResolver().openOutputStream(uri)) {
            if (os == null) throw new IllegalStateException("flux indisponible");
            if (pendingBom) os.write(new byte[]{(byte) 0xEF, (byte) 0xBB, (byte) 0xBF}); // BOM UTF-8 pour Excel
            os.write(content.getBytes(StandardCharsets.UTF_8));
            bridge.onFileSaved(true, "");
        } catch (Exception e) {
            bridge.onFileSaved(false, e.getMessage());
        }
    }

    // ------------------------------------------------------------------ Déposer au bureau (partage vers OneDrive)

    /**
     * Prépare les fichiers d'un levé dans le cache (cache/depot/<levé>/) et les envoie ensemble par le partage Android,
     * directement à OneDrive s'il est installé ; sinon, sélecteur de partage sans le Disque Google (hors de l'entreprise).
     */
    public void shareFiles(String job, String[] names, String[] contents) {
        try {
            File dir = new File(DepotProvider.root(this), job.replaceAll("[^A-Za-z0-9#_-]", "_"));
            File[] old = dir.listFiles();
            if (old != null) for (File f : old) //noinspection ResultOfMethodCallIgnored
                f.delete();
            if (!dir.isDirectory() && !dir.mkdirs()) throw new IllegalStateException("dossier temporaire impossible");
            ArrayList<Uri> uris = new ArrayList<>();
            for (int k = 0; k < names.length; k++) {
                File f = new File(dir, names[k].replaceAll("[^A-Za-z0-9#._-]", "_"));
                try (FileOutputStream os = new FileOutputStream(f)) { os.write(contents[k].getBytes(StandardCharsets.UTF_8)); }
                uris.add(DepotProvider.uriFor(dir.getName(), f.getName()));
            }
            Intent send = new Intent(Intent.ACTION_SEND_MULTIPLE);
            send.setType("text/plain");
            send.putParcelableArrayListExtra(Intent.EXTRA_STREAM, uris);
            android.content.ClipData clip = android.content.ClipData.newUri(getContentResolver(), names[0], uris.get(0));
            for (int k = 1; k < uris.size(); k++) clip.addItem(new android.content.ClipData.Item(uris.get(k)));
            send.setClipData(clip);
            send.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);
            send.putExtra(Intent.EXTRA_SUBJECT, job);
            pendingShareJob = job;
            pendingShareCount = names.length;
            boolean oneDrive = isInstalled(ONEDRIVE);
            Intent go;
            if (oneDrive) {
                go = new Intent(send).setPackage(ONEDRIVE);
            } else {
                go = Intent.createChooser(send, "Déposer le levé " + job);
                List<android.content.ComponentName> excl = new ArrayList<>();
                for (android.content.pm.ResolveInfo r : getPackageManager().queryIntentActivities(send, 0))
                    if (r.activityInfo != null && r.activityInfo.packageName.startsWith("com.google.android.apps.docs"))
                        excl.add(new android.content.ComponentName(r.activityInfo.packageName, r.activityInfo.name));
                if (!excl.isEmpty()) go.putExtra(Intent.EXTRA_EXCLUDE_COMPONENTS, excl.toArray(new android.content.ComponentName[0]));
            }
            startActivityForResult(go, REQ_SHARE);
            bridge.onShareStarted(job, names.length, oneDrive);
        } catch (Exception e) {
            bridge.onShareDone(job, false, e.getMessage() == null ? "" : e.getMessage());
        }
    }

    private boolean isInstalled(String pkg) {
        try { getPackageManager().getPackageInfo(pkg, 0); return true; } catch (Exception e) { return false; }
    }

    // ------------------------------------------------------------------ Cycle de vie

    @Override
    public void onBackPressed() {
        // Ne pas fermer l'application par erreur : on la met en arrière-plan.
        moveTaskToBack(true);
    }

    @Override
    protected void onDestroy() {
        // Le service de collecte continue sans l'interface ; « Déconnecter » ou la notification l'arrêtent.
        stopDeviceLocation();
        if (bridge != null) bridge.detach();
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
