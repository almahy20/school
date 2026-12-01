package com.school.app;

import android.content.res.Configuration;
import android.os.Bundle;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    public void onCreate(Bundle savedInstanceState) {
        registerPlugin(ExamGuardPlugin.class);
        super.onCreate(savedInstanceState);
    }

    @Override
    protected void onUserLeaveHint() {
        super.onUserLeaveHint();
        ExamGuardPlugin.onActivityUserLeaveHint();
    }

    @Override
    public void onResume() {
        super.onResume();
        ExamGuardPlugin.onActivityResume();
    }

    @Override
    public void onWindowFocusChanged(boolean hasFocus) {
        super.onWindowFocusChanged(hasFocus);
        ExamGuardPlugin.onActivityWindowFocusChanged(hasFocus);
    }

    @Override
    public void onMultiWindowModeChanged(boolean isInMultiWindowMode, Configuration newConfig) {
        super.onMultiWindowModeChanged(isInMultiWindowMode, newConfig);
        ExamGuardPlugin.onActivityMultiWindowChanged(isInMultiWindowMode);
    }
}
