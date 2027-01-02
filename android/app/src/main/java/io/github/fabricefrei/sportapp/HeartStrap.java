package io.github.fabricefrei.sportapp;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothGatt;
import android.bluetooth.BluetoothGattCallback;
import android.bluetooth.BluetoothGattCharacteristic;
import android.bluetooth.BluetoothGattDescriptor;
import android.bluetooth.BluetoothGattService;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothProfile;
import android.bluetooth.le.BluetoothLeScanner;
import android.bluetooth.le.ScanCallback;
import android.bluetooth.le.ScanFilter;
import android.bluetooth.le.ScanResult;
import android.bluetooth.le.ScanSettings;
import android.content.Context;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.ParcelUuid;
import android.os.SystemClock;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.util.Collections;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/**
 * A heart rate strap over Bluetooth (the heart rate service every strap has, and watches that send theirs). It is found
 * once in the workout's menu, then connects by itself with every workout. The number is only shown; nothing but the
 * average of a workout leaves the phone. Everything here runs on the main thread, one strap at a time.
 */
@SuppressLint("MissingPermission") // asked for in MainActivity, checked in mayUse()
final class HeartStrap {
    private static final UUID SERVICE = UUID.fromString("0000180d-0000-1000-8000-00805f9b34fb");
    private static final UUID MEASUREMENT = UUID.fromString("00002a37-0000-1000-8000-00805f9b34fb");
    private static final UUID SWITCH = UUID.fromString("00002902-0000-1000-8000-00805f9b34fb");
    private static final String KEY_ID = "strapId", KEY_NAME = "strapName";
    private static final long FRESH_MS = 6000; // older than that it is no heart rate any more
    private static final long SEARCH_MS = 5 * 60 * 1000;

    @SuppressLint("StaticFieldLeak") // the application's context
    private static HeartStrap only;

    static HeartStrap of(Context context) {
        if (only == null) only = new HeartStrap(context.getApplicationContext());
        return only;
    }

    private final Context context;
    private final SharedPreferences prefs;
    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Map<String, String> found = new LinkedHashMap<>(); // address, name
    private final Runnable endScan = this::stopScan;
    private final Runnable stale = this::say;
    private BluetoothLeScanner scanner; // while it looks for one
    private BluetoothGatt gatt;
    private boolean connected;
    private boolean forWorkout; // a workout runs
    private boolean searching; // the window with the straps is open
    private int bpm;
    private long heardAt;
    /** Told after every change, and with every heart rate. */
    Runnable page, workout;

    private HeartStrap(Context context) {
        this.context = context;
        prefs = context.getSharedPreferences(MainActivity.PREFS, Context.MODE_PRIVATE);
    }

    static String[] permissions() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                ? new String[] { Manifest.permission.BLUETOOTH_SCAN, Manifest.permission.BLUETOOTH_CONNECT }
                : new String[] { Manifest.permission.ACCESS_FINE_LOCATION }; // Android 11 and older ask this of every search
    }

    boolean mayUse() {
        for (String one : permissions()) {
            if (context.checkSelfPermission(one) != PackageManager.PERMISSION_GRANTED) return false;
        }
        return true;
    }

    private BluetoothAdapter adapter() {
        BluetoothManager manager = (BluetoothManager) context.getSystemService(Context.BLUETOOTH_SERVICE);
        return manager == null ? null : manager.getAdapter();
    }

    boolean possible() {
        return adapter() != null && context.getPackageManager().hasSystemFeature(PackageManager.FEATURE_BLUETOOTH_LE);
    }

    boolean switchedOn() {
        BluetoothAdapter adapter = adapter();
        return adapter != null && adapter.isEnabled();
    }

    /** The heart rate now, or 0. */
    int bpm() {
        return connected && SystemClock.elapsedRealtime() - heardAt < FRESH_MS ? bpm : 0;
    }

    boolean chosen() {
        return prefs.contains(KEY_ID);
    }

    /** For the page: { state: none / off / denied / search / on, name, bpm, found: [{ id, name }] }. */
    JSONObject view() {
        JSONObject view = new JSONObject();
        try {
            JSONArray list = new JSONArray();
            for (Map.Entry<String, String> one : found.entrySet()) {
                list.put(new JSONObject().put("id", one.getKey()).put("name", one.getValue()));
            }
            view.put("state", !possible() ? "none" : !mayUse() ? "denied" : !switchedOn() ? "off" : bpm() > 0 ? "on" : "search")
                    .put("name", prefs.getString(KEY_NAME, "")).put("bpm", bpm()).put("found", list);
        } catch (JSONException impossible) {
            // Plain text and numbers
        }
        return view;
    }

    private void say() {
        if (page != null) page.run();
        if (workout != null) workout.run();
    }

    // ---- what the page and the workout want

    void forWorkout(boolean on) {
        if (forWorkout == on) return;
        forWorkout = on;
        follow();
    }

    void search(boolean on) {
        searching = on;
        found.clear();
        stopScan();
        follow();
        say();
    }

    void use(String id) {
        String name = found.get(id);
        if (name == null) return;
        drop();
        prefs.edit().putString(KEY_ID, id).putString(KEY_NAME, name).apply();
        stopScan();
        follow();
        say();
    }

    void forget() {
        drop();
        prefs.edit().remove(KEY_ID).remove(KEY_NAME).apply();
        follow();
        say();
    }

    private void follow() {
        if (!forWorkout && !searching) {
            stopScan();
            drop();
        } else if (mayUse() && switchedOn() && (searching || gatt == null && chosen())) startScan();
    }

    // ---- finding it: also the chosen one is found first, its address alone does not say how to reach it

    private void startScan() {
        handler.removeCallbacks(endScan);
        handler.postDelayed(endScan, SEARCH_MS);
        if (scanner != null) return;
        BluetoothLeScanner made = adapter().getBluetoothLeScanner();
        if (made == null) return;
        try {
            made.startScan(Collections.singletonList(new ScanFilter.Builder().setServiceUuid(new ParcelUuid(SERVICE)).build()),
                    new ScanSettings.Builder().setScanMode(searching ? ScanSettings.SCAN_MODE_LOW_LATENCY : ScanSettings.SCAN_MODE_BALANCED).build(), scan);
            scanner = made;
        } catch (RuntimeException ignored) {
            // Bluetooth went off just now
        }
    }

    private void stopScan() {
        handler.removeCallbacks(endScan);
        if (scanner == null) return;
        try {
            scanner.stopScan(scan);
        } catch (RuntimeException ignored) {
            // Bluetooth is off: nothing runs any more
        }
        scanner = null;
    }

    private final ScanCallback scan = new ScanCallback() {
        @Override
        public void onScanResult(int type, ScanResult result) {
            handler.post(() -> seen(result));
        }
    };

    private void seen(ScanResult result) {
        if (scanner == null) return;
        BluetoothDevice device = result.getDevice();
        String id = device.getAddress();
        String name = result.getScanRecord() == null ? null : result.getScanRecord().getDeviceName();
        if (name == null) name = device.getName();
        if (searching && !Objects.equals(found.get(id), name == null ? found.get(id) : name) || searching && !found.containsKey(id)) {
            found.put(id, name == null || name.trim().isEmpty() ? "Heart rate strap" : name.trim());
            say();
        }
        if (gatt == null && id.equals(prefs.getString(KEY_ID, null))) {
            if (!searching) stopScan();
            gatt = device.connectGatt(context, false, talk, BluetoothDevice.TRANSPORT_LE);
        }
    }

    private void drop() {
        connected = false;
        bpm = 0;
        if (gatt == null) return;
        gatt.disconnect();
        gatt.close();
        gatt = null;
    }

    // ---- listening to it

    private final BluetoothGattCallback talk = new BluetoothGattCallback() {
        @Override
        public void onConnectionStateChange(BluetoothGatt from, int status, int state) {
            handler.post(() -> {
                if (from != gatt) return;
                connected = state == BluetoothProfile.STATE_CONNECTED;
                if (connected) from.discoverServices();
                else if (state == BluetoothProfile.STATE_DISCONNECTED) {
                    // Out of reach or taken off: look for it again, as long as somebody wants it
                    drop();
                    follow();
                }
                say();
            });
        }

        @Override
        @SuppressWarnings("deprecation") // the newer calls need Android 13
        public void onServicesDiscovered(BluetoothGatt from, int status) {
            BluetoothGattService service = from.getService(SERVICE);
            BluetoothGattCharacteristic heart = service == null ? null : service.getCharacteristic(MEASUREMENT);
            BluetoothGattDescriptor tell = heart == null ? null : heart.getDescriptor(SWITCH);
            if (tell == null) return;
            from.setCharacteristicNotification(heart, true);
            tell.setValue(BluetoothGattDescriptor.ENABLE_NOTIFICATION_VALUE);
            from.writeDescriptor(tell);
        }

        @Override
        @SuppressWarnings("deprecation")
        public void onCharacteristicChanged(BluetoothGatt from, BluetoothGattCharacteristic what) {
            int heard = read(what.getValue());
            handler.post(() -> {
                if (from == gatt) hear(heard);
            });
        }
    };

    private void hear(int heard) {
        connected = true;
        bpm = heard;
        heardAt = SystemClock.elapsedRealtime();
        handler.removeCallbacks(stale);
        handler.postDelayed(stale, FRESH_MS + 100);
        say();
    }

    /** The heart rate in what a strap sends; 0 when it says itself that it has no contact with the skin. */
    static int read(byte[] sent) {
        if (sent == null || sent.length < 2) return 0;
        boolean wide = (sent[0] & 1) != 0, feels = (sent[0] & 4) != 0, contact = (sent[0] & 2) != 0;
        if (feels && !contact || wide && sent.length < 3) return 0;
        int bpm = wide ? (sent[1] & 255) | (sent[2] & 255) << 8 : sent[1] & 255;
        return bpm >= 30 && bpm <= 250 ? bpm : 0;
    }
}
