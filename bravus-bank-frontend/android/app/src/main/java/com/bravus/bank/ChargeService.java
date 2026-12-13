package com.bravus.bank;

import android.nfc.cardemulation.HostApduService;
import android.os.Bundle;
import android.os.SystemClock;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;

// Only Vantyx charge requests. Never expose credentials, balances or an authorization.
public final class ChargeService extends HostApduService {
    static final byte[] SELECT = {0, (byte)0xa4, 4, 0, 8, (byte)0xf0, 0x56, 0x54, 0x58, 0x42, 0x4e, 0x4b, 1, 0};
    private static String charge;
    private static long deadline;

    static synchronized void offer(String value) {
        charge = value;
        deadline = SystemClock.elapsedRealtime() + 30000;
    }

    @Override public byte[] processCommandApdu(byte[] command, Bundle extras) {
        synchronized (ChargeService.class) {
            if (charge == null || SystemClock.elapsedRealtime() >= deadline || !Arrays.equals(command, SELECT)) {
                return new byte[] {0x6a, (byte)0x82};
            }
            byte[] bytes = charge.getBytes(StandardCharsets.US_ASCII);
            byte[] result = Arrays.copyOf(bytes, bytes.length + 2);
            result[bytes.length] = (byte)0x90;
            charge = null;
            return result;
        }
    }
    @Override public void onDeactivated(int reason) {}
}
