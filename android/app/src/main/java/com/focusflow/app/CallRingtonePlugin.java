package com.focusflow.app;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.Ringtone;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

@CapacitorPlugin(name = "CallRingtone")
public class CallRingtonePlugin extends Plugin {

    private final Object lock = new Object();
    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private Ringtone activeRingtone = null;
    private long sessionCounter = 0L;
    private boolean isStopped = true;
    private Runnable legacyLoopRunnable = null;

    @PluginMethod
    public void play(PluginCall call) {
        final long mySession;
        synchronized (lock) {
            mySession = ++sessionCounter;
            stopRingtoneLocked();
        }

        try {
            Context context = getContext();
            if (context == null) {
                resolveStartResult(call, false, "context_null");
                return;
            }

            Uri ringtoneUri = RingtoneManager.getActualDefaultRingtoneUri(
                context,
                RingtoneManager.TYPE_RINGTONE
            );
            if (ringtoneUri == null) {
                ringtoneUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_RINGTONE);
            }
            if (ringtoneUri == null) {
                resolveStartResult(call, false, "no_ringtone_uri");
                return;
            }

            Ringtone ringtone = RingtoneManager.getRingtone(context, ringtoneUri);
            if (ringtone == null) {
                resolveStartResult(call, false, "ringtone_null");
                return;
            }

            AudioAttributes attrs = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION_RINGTONE)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
            ringtone.setAudioAttributes(attrs);

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                ringtone.setLooping(true);
            }

            synchronized (lock) {
                if (mySession != sessionCounter) {
                    try {
                        ringtone.stop();
                    } catch (Throwable ignored) {}
                    resolveStartResult(call, false, "cancelled");
                    return;
                }

                activeRingtone = ringtone;
                isStopped = false;
                ringtone.play();

                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) {
                    final Ringtone target = ringtone;
                    legacyLoopRunnable = new Runnable() {
                        @Override
                        public void run() {
                            synchronized (lock) {
                                if (isStopped || mySession != sessionCounter || activeRingtone != target) {
                                    return;
                                }
                                try {
                                    if (!target.isPlaying()) {
                                        target.play();
                                    }
                                } catch (Throwable ignored) {}
                                mainHandler.postDelayed(this, 1200L);
                            }
                        }
                    };
                    mainHandler.postDelayed(legacyLoopRunnable, 1200L);
                }
            }

            resolveStartResult(call, true, null);
        } catch (Throwable t) {
            synchronized (lock) {
                if (mySession == sessionCounter) {
                    stopRingtoneLocked();
                }
            }
            resolveStartResult(call, false, t.getMessage() != null ? t.getMessage() : "play_failed");
        }
    }

    @PluginMethod
    public void stop(PluginCall call) {
        synchronized (lock) {
            sessionCounter++;
            stopRingtoneLocked();
        }
        JSObject ret = new JSObject();
        ret.put("stopped", true);
        call.resolve(ret);
    }

    @Override
    protected void handleOnDestroy() {
        synchronized (lock) {
            sessionCounter++;
            stopRingtoneLocked();
        }
        super.handleOnDestroy();
    }

    private void stopRingtoneLocked() {
        isStopped = true;
        if (legacyLoopRunnable != null) {
            mainHandler.removeCallbacks(legacyLoopRunnable);
            legacyLoopRunnable = null;
        }
        if (activeRingtone != null) {
            try {
                activeRingtone.stop();
            } catch (Throwable ignored) {}
            activeRingtone = null;
        }
    }

    private void resolveStartResult(PluginCall call, boolean started, String reason) {
        JSObject ret = new JSObject();
        ret.put("started", started);
        if (reason != null) {
            ret.put("reason", reason);
        }
        call.resolve(ret);
    }
}
