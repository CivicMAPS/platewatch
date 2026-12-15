package au.com.civicmaps.platewatch;

import android.Manifest;
import android.annotation.SuppressLint;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothDevice;
import android.bluetooth.BluetoothManager;
import android.bluetooth.BluetoothSocket;
import android.content.Context;
import android.content.pm.PackageManager;
import android.os.Build;
import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.PermissionState;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.getcapacitor.annotation.Permission;
import com.getcapacitor.annotation.PermissionCallback;
import java.io.IOException;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.*;
import android.content.RestrictionsManager;

/**
 * Prints the street notice on a paired Zebra ZQ printer (owner 09/12/2026). The web layer builds the
 * ZPL; this lists bonded Bluetooth devices and writes the ZPL over the Serial Port Profile. Pairing
 * itself is done once in Android's Bluetooth settings.
 */
@CapacitorPlugin(
    name = "ZebraPrinter",
    permissions = { @Permission(alias = "bluetooth", strings = { Manifest.permission.BLUETOOTH_CONNECT }) }
)
public class ZebraPrinter extends Plugin {
    private static final UUID SPP = UUID.fromString("00001101-0000-1000-8000-00805F9B34FB");
    private final ExecutorService io = Executors.newSingleThreadExecutor();

    private boolean needsPermission() {
        return Build.VERSION.SDK_INT >= 31 && getPermissionState("bluetooth") != PermissionState.GRANTED;
    }

    private BluetoothAdapter adapter() {
        BluetoothManager m = (BluetoothManager) getContext().getSystemService(Context.BLUETOOTH_SERVICE);
        return m == null ? null : m.getAdapter();
    }

    @PluginMethod
    public void listPaired(PluginCall call) {
        if (needsPermission()) {
            requestPermissionForAlias("bluetooth", call, "afterPermission");
            return;
        }
        safeList(call);
    }

    @PluginMethod
    public void print(PluginCall call) {
        if (needsPermission()) {
            requestPermissionForAlias("bluetooth", call, "afterPermission");
            return;
        }
        doPrint(call);
    }

    @PermissionCallback
    private void afterPermission(PluginCall call) {
        if (needsPermission()) {
            call.reject("Bluetooth permission is needed to print. Allow Nearby devices for PlateWatch.", "NOT_SENT");
            return;
        }
        if (!"listPaired".equals(call.getMethodName())) doPrint(call);
        else safeList(call);
    }

    @SuppressLint("MissingPermission")
    private void doList(PluginCall call) {
        BluetoothAdapter a = adapter();
        JSArray devices = new JSArray();
        if (a != null && a.isEnabled()) {
            Set<BluetoothDevice> bonded = a.getBondedDevices();
            if (bonded != null) {
                for (BluetoothDevice d : bonded) {
                    JSObject o = new JSObject();
                    String name = d.getName();
                    o.put("name", name == null ? d.getAddress() : name);
                    o.put("address", d.getAddress());
                    devices.put(o);
                }
            }
        }
        JSObject out = new JSObject();
        out.put("devices", devices);
        call.resolve(out);
    }

    private void safeList(PluginCall call) {
        try { doList(call); }
        catch (SecurityException denied) { call.reject("Allow Nearby devices in Android settings."); }
    }

    @PluginMethod
    public void inspect(PluginCall call) { print(call); }

    private final ScheduledExecutorService timer = Executors.newSingleThreadScheduledExecutor();

    private class Guard implements AutoCloseable {
        final BluetoothSocket socket;
        ScheduledFuture<?> timeout;

        Guard(BluetoothSocket socket) {
            this.socket = socket;
            arm(12);
        }

        void arm(int seconds) {
            if (timeout != null) timeout.cancel(false);
            timeout = timer.schedule(this::abort, seconds, TimeUnit.SECONDS);
        }

        void abort() {
            try { socket.close(); } catch (IOException ignored) {}
        }

        public void close() {
            timeout.cancel(false);
            abort();
        }
    }

    @Override
    protected void handleOnDestroy() {
        io.execute(timer::shutdown);
        io.shutdown();
        super.handleOnDestroy();
    }

    @SuppressLint("MissingPermission")
    private void doPrint(PluginCall call) {
        io.execute(() -> {
            ZebraProtocol session = null;
            try {
                BluetoothAdapter a = adapter();
                if (a == null || !a.isEnabled()) {
                    call.reject("Turn on Bluetooth before printing.", "NOT_SENT");
                    return;
                }
                BluetoothDevice d = a.getRemoteDevice(call.getString("address", ""));
                if (d.getBondState() != BluetoothDevice.BOND_BONDED) {
                    call.reject("Pair the Zebra printer in Android settings.", "NOT_SENT");
                    return;
                }
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S
                    || getContext().checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED) {
                    a.cancelDiscovery();
                }
                try (Guard guard = new Guard(d.createRfcommSocketToServiceRecord(SPP))) {
                    guard.socket.connect();
                    session = new ZebraProtocol(guard.socket.getInputStream(), guard.socket.getOutputStream(), () -> guard.arm(5));
                    boolean inspect = "inspect".equals(call.getMethodName());
                    RestrictionsManager rm = (RestrictionsManager)getContext().getSystemService(Context.RESTRICTIONS_SERVICE);
                    String manual = rm == null ? "" : rm.getApplicationRestrictions().getString("printer_profile", "");
                    ZebraProtocol.Profile p = session.inspect(manual, inspect);
                    JSObject result = new JSObject();
                    if (!inspect) {
                        boolean ready = session.print(p, call.getInt("width", 0), call.getString("media"), call.getString("data", ""));
                        result.put("readyAfter", ready);
                    } else {
                        result.put("language", p.language);
                        result.put("model", p.model);
                        result.put("firmware", p.firmware);
                        result.put("battery", p.battery);
                        result.put("media", p.media);
                        result.put("dpm", p.dpm);
                        result.put("maximum", p.maximum);
                        result.put("manual", p.manual ? manual : "");
                        result.put("width", p.width);
                        result.put("ready", p.ready);
                    }
                    call.resolve(result);
                }
            } catch (IOException | RuntimeException e) {
                if (session != null && session.attempted)
                    call.reject("Print outcome uncertain. Check the paper and queue before any reprint.", "UNCERTAIN");
                else call.reject(e instanceof IllegalArgumentException ? e.getMessage()
                    : e instanceof SecurityException ? "Allow Nearby devices in Android settings."
                    : "Printer unavailable or no complete reply. Check range, power, media, cover and ZPL mode.", "NOT_SENT");
            }
        });
    }
}
