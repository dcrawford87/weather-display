package com.david.weather;

import android.Manifest;
import android.app.Activity;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ActivityInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.graphics.Color;
import android.os.Bundle;
import android.os.Handler;
import android.os.SystemClock;
import android.util.Log;
import android.view.MotionEvent;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebResourceRequest;
import android.webkit.WebResourceResponse;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;

import java.io.File;
import java.io.FileInputStream;
import java.io.IOException;
import java.io.InputStream;

/**
 * Shows one web page full screen and turns the screen off after a while without touch or motion. The page holds all of the app's looks and logic.
 * The page comes from the APK, or from a newer copy that Updater downloaded. A new copy must report that it
 * works (WxShell.ok) within a minute, or the previous version comes back and that copy is never tried again.
 */
public class MainActivity extends Activity {
    static final String TAG = "WeatherApp";
    /** Reserved by Android for pages served from inside an app; nothing is fetched from it. */
    private static final String PAGE = "https://appassets.androidplatform.net/app.html";
    private static final long CHECK_EVERY = 3 * 3600 * 1000L, PROVE_WITHIN = 60 * 1000L;

    private final Handler handler = new Handler();
    private SharedPreferences prefs;
    private WebView web;
    private int bundled, showing;
    private long lastCheck;
    private boolean unproven, checking;
    private File newApk;

    private final Runnable giveUp = new Runnable() {
        @Override public void run() { reject(); }
    };
    private final Runnable screenOff = new Runnable() {
        @Override public void run() { letScreenOff(true); }
    };
    private final Runnable check = new Runnable() {
        @Override public void run() { checkForUpdate(); }
    };

    @Override
    protected void onCreate(Bundle state) {
        super.onCreate(state);
        prefs = getSharedPreferences("updates", MODE_PRIVATE);
        bundled = getResources().getInteger(R.integer.page_version);

        turn(prefs.getString("turn", "auto"));

        web = new WebView(this);
        web.setBackgroundColor(Color.rgb(11, 23, 43));
        web.setOverScrollMode(View.OVER_SCROLL_NEVER);
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setDomStorageEnabled(true);
        s.setAllowFileAccess(false);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        s.setTextZoom(100);
        web.addJavascriptInterface(new Shell(), "WxShell");
        web.setWebViewClient(new WebViewClient() {
            @Override
            public WebResourceResponse shouldInterceptRequest(WebView v, WebResourceRequest r) {
                if (!"appassets.androidplatform.net".equals(r.getUrl().getHost())) return null;
                try {
                    return new WebResourceResponse("text/html", "utf-8", open());
                } catch (IOException e) {
                    Log.w(TAG, "page unreadable", e);
                    return null;
                }
            }
        });
        setContentView(web);
        show(choose());
    }

    // ---------- which version of the page to show ----------

    static File page(Activity a, int version) {
        return new File(a.getFilesDir(), "page-" + version + ".html");
    }

    private int choose() {
        int latest = prefs.getInt("latest", 0), good = prefs.getInt("good", 0), bad = prefs.getInt("bad", 0);
        if (latest > bundled && latest != bad && page(this, latest).exists()) return latest;
        if (good > bundled && good != bad && page(this, good).exists()) return good;
        return bundled;
    }

    private synchronized InputStream open() throws IOException {
        return showing == bundled ? getAssets().open("app.html") : new FileInputStream(page(this, showing));
    }

    private void show(int version) {
        unproven = version != bundled && version != prefs.getInt("good", 0);
        if (unproven) {
            // Counted on disk, so a version that crashes the whole app is also caught.
            int tries = prefs.getInt("tries", 0) + 1;
            if (tries > 2) {
                prefs.edit().putInt("bad", version).putInt("tries", 0).commit();
                show(choose());
                return;
            }
            prefs.edit().putInt("tries", tries).commit();
        }
        synchronized (this) { showing = version; }
        Log.i(TAG, "showing page " + version + (unproven ? " (on trial)" : ""));
        handler.removeCallbacks(giveUp);
        if (unproven) handler.postDelayed(giveUp, PROVE_WITHIN);
        web.loadUrl(PAGE);
    }

    private void prove() {
        if (newApk != null) web.evaluateJavascript("window.wxAppUpdate && wxAppUpdate()", null);
        if (!unproven) return;
        unproven = false;
        handler.removeCallbacks(giveUp);
        prefs.edit().putInt("good", showing).putInt("tries", 0).apply();
        Log.i(TAG, "page " + showing + " works");
        File[] files = getFilesDir().listFiles();
        if (files != null) for (File f : files) {
            if (f.getName().startsWith("page-") && !f.equals(page(this, showing))) f.delete();
        }
    }

    private void reject() {
        if (!unproven) return;
        Log.w(TAG, "page " + showing + " did not start, going back");
        prefs.edit().putInt("bad", showing).putInt("tries", 0).commit();
        show(choose());
    }

    /** Called from the page, on another thread. */
    private class Shell {
        @JavascriptInterface
        public void ok() {
            handler.post(new Runnable() { @Override public void run() { prove(); } });
        }

        @JavascriptInterface
        public void power(final int motion, final int offAfter) {
            handler.post(new Runnable() { @Override public void run() { setPower(motion, offAfter); } });
        }

        /** What decides whether the screen turns off, for the settings panel. */
        @JavascriptInterface
        public String status() {
            long seen = WakeService.lastMotion;
            return "{\"screenOff\":" + ScreenOff.allowed(MainActivity.this)
                    + ",\"watching\":" + WakeService.watching
                    + ",\"motionAgo\":" + (seen == 0 ? -1 : (SystemClock.elapsedRealtime() - seen) / 1000) + "}";
        }

        @JavascriptInterface
        public void orientation(final String way) {
            handler.post(new Runnable() {
                @Override public void run() {
                    prefs.edit().putString("turn", way).apply();
                    turn(way);
                }
            });
        }

        @JavascriptInterface
        public void allowScreenOff() {
            handler.post(new Runnable() { @Override public void run() { ScreenOff.ask(MainActivity.this); } });
        }

        @JavascriptInterface
        public void install() {
            handler.post(new Runnable() { @Override public void run() { installApk(); } });
        }
    }

    // ---------- screen on and off ----------

    /** Someone is there: keep the screen on, and start counting again. */
    private void active() {
        handler.removeCallbacks(screenOff);
        letScreenOff(false);
        int minutes = prefs.getInt("offAfter", 5);
        if (minutes > 0) handler.postDelayed(screenOff, minutes * 60000L);
    }

    private void letScreenOff(boolean off) {
        WindowManager.LayoutParams a = getWindow().getAttributes();
        if (off == ((a.flags & WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON) == 0)) return;
        a.flags ^= WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON;
        try {
            // Not in the public API, but open to apps on Android 8.1. Without it the system's own sleep time applies.
            WindowManager.LayoutParams.class.getField("userActivityTimeout").setLong(a, off ? 1000 : -1);
        } catch (Exception e) {
            Log.w(TAG, "using the system sleep time", e);
        }
        getWindow().setAttributes(a);
        if (!off) return;
        boolean allowed = ScreenOff.allowed(this);
        Log.i(TAG, "no one here, turning the screen off" + (allowed ? "" : " if nothing else holds it on"));
        if (allowed) ScreenOff.now(this);
    }

    @Override
    public boolean dispatchTouchEvent(MotionEvent e) {
        if (e.getActionMasked() == MotionEvent.ACTION_DOWN) active();
        return super.dispatchTouchEvent(e);
    }

    /** The sensor picks which way up, because plain "landscape" is upside down on the ThinkSmart View's panel. */
    private void turn(String way) {
        setRequestedOrientation("landscape".equals(way) ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE
                : "portrait".equals(way) ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
                : ActivityInfo.SCREEN_ORIENTATION_FULL_SENSOR);
    }

    private void setPower(int motion, int offAfter) {
        boolean first = !prefs.contains(WakeService.MOTION);
        if (first || motion != prefs.getInt(WakeService.MOTION, 0) || offAfter != prefs.getInt("offAfter", 5)) {
            prefs.edit().putInt(WakeService.MOTION, motion).putInt("offAfter", offAfter).commit();
            active();
        }
        if (motion > 0 && checkSelfPermission(Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            requestPermissions(new String[]{Manifest.permission.CAMERA}, 1);
        }
        WakeService.start(this);
    }

    @Override
    public void onRequestPermissionsResult(int code, String[] what, int[] results) {
        if (results.length == 0) return;
        if (results[0] == PackageManager.PERMISSION_GRANTED) WakeService.start(this);
        else web.evaluateJavascript("window.wxNoCamera && wxNoCamera()", null);
    }

    // ---------- updates ----------

    private void checkForUpdate() {
        handler.removeCallbacks(check);
        handler.postDelayed(check, CHECK_EVERY);
        final String url = getString(R.string.update_url);
        if (checking || url.isEmpty()) return;
        checking = true;
        lastCheck = SystemClock.elapsedRealtime();
        final int have = Math.max(bundled, prefs.getInt("latest", 0));
        new Thread() {
            @Override public void run() {
                final Updater u = new Updater(MainActivity.this, url);
                try {
                    u.run(have);
                } catch (Exception e) {
                    Log.w(TAG, "update check failed: " + e);
                }
                handler.post(new Runnable() { @Override public void run() { downloaded(u); } });
            }
        }.start();
    }

    private void downloaded(Updater u) {
        checking = false;
        if (isDestroyed()) return;
        if (u.newApk != null) {
            newApk = u.newApk;
            web.evaluateJavascript("window.wxAppUpdate && wxAppUpdate()", null);
        }
        if (u.newPage > 0) {
            prefs.edit().putInt("latest", u.newPage).putInt("tries", 0).commit();
            switchWhenIdle();
        }
    }

    private void switchWhenIdle() {
        web.evaluateJavascript("!!(window.wxBusy && wxBusy())", new ValueCallback<String>() {
            @Override public void onReceiveValue(String busy) {
                if (isDestroyed()) return;
                if ("true".equals(busy)) {
                    handler.postDelayed(new Runnable() { @Override public void run() { switchWhenIdle(); } }, 60000);
                } else if (choose() != showing) {
                    show(choose());
                }
            }
        });
    }

    /** Hands the downloaded APK to Android, which asks the person to confirm. */
    private void installApk() {
        if (newApk == null) return;
        try {
            Updater.install(this, newApk);
        } catch (Exception e) {
            Log.w(TAG, "install failed", e);
        }
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        if (intent.getIntExtra(PackageInstaller.EXTRA_STATUS, -99) == PackageInstaller.STATUS_PENDING_USER_ACTION) {
            startActivity((Intent) intent.getParcelableExtra(Intent.EXTRA_INTENT));
        }
    }

    // ---------- screen ----------

    @Override
    public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) {
            getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY | View.SYSTEM_UI_FLAG_FULLSCREEN
                    | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                    | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        web.onResume();
        if (unproven) handler.postDelayed(giveUp, PROVE_WITHIN);
        handler.removeCallbacks(check);
        long due = lastCheck == 0 ? 0 : lastCheck + CHECK_EVERY - SystemClock.elapsedRealtime();
        handler.postDelayed(check, Math.max(10000, due));
        WakeService.onMotion = new Runnable() { @Override public void run() { active(); } };
        active();
    }

    @Override
    protected void onPause() {
        handler.removeCallbacks(giveUp);
        handler.removeCallbacks(check);
        handler.removeCallbacks(screenOff);
        WakeService.onMotion = null;
        web.onPause();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacksAndMessages(null);
        web.destroy();
        super.onDestroy();
    }

    /** Back closes the location panel if it is open, otherwise leaves the app. */
    @Override
    public void onBackPressed() {
        web.evaluateJavascript("window.wxBack ? wxBack() : false", new ValueCallback<String>() {
            @Override
            public void onReceiveValue(String closed) {
                if (!"true".equals(closed)) moveTaskToBack(true);
            }
        });
    }
}
