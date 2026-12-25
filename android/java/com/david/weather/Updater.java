package com.david.weather;

import android.app.Activity;
import android.app.PendingIntent;
import android.content.Intent;
import android.content.pm.PackageInstaller;

import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.security.MessageDigest;

/** Reads latest.json from the update address and downloads whatever is newer. Runs off the main thread. */
class Updater {
    private final Activity activity;
    private final String url;
    int newPage;
    File newApk;

    Updater(Activity activity, String url) {
        this.activity = activity;
        this.url = url;
    }

    void run(int havePage) throws Exception {
        int haveApk = activity.getPackageManager().getPackageInfo(activity.getPackageName(), 0).versionCode;
        ByteArrayOutputStream json = new ByteArrayOutputStream();
        fetch(url, json, 100000);
        JSONObject latest = new JSONObject(json.toString("UTF-8"));

        JSONObject page = latest.getJSONObject("page");
        int version = page.getInt("version");
        if (version > havePage && page.optInt("needsApp", 0) <= haveApk) {
            download(page, MainActivity.page(activity, version), 10000000);
            newPage = version;
        }

        JSONObject app = latest.getJSONObject("app");
        File apk = new File(activity.getCacheDir(), "app-" + app.getInt("version") + ".apk");
        if (app.getInt("version") > haveApk) {
            if (!apk.exists()) download(app, apk, 50000000);
            newApk = apk;
        }
    }

    /** Saves the file only once it is complete and matches its published checksum. */
    private void download(JSONObject entry, File to, int limit) throws Exception {
        File part = new File(to.getPath() + ".part");
        MessageDigest sha = MessageDigest.getInstance("SHA-256");
        try (OutputStream out = new java.security.DigestOutputStream(new FileOutputStream(part), sha)) {
            fetch(new URL(new URL(url), entry.getString("file")).toString(), out, limit);
        }
        StringBuilder hex = new StringBuilder();
        for (byte b : sha.digest()) hex.append(String.format("%02x", b));
        if (!hex.toString().equals(entry.getString("sha256"))) {
            part.delete();
            throw new IOException("checksum mismatch for " + to.getName());
        }
        if (!part.renameTo(to)) throw new IOException("cannot save " + to.getName());
    }

    private static void fetch(String from, OutputStream to, int limit) throws IOException {
        HttpURLConnection c = (HttpURLConnection) new URL(from).openConnection();
        c.setConnectTimeout(20000);
        c.setReadTimeout(20000);
        c.setUseCaches(false);
        try {
            if (c.getResponseCode() != 200) throw new IOException("HTTP " + c.getResponseCode() + " for " + from);
            copy(c.getInputStream(), to, limit);
        } finally {
            c.disconnect();
        }
    }

    private static void copy(InputStream in, OutputStream out, int limit) throws IOException {
        byte[] buf = new byte[16384];
        int n, total = 0;
        while ((n = in.read(buf)) > 0) {
            if ((total += n) > limit) throw new IOException("too large");
            out.write(buf, 0, n);
        }
    }

    static void install(Activity a, File apk) throws IOException {
        PackageInstaller installer = a.getPackageManager().getPackageInstaller();
        int id = installer.createSession(new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL));
        try (PackageInstaller.Session session = installer.openSession(id)) {
            try (InputStream in = new FileInputStream(apk); OutputStream out = session.openWrite("app", 0, apk.length())) {
                copy(in, out, Integer.MAX_VALUE);
                session.fsync(out);
            }
            Intent back = new Intent(a, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP);
            session.commit(PendingIntent.getActivity(a, id, back, PendingIntent.FLAG_UPDATE_CURRENT).getIntentSender());
        }
    }
}
