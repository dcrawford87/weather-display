package com.david.weather;

import android.app.Activity;
import android.app.admin.DeviceAdminReceiver;
import android.app.admin.DevicePolicyManager;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;

/**
 * Turns the screen off at once, even when another app or the "Stay awake" setting holds it on.
 * Android only allows this once someone has approved the app as a device admin. "Lock screen" is all it asks for.
 */
public class ScreenOff extends DeviceAdminReceiver {
    private static DevicePolicyManager manager(Context c) {
        return c.getSystemService(DevicePolicyManager.class);
    }

    static boolean allowed(Context c) {
        return manager(c).isAdminActive(new ComponentName(c, ScreenOff.class));
    }

    static void now(Context c) {
        manager(c).lockNow();
    }

    static void ask(Activity a) {
        a.startActivity(new Intent(DevicePolicyManager.ACTION_ADD_DEVICE_ADMIN)
                .putExtra(DevicePolicyManager.EXTRA_DEVICE_ADMIN, new ComponentName(a, ScreenOff.class))
                .putExtra(DevicePolicyManager.EXTRA_ADD_EXPLANATION, "Lets Weather turn the screen off when no one is there. It is used for nothing else."));
    }

    @Override
    public CharSequence onDisableRequested(Context c, Intent i) {
        return "Weather will no longer be able to turn the screen off by itself.";
    }
}
