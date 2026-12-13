package com.bravus.bank;

import android.content.pm.PackageManager;
import android.nfc.NfcAdapter;
import android.nfc.Tag;
import android.nfc.tech.IsoDep;
import android.os.Handler;
import android.os.Looper;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.nio.charset.StandardCharsets;

@CapacitorPlugin(name = "VantyxNfc")
public final class VantyxNfc extends Plugin {
    private final Handler main = new Handler(Looper.getMainLooper());
    private PluginCall reader;
    private final Runnable timeout = () -> finish(null);

    private NfcAdapter ready() {
        NfcAdapter device = NfcAdapter.getDefaultAdapter(getContext());
        return device != null && device.isEnabled() && getActivity().hasWindowFocus() ? device : null;
    }

    @PluginMethod public void offer(PluginCall call) {
        main.post(() -> {
            String value = call.getString("value", "");
            if (ready() == null || !getContext().getPackageManager().hasSystemFeature(PackageManager.FEATURE_NFC_HOST_CARD_EMULATION)
                || !value.matches("VTX1\\|[0-9]{6}\\|[1-9][0-9]{0,8}\\|[0-9]{13}\\|[0-9a-f-]{36}")) {
                call.reject("NFC unavailable");
                return;
            }
            finish(null);
            ChargeService.offer(value);
            main.postDelayed(timeout, 30000);
            call.resolve();
        });
    }

    @PluginMethod public void read(PluginCall call) {
        main.post(() -> {
            finish(null);
            NfcAdapter device = ready();
            if (device == null) { call.reject("NFC unavailable"); return; }
            reader = call;
            try {
                device.enableReaderMode(getActivity(), tag -> readTag(tag, call),
                    NfcAdapter.FLAG_READER_NFC_A | NfcAdapter.FLAG_READER_SKIP_NDEF_CHECK, null);
                main.postDelayed(timeout, 30000);
            } catch (RuntimeException e) { finish(null); }
        });
    }

    private void readTag(Tag tag, PluginCall call) {
        try (IsoDep link = IsoDep.get(tag)) {
            if (link == null) return;
            link.connect();
            link.setTimeout(2000);
            byte[] reply = link.transceive(ChargeService.SELECT);
            int size = reply.length - 2;
            if (size < 1 || size > 96 || reply[size] != (byte)0x90 || reply[size + 1] != 0) return;
            String value = new String(reply, 0, size, StandardCharsets.US_ASCII);
            main.post(() -> { if (reader == call) finish(value); });
        } catch (Exception ignored) { /* A second tap is allowed until timeout. */ }
    }

    private void finish(String value) {
        main.removeCallbacks(timeout);
        ChargeService.offer(null);
        PluginCall pending = reader;
        reader = null;
        if (pending == null) return;
        try {
            NfcAdapter device = NfcAdapter.getDefaultAdapter(getContext());
            if (device != null) device.disableReaderMode(getActivity());
        } catch (RuntimeException ignored) { /* Activity paused */ }
        if (value == null) pending.reject("NFC stopped");
        else {
            JSObject result = new JSObject();
            result.put("value", value);
            pending.resolve(result);
        }
    }

    @PluginMethod public void stop(PluginCall call) {
        main.post(() -> { finish(null); call.resolve(); });
    }

    @Override protected void handleOnPause() { finish(null); }
    @Override protected void handleOnDestroy() { finish(null); }
}
