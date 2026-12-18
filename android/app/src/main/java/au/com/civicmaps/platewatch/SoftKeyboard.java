package au.com.civicmaps.platewatch;

import android.content.Context;
import android.view.View;
import android.view.inputmethod.InputMethodManager;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Field test 18/12/2026 (manual plate entry): the next manual entry opens by itself after a result,
 * without a tap. The WebView only raises the keyboard for a focus that follows a tap, so the web
 * layer focuses the plate box and then asks for the keyboard here.
 */
@CapacitorPlugin(name = "SoftKeyboard")
public class SoftKeyboard extends Plugin {
    @PluginMethod
    public void show(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            View web = getBridge().getWebView();
            InputMethodManager imm = (InputMethodManager) getContext().getSystemService(Context.INPUT_METHOD_SERVICE);
            if (web != null && imm != null) {
                web.requestFocus();
                imm.showSoftInput(web, InputMethodManager.SHOW_IMPLICIT);
            }
            call.resolve();
        });
    }
}
