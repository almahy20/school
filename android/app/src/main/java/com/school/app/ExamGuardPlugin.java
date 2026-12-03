package com.school.app;

import android.Manifest;
import android.app.Activity;
import android.app.ActivityManager;
import android.content.Context;
import android.media.AudioManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.telephony.PhoneStateListener;
import android.telephony.TelephonyCallback;
import android.telephony.TelephonyManager;
import android.view.WindowManager;

import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;

import java.lang.ref.WeakReference;

@CapacitorPlugin(
    name = "ExamGuard",
    permissions = {
        @Permission(
            alias = "phone",
            strings = { Manifest.permission.READ_PHONE_STATE }
        )
    }
)
public class ExamGuardPlugin extends Plugin {

    private static WeakReference<ExamGuardPlugin> activeInstance = new WeakReference<>(null);

    private volatile boolean isExamActive = false;
    private volatile boolean isCallActive = false;
    private volatile boolean wasPinned = false;
    private volatile long suppressPromptUntilMs = 0L;

    private TelephonyManager telephonyManager;
    private TelephonyCallback telephonyCallback;
    @SuppressWarnings("deprecation")
    private PhoneStateListener legacyPhoneListener;

    // كشف صوت/مكالمات تطبيقات أخرى (VoIP مثل واتساب/تيليجرام، والوسائط) دون أي صلاحية
    private final Handler audioPollHandler = new Handler(Looper.getMainLooper());
    private Runnable audioPollRunnable;
    private volatile boolean isExternalAudioActive = false;

    @Override
    public void load() {
        super.load();
        activeInstance = new WeakReference<>(this);
    }

    @Override
    protected void handleOnDestroy() {
        unregisterCallListener();
        stopAudioMonitoring();
        isExamActive = false;
        super.handleOnDestroy();
    }

    @PluginMethod
    public void startExamLock(PluginCall call) {
        Activity activity = getActivity();
        if (activity == null) {
            call.reject("Activity unavailable");
            return;
        }

        isExamActive = true;
        wasPinned = false;
        isExternalAudioActive = false;
        suppressPromptUntilMs = System.currentTimeMillis() + 5000L;
        startAudioMonitoring();

        activity.runOnUiThread(() -> {
            activity.getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
            try {
                if (!isInLockTaskMode(activity)) {
                    activity.startLockTask();
                } else {
                    wasPinned = true;
                }
            } catch (Exception ignored) {
                // Screen pinning may be restricted on some custom OEM ROMs
            }
        });

        if (getPermissionState("phone") == PermissionState.GRANTED) {
            registerCallListener();
            resolveLockStatus(call, true);
        } else {
            suppressPromptUntilMs = System.currentTimeMillis() + 10000L;
            requestPermissionForAlias("phone", call, "phonePermsCallback");
        }
    }

    @PermissionCallback
    private void phonePermsCallback(PluginCall call) {
        suppressPromptUntilMs = System.currentTimeMillis() + 2000L;
        boolean granted = getPermissionState("phone") == PermissionState.GRANTED;
        if (granted && isExamActive) {
            registerCallListener();
        }
        resolveLockStatus(call, granted);
    }

    @PluginMethod
    public void stopExamLock(PluginCall call) {
        isExamActive = false;
        wasPinned = false;
        isCallActive = false;
        isExternalAudioActive = false;
        unregisterCallListener();
        stopAudioMonitoring();

        Activity activity = getActivity();
        if (activity != null) {
            activity.runOnUiThread(() -> {
                activity.getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SECURE);
                try {
                    if (isInLockTaskMode(activity)) {
                        activity.stopLockTask();
                    }
                } catch (Exception ignored) {
                    // Ignore if already unpinned
                }
            });
        }

        JSObject ret = new JSObject();
        ret.put("locked", false);
        call.resolve(ret);
    }

    @PluginMethod
    public void getStatus(PluginCall call) {
        Activity activity = getActivity();
        JSObject ret = new JSObject();
        ret.put("isExamActive", isExamActive);
        ret.put("isCallActive", isCallActive);
        ret.put("isExternalAudioActive", isExternalAudioActive);
        ret.put("isPinned", activity != null && isInLockTaskMode(activity));
        ret.put("phonePermissionGranted", getPermissionState("phone") == PermissionState.GRANTED);
        call.resolve(ret);
    }

    /**
     * فحص البيئة قبل بدء الاختبار: يكتشف المكالمات (هاتف وVoIP) والوسائط الجارية من تطبيق آخر.
     * يعتمد على AudioManager فقط — بلا أي صلاحية.
     */
    @PluginMethod
    public void checkEnvironment(PluginCall call) {
        JSObject ret = new JSObject();
        int mode = AudioManager.MODE_NORMAL;
        boolean musicActive = false;
        try {
            Activity activity = getActivity();
            AudioManager am = activity != null
                ? (AudioManager) activity.getSystemService(Context.AUDIO_SERVICE)
                : null;
            if (am != null) {
                mode = am.getMode();
                musicActive = am.isMusicActive();
            }
        } catch (Exception ignored) {
            // Service unavailable
        }
        boolean callActive = mode == AudioManager.MODE_RINGTONE
            || mode == AudioManager.MODE_IN_CALL
            || mode == AudioManager.MODE_IN_COMMUNICATION;
        ret.put("callActive", callActive);
        ret.put("musicActive", musicActive);
        ret.put("audioMode", mode);
        ret.put("externalAudioActive", callActive || musicActive);
        call.resolve(ret);
    }

    // ─── كشف الصوت/المكالمات من تطبيقات أخرى ─────────────────────────────────

    private void startAudioMonitoring() {
        if (audioPollRunnable != null) return;
        audioPollRunnable = new Runnable() {
            @Override
            public void run() {
                evaluateAudioEnvironment();
                audioPollHandler.postDelayed(this, 1500L);
            }
        };
        audioPollHandler.post(audioPollRunnable);
    }

    private void stopAudioMonitoring() {
        if (audioPollRunnable != null) {
            audioPollHandler.removeCallbacks(audioPollRunnable);
            audioPollRunnable = null;
        }
    }

    private void evaluateAudioEnvironment() {
        boolean active = computeExternalAudioActive();
        if (active != isExternalAudioActive) {
            isExternalAudioActive = active;
            if (isExamActive) {
                JSObject data = new JSObject();
                data.put("active", active);
                notifyListeners("externalAudioDetected", data);
            }
        }
    }

    private boolean computeExternalAudioActive() {
        try {
            Activity activity = getActivity();
            if (activity == null) return false;
            AudioManager am = (AudioManager) activity.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return false;
            int mode = am.getMode();
            if (mode == AudioManager.MODE_RINGTONE
                || mode == AudioManager.MODE_IN_CALL
                || mode == AudioManager.MODE_IN_COMMUNICATION) {
                return true;
            }
            return am.isMusicActive();
        } catch (Exception e) {
            return false;
        }
    }

    /**
     * يعود true إذا كان وضع الصوت الحالي يدلّ على مكالمة (هاتف أو VoIP مثل واتساب/تيليجرام).
     * يُستخدم لتجاهل أحداث الخروج أثناء المكالمة — فالمكالمة ليست مخالفة نزاهة.
     */
    private boolean isCallAudioMode() {
        try {
            Activity activity = getActivity();
            if (activity == null) return false;
            AudioManager am = (AudioManager) activity.getSystemService(Context.AUDIO_SERVICE);
            if (am == null) return false;
            int mode = am.getMode();
            return mode == AudioManager.MODE_RINGTONE
                || mode == AudioManager.MODE_IN_CALL
                || mode == AudioManager.MODE_IN_COMMUNICATION;
        } catch (Exception e) {
            return false;
        }
    }

    /** هل توجد مكالمة نشطة؟ (هاتف عبر Telephony أو VoIP عبر وضع الصوت) */
    private boolean isCallLikeActive() {
        return isCallActive || isCallAudioMode();
    }

    private void resolveLockStatus(PluginCall call, boolean phonePermissionGranted) {
        Activity activity = getActivity();
        JSObject ret = new JSObject();
        ret.put("locked", isExamActive);
        ret.put("isPinned", activity != null && isInLockTaskMode(activity));
        ret.put("phonePermissionGranted", phonePermissionGranted);
        call.resolve(ret);
    }

    private boolean isInLockTaskMode(Activity activity) {
        try {
            ActivityManager am = (ActivityManager) activity.getSystemService(Context.ACTIVITY_SERVICE);
            if (am == null) return false;
            return am.getLockTaskModeState() != ActivityManager.LOCK_TASK_MODE_NONE;
        } catch (Exception e) {
            return false;
        }
    }

    private boolean isScreenInteractive(Activity activity) {
        try {
            PowerManager pm = (PowerManager) activity.getSystemService(Context.POWER_SERVICE);
            return pm == null || pm.isInteractive();
        } catch (Exception e) {
            return true;
        }
    }

    private void registerCallListener() {
        Activity activity = getActivity();
        if (activity == null) return;
        if (getPermissionState("phone") != PermissionState.GRANTED) return;

        try {
            telephonyManager = (TelephonyManager) activity.getSystemService(Context.TELEPHONY_SERVICE);
            if (telephonyManager == null) return;

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                if (telephonyCallback == null) {
                    CallStateListenerImpl cb = new CallStateListenerImpl();
                    telephonyCallback = cb;
                    telephonyManager.registerTelephonyCallback(activity.getMainExecutor(), cb);
                }
            } else {
                registerLegacyPhoneListener();
            }
        } catch (SecurityException | IllegalStateException ignored) {
            // Permission revoked or service unavailable
        }
    }

    @SuppressWarnings("deprecation")
    private void registerLegacyPhoneListener() {
        if (telephonyManager == null || legacyPhoneListener != null) return;
        legacyPhoneListener = new PhoneStateListener() {
            @Override
            public void onCallStateChanged(int state, String phoneNumber) {
                handleCallState(state);
            }
        };
        telephonyManager.listen(legacyPhoneListener, PhoneStateListener.LISTEN_CALL_STATE);
    }

    @SuppressWarnings("deprecation")
    private void unregisterCallListener() {
        if (telephonyManager == null) return;
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S && telephonyCallback != null) {
                telephonyManager.unregisterTelephonyCallback(telephonyCallback);
                telephonyCallback = null;
            }
            if (legacyPhoneListener != null) {
                telephonyManager.listen(legacyPhoneListener, PhoneStateListener.LISTEN_NONE);
                legacyPhoneListener = null;
            }
        } catch (Exception ignored) {
            // Ignore cleanup errors
        }
    }

    private void handleCallState(int state) {
        boolean active = (state == TelephonyManager.CALL_STATE_RINGING
            || state == TelephonyManager.CALL_STATE_OFFHOOK);
        if (active != isCallActive) {
            isCallActive = active;
            if (isExamActive) {
                JSObject data = new JSObject();
                data.put("active", active);
                data.put("state", state);
                notifyListeners("callStateChanged", data);
            }
        }
    }

    @androidx.annotation.RequiresApi(api = Build.VERSION_CODES.S)
    private class CallStateListenerImpl extends TelephonyCallback implements TelephonyCallback.CallStateListener {
        @Override
        public void onCallStateChanged(int state) {
            handleCallState(state);
        }
    }

    private void emitExitDetected(String reason) {
        JSObject data = new JSObject();
        data.put("reason", reason);
        data.put("isCallActive", isCallActive);
        notifyListeners("examExitDetected", data);
    }

    // ─── Activity Lifecycle Hooks ─────────────────────────────────────────────

    public static void onActivityUserLeaveHint() {
        ExamGuardPlugin instance = activeInstance.get();
        if (instance == null || !instance.isExamActive) return;

        Activity activity = instance.getActivity();
        if (activity == null) return;

        if (System.currentTimeMillis() < instance.suppressPromptUntilMs) return;
        if (!instance.isScreenInteractive(activity)) return;
        // تجاهل الخروج أثناء أي مكالمة (هاتف أو VoIP) — فالمكالمة إيقاف مؤقت وليست مخالفة
        if (instance.isCallLikeActive()) return;

        instance.emitExitDetected("user_leave");
    }

    public static void onActivityResume() {
        ExamGuardPlugin instance = activeInstance.get();
        if (instance == null || !instance.isExamActive) return;

        Activity activity = instance.getActivity();
        if (activity == null) return;

        if (instance.isInLockTaskMode(activity)) {
            instance.wasPinned = true;
        } else if (instance.wasPinned && !instance.isCallLikeActive() && System.currentTimeMillis() >= instance.suppressPromptUntilMs) {
            instance.wasPinned = false;
            instance.emitExitDetected("unpinned");
        }
    }

    public static void onActivityMultiWindowChanged(boolean isInMultiWindowMode) {
        ExamGuardPlugin instance = activeInstance.get();
        if (instance == null || !instance.isExamActive) return;
        if (isInMultiWindowMode) {
            instance.emitExitDetected("multi_window");
        }
    }

    public static void onActivityWindowFocusChanged(boolean hasFocus) {
        ExamGuardPlugin instance = activeInstance.get();
        if (instance == null || !instance.isExamActive) return;

        Activity activity = instance.getActivity();
        if (activity == null) return;

        if (!hasFocus
            && System.currentTimeMillis() >= instance.suppressPromptUntilMs
            && instance.isScreenInteractive(activity)
            && !instance.isCallLikeActive()) {
            JSObject data = new JSObject();
            data.put("isPinned", instance.isInLockTaskMode(activity));
            instance.notifyListeners("windowFocusLost", data);
        }
    }
}
