package com.bravus.bank;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override public void onCreate(android.os.Bundle state) {
        registerPlugin(VantyxNfc.class);
        super.onCreate(state);
    }
}
