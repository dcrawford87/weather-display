package com.david.weather;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.graphics.SurfaceTexture;
import android.hardware.Camera;
import android.net.wifi.WifiManager;
import android.os.Handler;
import android.os.HandlerThread;
import android.os.IBinder;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Log;

/**
 * Keeps running while the screen is off. Opens the weather whenever the screen comes on (a button) and turns
 * the screen on when the front camera sees movement. Camera frames are compared in memory and never stored or sent.
 */
@SuppressWarnings("deprecation")
public class WakeService extends Service {
    /** 0 is off, 1 low, 2 normal, 3 high. */
    static final String MOTION = "motion";
    /** Movement seen while the screen is on; the activity uses it to stay on. */
    static volatile Runnable onMotion;
    /** For the settings screen: when motion was last seen (elapsedRealtime), and whether the camera is running. */
    static volatile long lastMotion;
    static volatile boolean watching;

    private static final long FRAME_EVERY = 300;
    /** After the screen changes, its own light changes the picture, and whoever turned it off is still moving. */
    private static final long QUIET_AFTER_ON = 2500, QUIET_AFTER_OFF = 10000;
    private final Handler main = new Handler();
    private HandlerThread thread;
    private Handler cam;
    private Camera camera;
    private SurfaceTexture texture;
    private PowerManager power;
    private PowerManager.WakeLock cpu;
    private WifiManager.WifiLock wifi;
    private final MotionDetector detector = new MotionDetector();
    private volatile int level;
    private long quietUntil;
    private boolean wasOn = true;
    private volatile boolean stopped;

    private final BroadcastReceiver screen = new BroadcastReceiver() {
        @Override public void onReceive(Context c, Intent i) {
            if (Intent.ACTION_SCREEN_ON.equals(i.getAction())) openWeather();
        }
    };
    private final Runnable open = new Runnable() {
        @Override public void run() { openCamera(); }
    };

    static void start(Context c) {
        c.startForegroundService(new Intent(c, WakeService.class));
    }

    @Override
    public void onCreate() {
        super.onCreate();
        getSystemService(NotificationManager.class).createNotificationChannel(
                new NotificationChannel("wake", "Wake on motion", NotificationManager.IMPORTANCE_MIN));
        startForeground(1, new Notification.Builder(this, "wake").setSmallIcon(R.drawable.notify)
                .setContentTitle("Weather opens when the screen wakes")
                .setContentIntent(PendingIntent.getActivity(this, 0, new Intent(this, MainActivity.class), 0)).build());
        power = getSystemService(PowerManager.class);
        cpu = power.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "weather:motion");
        wifi = ((WifiManager) getApplicationContext().getSystemService(WIFI_SERVICE)).createWifiLock(WifiManager.WIFI_MODE_FULL, "weather");
        IntentFilter f = new IntentFilter(Intent.ACTION_SCREEN_ON);
        registerReceiver(screen, f);
        thread = new HandlerThread("motion");
        thread.start();
        cam = new Handler(thread.getLooper());
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int id) {
        level = getSharedPreferences("updates", MODE_PRIVATE).getInt(MOTION, 0);
        boolean watch = level > 0 && checkSelfPermission(Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED;
        if (watch) {
            if (!cpu.isHeld()) cpu.acquire();
            if (!wifi.isHeld()) wifi.acquire();
            cam.removeCallbacks(open);
            cam.post(open);
        } else {
            if (cpu.isHeld()) cpu.release();
            if (wifi.isHeld()) wifi.release();
            cam.removeCallbacks(open);
            cam.post(new Runnable() { @Override public void run() { closeCamera(); } });
        }
        return START_STICKY;
    }

    // ---------- camera, all on its own thread ----------

    private void openCamera() {
        if (camera != null || stopped) return;
        try {
            int front = 0;
            Camera.CameraInfo info = new Camera.CameraInfo();
            for (int i = 0; i < Camera.getNumberOfCameras(); i++) {
                Camera.getCameraInfo(i, info);
                if (info.facing == Camera.CameraInfo.CAMERA_FACING_FRONT) front = i;
            }
            camera = Camera.open(front);
            Camera.Parameters p = camera.getParameters();
            Camera.Size best = null;
            for (Camera.Size s : p.getSupportedPreviewSizes()) {
                if (s.width >= 160 && (best == null || s.width * s.height < best.width * best.height)) best = s;
            }
            p.setPreviewSize(best.width, best.height);
            int[] slowest = null;
            for (int[] r : p.getSupportedPreviewFpsRange()) if (slowest == null || r[1] < slowest[1]) slowest = r;
            if (slowest != null) p.setPreviewFpsRange(slowest[0], slowest[1]);
            if (p.getSupportedAntibanding() != null && p.getSupportedAntibanding().contains(Camera.Parameters.ANTIBANDING_AUTO)) {
                p.setAntibanding(Camera.Parameters.ANTIBANDING_AUTO);
            }
            camera.setParameters(p);
            final int w = best.width, h = best.height;
            camera.setErrorCallback(new Camera.ErrorCallback() {
                @Override public void onError(int error, Camera c) { retry("camera error " + error); }
            });
            texture = new SurfaceTexture(10);
            camera.setPreviewTexture(texture);
            camera.setPreviewCallbackWithBuffer(new Camera.PreviewCallback() {
                @Override public void onPreviewFrame(final byte[] frame, final Camera c) {
                    look(frame, w, h);
                    // Handing the buffer back late is what limits this to about three frames a second.
                    cam.postDelayed(new Runnable() {
                        @Override public void run() { if (camera == c) c.addCallbackBuffer(frame); }
                    }, FRAME_EVERY);
                }
            });
            camera.addCallbackBuffer(new byte[w * h * 3 / 2]);
            quietUntil = SystemClock.elapsedRealtime() + QUIET_AFTER_ON; // the exposure settles
            camera.startPreview();
            watching = true;
            Log.i(MainActivity.TAG, "watching for motion at " + w + "x" + h);
        } catch (Exception e) {
            retry("camera unavailable: " + e);
        }
    }

    private void closeCamera() {
        watching = false;
        if (camera != null) {
            camera.setPreviewCallbackWithBuffer(null);
            camera.release();
            camera = null;
        }
        if (texture != null) {
            texture.release();
            texture = null;
        }
    }

    /** Another app may be using the camera. */
    private void retry(String why) {
        Log.w(MainActivity.TAG, why);
        closeCamera();
        cam.removeCallbacks(open);
        if (!stopped) cam.postDelayed(open, 10000);
    }

    private void look(byte[] frame, int w, int h) {
        boolean moved = detector.moved(frame, w, h, level);
        boolean on = power.isInteractive();
        if (on != wasOn) {
            wasOn = on;
            quietUntil = SystemClock.elapsedRealtime() + (on ? QUIET_AFTER_ON : QUIET_AFTER_OFF);
        }
        if (!moved || SystemClock.elapsedRealtime() < quietUntil) return;
        lastMotion = SystemClock.elapsedRealtime();
        main.post(new Runnable() {
            @Override public void run() {
                if (power.isInteractive()) {
                    if (onMotion != null) onMotion.run();
                } else {
                    Log.i(MainActivity.TAG, "motion, waking the screen");
                    power.newWakeLock(PowerManager.SCREEN_BRIGHT_WAKE_LOCK | PowerManager.ACQUIRE_CAUSES_WAKEUP
                            | PowerManager.ON_AFTER_RELEASE, "weather:wake").acquire(5000);
                }
            }
        });
    }

    private void openWeather() {
        startActivity(new Intent(this, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    @Override
    public void onDestroy() {
        stopped = true;
        unregisterReceiver(screen);
        cam.removeCallbacksAndMessages(null);
        cam.post(new Runnable() { @Override public void run() { closeCamera(); } });
        thread.quitSafely();
        if (cpu.isHeld()) cpu.release();
        if (wifi.isHeld()) wifi.release();
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    /** Brings the weather back after a power cut, a restart or an app update. */
    public static class Boot extends BroadcastReceiver {
        @Override public void onReceive(Context c, Intent i) {
            if (!Intent.ACTION_BOOT_COMPLETED.equals(i.getAction()) && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(i.getAction())) return;
            start(c);
            c.startActivity(new Intent(c, MainActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        }
    }
}
