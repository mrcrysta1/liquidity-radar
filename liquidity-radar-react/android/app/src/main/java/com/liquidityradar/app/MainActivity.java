package com.liquidityradar.app;

import android.os.Bundle;
import androidx.activity.EdgeToEdge;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        // Self-update install + system settings screens (see AppShellPlugin).
        registerPlugin(AppShellPlugin.class);
        super.onCreate(savedInstanceState);
        EdgeToEdge.enable(this);
        // The WebView scales every font by the phone's font-size setting, which
        // pushes the layout past the screen (text and tables overflow). The
        // layout is sized for the phone width itself, so keep text at 100%.
        getBridge().getWebView().getSettings().setTextZoom(100);
    }
}
