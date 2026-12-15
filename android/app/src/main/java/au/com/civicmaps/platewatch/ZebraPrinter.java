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
import android.os.SystemClock;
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
import java.io.InputStream;
import java.io.ByteArrayOutputStream;
import java.io.OutputStream;
import java.nio.charset.StandardCharsets;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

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
        doList(call);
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
            call.reject("Bluetooth permission is needed to print. Allow Nearby devices for PlateWatch.");
            return;
        }
        if ("print".equals(call.getMethodName())) doPrint(call);
        else doList(call);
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

    /**
     * Read the language on the same connection as the label. SGD returns a quoted value;
     * some firmware does not append a newline. Never send the label on timeout or a
     * non-ZPL response, and never silently change a shared printer's persistent settings.
     */
    private static String readLanguage(BluetoothSocket socket, OutputStream out)
            throws IOException, InterruptedException {
        InputStream in = socket.getInputStream();
        out.write("! U1 getvar \"device.languages\"\r\n".getBytes(StandardCharsets.US_ASCII));
        out.flush();
        ByteArrayOutputStream response = new ByteArrayOutputStream();
        long deadline = SystemClock.elapsedRealtime() + 4000;
        while (SystemClock.elapsedRealtime() < deadline) {
            if (in.available() == 0) {
                Thread.sleep(25);
                continue;
            }
            int b = in.read();
            if (b < 0) break;
            if (response.size() >= 128) return "";
            response.write(b);
            String value = response.toString("US-ASCII").trim();
            if (value.length() >= 2 && value.charAt(0) == '"' && value.charAt(value.length() - 1) == '"') {
                return value.substring(1, value.length() - 1);
            }
            if ((b == '\r' || b == '\n') && !value.isEmpty()) return value;
        }
        return "";
    }

    @SuppressLint("MissingPermission")
    private void doPrint(PluginCall call) {
        String address = call.getString("address");
        String data = call.getString("data");
        if (address == null || data == null) {
            call.reject("address and data are required");
            return;
        }
        BluetoothAdapter a = adapter();
        if (a == null || !a.isEnabled()) {
            call.reject("Bluetooth is off. Turn it on to print.");
            return;
        }
        io.execute(() -> {
            BluetoothSocket socket = null;
            try {
                BluetoothDevice d = a.getRemoteDevice(address);
                // PlateWatch never starts discovery. Cancelling one another app started speeds up the
                // connection, but from Android 12 it needs BLUETOOTH_SCAN, which this app does not ask for.
                if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S
                    || getContext().checkSelfPermission(Manifest.permission.BLUETOOTH_SCAN) == PackageManager.PERMISSION_GRANTED) {
                    a.cancelDiscovery();
                }
                socket = d.createRfcommSocketToServiceRecord(SPP);
                socket.connect();
                OutputStream out = socket.getOutputStream();
                String language = readLanguage(socket, out);
                if (!"zpl".equalsIgnoreCase(language) && !"hybrid_xml_zpl".equalsIgnoreCase(language)
                    && !"epl_zpl".equalsIgnoreCase(language)) {
                    call.reject("Notice not sent: printer ZPL mode could not be verified. "
                        + "Use Zebra Printer Setup Utility to select ZPL, then retry. "
                        + (language.isEmpty() ? "No language response." : "Current language: " + language));
                    return;
                }
                out.write(data.getBytes(StandardCharsets.US_ASCII));
                out.flush();
                // Let the printer take the whole label before the link closes.
                Thread.sleep(800);
                call.resolve();
            } catch (IOException | IllegalArgumentException e) {
                call.reject("Could not reach the printer: is it on, charged and in range? (" + e.getMessage() + ")");
            } catch (SecurityException e) {
                call.reject("Bluetooth permission is needed to print. Allow Nearby devices for PlateWatch in Android settings.");
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                call.reject("Printing was interrupted.");
            } finally {
                if (socket != null) {
                    try { socket.close(); } catch (IOException ignored) { }
                }
            }
        });
    }
}
