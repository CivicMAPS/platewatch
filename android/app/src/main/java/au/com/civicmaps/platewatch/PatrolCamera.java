package au.com.civicmaps.platewatch;

import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Color;
import android.graphics.Matrix;
import android.graphics.Rect;
import android.graphics.drawable.GradientDrawable;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CaptureRequest;
import android.hardware.camera2.params.MeteringRectangle;
import android.media.Image;
import android.media.AudioManager;
import android.media.ToneGenerator;
import android.os.BatteryManager;
import android.os.Build;
import android.os.PowerManager;
import android.os.SystemClock;
import android.util.Base64;
import android.util.Rational;
import android.util.Range;
import android.util.Size;
import android.view.Gravity;
import android.view.HapticFeedbackConstants;
import android.view.Surface;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.widget.*;
import androidx.activity.OnBackPressedCallback;
import androidx.annotation.OptIn;
import androidx.camera.camera2.interop.Camera2CameraControl;
import androidx.camera.camera2.interop.Camera2CameraInfo;
import androidx.camera.camera2.interop.CaptureRequestOptions;
import androidx.camera.camera2.interop.ExperimentalCamera2Interop;
import androidx.camera.core.*;
import androidx.camera.core.resolutionselector.AspectRatioStrategy;
import androidx.camera.core.resolutionselector.ResolutionSelector;
import androidx.camera.core.resolutionselector.ResolutionStrategy;
import androidx.camera.lifecycle.ProcessCameraProvider;
import androidx.camera.view.PreviewView;
import androidx.core.content.ContextCompat;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowInsetsCompat;
import com.getcapacitor.*;
import com.getcapacitor.annotation.CapacitorPlugin;
import com.google.mlkit.vision.common.InputImage;
import com.google.mlkit.vision.text.*;
import com.google.mlkit.vision.text.latin.TextRecognizerOptions;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.ByteBuffer;
import java.util.*;

/**
 * Native camera screen for walking and vehicle patrol, plus ML Kit text reading for stills.
 *
 * Capture modes:
 *  - Multi: every frame is read; a plate seen in consecutive frames is captured automatically.
 *    OCR runs on a full-width band around the plate guide (three guide heights), cut from the
 *    native frame at its own resolution (field test 2026-12-04, item 2 and owner follow-up), in
 *    walking and vehicle patrol alike. Readings are cleaned up and filtered by
 *    PlateRules, and a near-duplicate of a recent capture (1QR6QX / 1QP6QX) is not captured
 *    again: it is reported to the web layer as an alternative reading ("variant" event).
 *  - Single: frames are only read when the officer presses the shutter (saves battery).
 * The shutter works in both modes. Every capture flashes the screen and vibrates.
 */
@CapacitorPlugin(name="PatrolCamera")
public class PatrolCamera extends Plugin {
    private static final float MAX_ZOOM = 10f;
    private static final int SLIDER_STEPS = 1000;
    private static final long STATS_INTERVAL_MS = 30_000;
    /**
     * OCR band (owner, after field test 2026-12-04): the full screen width and three guide heights,
     * centred on the guide, so plates read at an angle off-centre are captured. About 1.1 MP from a
     * 2560x1440 frame on a 1440x3120 screen, against 7.5 MP read per frame in the field test.
     */
    private static final float OCR_BAND_GROW_X = 1f, OCR_BAND_GROW_Y = 1f;

    private FrameLayout panel;
    /** WS3 3.4: one-line capture-mode card; closed for this patrol per mode, or hidden for good. */
    private LinearLayout explainer;
    private TextView explainerText;
    private final Set<Boolean> explainerClosed = new HashSet<>();
    private ProcessCameraProvider provider;
    private TextRecognizer reader;
    private ToneGenerator tone;
    private String session;
    /** Pauses and resumes while a patrol is open (PatrolLifecycle). */
    private final PatrolLifecycle lifecycle = new PatrolLifecycle();
    /** Hot-list plates: captured on their own reading, never taken as a misread of another car. */
    private final HotPlates hotPlates = new HotPlates();
    private final Map<String,Long> lastSeen = new HashMap<>();
    private final Set<String> emitted = new HashSet<>();
    /** Captured plates and when a reading of them (or of a variant) was last seen. */
    private final Map<String,Long> recent = new HashMap<>();
    private final Set<String> variantsReported = new HashSet<>();
    /** Variants found while confirming a capture: reported just after its sighting, so the web layer can attach them. */
    private final List<JSObject> pendingVariants = new ArrayList<>();
    /** Phase 02b (field test 15/12/2026): every frame's reading of each car, counted (ReadVotes). */
    private final ReadVotes votes = new ReadVotes();
    /** A captured car in view reports its counts at most this often, unless its leading reading changes. */
    private static final long VOTE_REPORT_GAP_MS = 500;
    /** Badge or model text (NISSAN, HILUX, FORD): the vehicle's make, tied to one vehicle. */
    private final BadgeTracker badges = new BadgeTracker();
    private static final long BADGE_WINDOW_WALKING_MS = 4_000, BADGE_WINDOW_VEHICLE_MS = 1_500;
    /** Plate guide as fractions of the screen: left, top, right, bottom. Set by fitGuide. */
    private final float[] guideNorm = {0.09f,0.4f,0.91f,0.6f};
    private OnBackPressedCallback backCallback;

    private Camera camera;
    private Preview feed;
    private ImageAnalysis analysis;
    private View guide, flash;
    private LinearLayout topBar, controls, sliderRow;
    private SeekBar slider;
    private TextView zoomLabel, status;
    private Button zoomButton, modeButton, torchButton;
    /** Field test item 4: torch off unless the officer turns it on; the web layer keeps the choice per session. */
    private boolean torchOn;
    private final List<Float> presets = new ArrayList<>();
    private float zoomMin = 1f, zoomMax = 1f, initialZoom = 1f, currentZoom = 1f;
    /**
     * Display rotation (Surface.ROTATION_*) the preview and analysis were bound for; -1 when
     * unbound. Field test 15/12/2026: binding kept the portrait viewport and target rotation after
     * the officer turned the phone, so landscape captures were cut to a portrait crop and saved
     * sideways. A change of rotation now binds again (rebindForRotation).
     */
    private int boundRotation = -1;
    private boolean zoomReady, multi = true, diagnostics, shutterRequested;
    private String patrolMode = "walking";
    /** State of the patrol area (field test 2026-12-08 item 2): the state format fix applies to every reading. */
    private volatile String areaState = "";
    /** 8 Dec item 4: what VIN opens on the "No plate read" alert (empty: no VIN button). */
    private String regoUrl = "", regoPackage = "";
    private android.app.AlertDialog noReadDialog;
    private int captures;

    // Diagnostics counters, reported every STATS_INTERVAL_MS while diagnostics are on.
    /** Frames, reads and OCR time in one shared window (field test item 5). */
    private final StatsWindow stats = new StatsWindow(SystemClock.elapsedRealtime());
    private int linesSeen, plateLines, frameWidth, frameHeight, cropWidth, cropHeight, ocrWidth, ocrHeight;
    private int outsideGuide, notPlate, variants;
    /** A reading similar to a capture within this time (since it was last seen) is the same vehicle. */
    /** Owner decision 2026-12-06: 10 s in both modes, restarted by each reading (as the web-layer dedup). */
    private static final long VARIANT_WINDOW_WALKING_MS = 10_000, VARIANT_WINDOW_VEHICLE_MS = 10_000;
    /** Owner decision 2026-12-06: OCR rate steps down as the phone heats up. */
    private final ThermalPacer pacer = new ThermalPacer();
    /** 17 Dec 2026: last plate-shaped line read (elapsedRealtime); walking with none for 10 s slows the camera. */
    private long lastPlateAt;
    /** Camera frame-rate cap now applied (0 none, -1 not yet applied to this binding) and its AE range. */
    private int appliedFpsCap = -1;
    private int[] fpsRange;
    private Runnable headroomPoll;
    private long hotHoursCheckedAt = Long.MIN_VALUE/2;
    /** Plate focus options, kept so the frame-rate range can be applied with them (one options set). */
    private MeteringRectangle focusRegion;
    private boolean focusContinuous, focusAf, focusAe;
    private Object thermalListener;
    /**
     * Owner decision 2026-12-06 (5 Dec field test: a walking patrol got 0 frames): if no frame
     * arrives within CAMERA_RETRY_MS of binding, or the camera closes with an error, bind once more.
     */
    private static final long CAMERA_RETRY_MS = 2_000;
    private int framesSinceBind;
    private boolean cameraRetried;
    private CameraStart cameraStart = new CameraStart();
    /** Each bind's own no-frames timer (PR #19 review): a rebind cancels the previous one. */
    private final android.os.Handler later = new android.os.Handler(android.os.Looper.getMainLooper());
    /** 1.6.0 real-time alerts: the banner, the brief confirmation, and the camera screen hidden for a result screen. */
    private LinearLayout alertCard, confirmCard;
    private Button shutterButton;
    /** Kerb-sign red (--pw-sign-red), never the Code 1 red. */
    private static final int SIGN_RED = 0xFFBA2A26;
    private TextView signStrip;
    /** The make now on a car's record, one at a time (owner 28/12/2026). */
    private TextView makeStrip;
    private final Runnable makeTimeout = this::hideMake;
    private ToneGenerator alarmTone;
    private volatile boolean panelHidden;
    private Runnable confirmTimeout;
    private final List<Runnable> alarmBeats = new ArrayList<>();
    /** Alarm volume before the officer's alert volume was applied; -1 when not overridden. */
    private int savedAlarmVolume = -1;
    private Runnable alarmRestore;
    private Runnable frameCheck;

    /* ───────────── Lifecycle ───────────── */

    @PluginMethod public void permissionHealth(PluginCall call) {
        JSObject result = new JSObject();
        boolean precise = isPermissionGranted(android.Manifest.permission.ACCESS_FINE_LOCATION);
        result.put("camera", isPermissionGranted(android.Manifest.permission.CAMERA));
        result.put("location", precise || isPermissionGranted(android.Manifest.permission.ACCESS_COARSE_LOCATION));
        result.put("preciseLocation", precise);
        // WS3 3.5 (OQ34-2): alerts need notifications; "Manage app if unused" (Android 11+) would
        // remove permissions and stop the app after months unused. "off" means the app is exempt.
        result.put("notifications", androidx.core.app.NotificationManagerCompat.from(getContext()).areNotificationsEnabled());
        result.put("alarmsBlockedByDnd", alarmsBlockedByDnd());
        result.put("unusedAppRestrictions", Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                ? (getContext().getPackageManager().isAutoRevokeWhitelisted() ? "off" : "on")
                : "unavailable");
        call.resolve(result);
    }

    /**
     * Do Not Disturb set to block alarms (total silence, or alarms not allowed): then the alarm
     * channel is muted. Android 15+ does not let an app lift the officer's Do Not Disturb
     * (apps targeting API 35+ only add their own rules, and the strictest wins), so this is shown
     * in Settings → Device and at patrol start for the officer to allow alarms.
     */
    private boolean alarmsBlockedByDnd() {
        try {
            android.app.NotificationManager nm = (android.app.NotificationManager) getContext().getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm==null) return false;
            int f = nm.getCurrentInterruptionFilter();
            if (f==android.app.NotificationManager.INTERRUPTION_FILTER_NONE) return true;
            if (f!=android.app.NotificationManager.INTERRUPTION_FILTER_PRIORITY) return false;
            android.app.NotificationManager.Policy policy = Build.VERSION.SDK_INT>=30 ? nm.getConsolidatedNotificationPolicy() : nm.getNotificationPolicy();
            return policy!=null && (policy.priorityCategories & android.app.NotificationManager.Policy.PRIORITY_CATEGORY_ALARMS)==0;
        } catch (RuntimeException e) { return false; }
    }

    @PluginMethod public void openDndSettings(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            android.content.Intent intent = new android.content.Intent("android.settings.ZEN_MODE_SETTINGS");
            try { getActivity().startActivity(intent); }
            catch (RuntimeException e) { getActivity().startActivity(new android.content.Intent(android.provider.Settings.ACTION_SOUND_SETTINGS)); }
            call.resolve();
        });
    }

    /**
     * In-app alarms outside the banner (hot-list match, Code 1, segment alarm, warnings, the volume
     * preview): the same alarm channel and officer volume as the banner, with or without a patrol.
     */
    @PluginMethod public void alarm(PluginCall call) {
        boolean hot = !"warn".equals(call.getString("kind"));
        int volume = Math.max(0, Math.min(100, call.getInt("volume", 80)));
        boolean vibrate = Boolean.TRUE.equals(call.getBoolean("vibrate", true));
        getActivity().runOnUiThread(() -> {
            if (volume>0) playAlarm(hot, volume);
            if (vibrate) vibrate(hot ? new long[]{0,500,150,500,150,800} : new long[]{0,200,100,200});
            call.resolve();
        });
    }

    private boolean isPermissionGranted(String permission) {
        return ContextCompat.checkSelfPermission(getContext(), permission)
                == android.content.pm.PackageManager.PERMISSION_GRANTED;
    }

    /** The hot lists changed during a patrol. */
    @PluginMethod public void setHotPlates(PluginCall call) {
        getActivity().runOnUiThread(() -> { setHotPlates(call.getArray("plates")); call.resolve(); });
    }

    private void setHotPlates(JSArray plates) {
        List<String> all = new ArrayList<>();
        if (plates!=null) for (int i=0;i<plates.length();i++) all.add(plates.optString(i,""));
        hotPlates.set(all);
    }

    @PluginMethod public void openAppSettings(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            android.content.Intent intent = new android.content.Intent(android.provider.Settings.ACTION_APPLICATION_DETAILS_SETTINGS);
            intent.setData(android.net.Uri.fromParts("package", getContext().getPackageName(), null));
            getActivity().startActivity(intent);
            call.resolve();
        });
    }

    @PluginMethod public void start(PluginCall call) {
        // CameraX needs the runtime permission; the WebView camera normally obtains it first,
        // but fail clearly rather than with an opaque bind error if it was revoked.
        if (ContextCompat.checkSelfPermission(getContext(), android.Manifest.permission.CAMERA)
                != android.content.pm.PackageManager.PERMISSION_GRANTED) {
            call.reject("Camera permission is required for patrol mode. Allow it in Android settings.");
            return;
        }
        getActivity().runOnUiThread(() -> {
            if (panel != null) { call.reject("Patrol already active"); return; }
            patrolMode = "vehicle".equals(call.getString("mode")) ? "vehicle" : "walking";
            boolean vehicle = "vehicle".equals(patrolMode);
            multi = !"single".equals(call.getString("captureMode","multi"));
            diagnostics = Boolean.TRUE.equals(call.getBoolean("diagnostics",false));
            areaState = call.getString("state","");
            setHotPlates(call.getArray("hotPlates"));
            hotPlates.reset();
            JSObject rego = call.getObject("regoCheck");
            regoUrl = rego!=null ? rego.getString("url","") : "";
            regoPackage = rego!=null ? rego.getString("androidPackage","") : "";
            torchOn = Boolean.TRUE.equals(call.getBoolean("torch",false));
            initialZoom = call.getDouble("zoom",1.0).floatValue();
            presets.clear();
            JSArray requested = call.getArray("presets");
            if (requested != null) for (int i=0;i<requested.length();i++) presets.add((float)requested.optDouble(i,1));
            if (presets.isEmpty()) presets.addAll(Arrays.asList(1f,1.75f,3.5f,5f));
            Collections.sort(presets);
            captures = 0;
            explainerClosed.clear();
            resetStats();
            session = UUID.randomUUID().toString();
            String current = session;
            try {
                reader = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
                tone = new ToneGenerator(AudioManager.STREAM_NOTIFICATION,70);
                buildScreen(Boolean.TRUE.equals(call.getBoolean("sos", false)));
                getActivity().addContentView(panel,new ViewGroup.LayoutParams(-1,-1));
                // Field diagnostics 20 Dec 2026: the WebView camera's screen wake lock ends when it
                // hands the camera over, so the screen timed out ~30 s in and stopped the patrol for
                // 85 s. Keep it on while the patrol screen is open; finish() clears it.
                getActivity().getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
                lifecycle.reset();
                ViewCompat.requestApplyInsets(panel);
                // Android Back (button or gesture) leaves patrol, same as the Exit button.
                backCallback = new OnBackPressedCallback(true) {
                    @Override public void handleOnBackPressed() { finish(); }
                };
                getActivity().getOnBackPressedDispatcher().addCallback(getActivity(),backCallback);
                watchThermal();
                cameraRetried = false; cameraStart = new CameraStart();
                var future = ProcessCameraProvider.getInstance(getContext());
                var main = ContextCompat.getMainExecutor(getContext());
                future.addListener(() -> {
                    if (!current.equals(session)) {call.reject("Patrol ended");return;}
                    try {
                        provider = future.get();
                    } catch(Exception e) {finish();call.reject("Camera unavailable",e);return;}
                    // Field test 2026-12-07 6.2: bind only once the WebView has released its
                    // camera (the system reports every camera free), or after CAMERA_RELEASE_WAIT_MS;
                    // the retry below stays as the backstop.
                    whenCameraReleased(current,() -> {
                        if (!current.equals(session)) {call.reject("Patrol ended");return;}
                        try {
                            bindCamera(current,vehicle);
                            call.resolve();
                        } catch(Exception e) {finish();call.reject("Camera unavailable",e);}
                    });
                },main);
            } catch(Exception e) {finish();call.reject("Patrol failed",e);}
        });
    }

    /** The longest the bind waits for the WebView to release the camera. */
    private static final long CAMERA_RELEASE_WAIT_MS = 1_500;

    /**
     * Run `then` once every camera is free: the camera service calls onCameraAvailable at once for a
     * free camera, and again when its last user (the WebView) closes it. Gives up waiting after
     * CAMERA_RELEASE_WAIT_MS and runs it anyway; reports the wait, and any camera still open, as a
     * `camera` event.
     */
    private void whenCameraReleased(String current,Runnable then) {
        android.hardware.camera2.CameraManager manager = (android.hardware.camera2.CameraManager) getContext().getSystemService(Context.CAMERA_SERVICE);
        List<String> ids;
        try { ids = Arrays.asList(manager.getCameraIdList()); } catch(Exception e) { ids = Collections.emptyList(); }
        if (ids.isEmpty()) { then.run(); return; }
        final CameraStart.Release release = new CameraStart.Release(ids);
        final long t0 = SystemClock.elapsedRealtime();
        final boolean[] done = {false};
        final android.hardware.camera2.CameraManager.AvailabilityCallback[] cb = {null};
        java.util.function.Consumer<Boolean> finishWait = released -> {
            if (done[0]) return;
            done[0] = true;
            try { manager.unregisterAvailabilityCallback(cb[0]); } catch(Exception ignored) {}
            JSObject e = new JSObject();
            e.put("released",released); e.put("waitMs",SystemClock.elapsedRealtime()-t0);
            if (!released) e.put("stillOpen",String.join(",",release.busy()));
            notifyListeners("camera",e);
            if (current.equals(session)) then.run();
        };
        cb[0] = new android.hardware.camera2.CameraManager.AvailabilityCallback() {
            @Override public void onCameraAvailable(String id) { if (release.available(id)) finishWait.accept(true); }
            @Override public void onCameraUnavailable(String id) { release.unavailable(id); }
        };
        manager.registerAvailabilityCallback(cb[0],later);
        later.postDelayed(() -> finishWait.accept(false),CAMERA_RELEASE_WAIT_MS);
    }

    /** The display's rotation now (Surface.ROTATION_*). */
    private int displayRotation() {
        return panel!=null && panel.getDisplay()!=null ? panel.getDisplay().getRotation() : Surface.ROTATION_0;
    }

    /** Bind preview and analysis to the back camera, then watch for frames (camera retry). */
    private void bindCamera(String current,boolean vehicle) {
        var main = ContextCompat.getMainExecutor(getContext());
        if (camera!=null) {
            camera.getCameraInfo().getZoomState().removeObservers(getActivity());
            camera.getCameraInfo().getCameraState().removeObservers(getActivity());
        }
        provider.unbindAll();
        framesSinceBind = 0;
        // Both use cases for the display's rotation now: frames are upright as the officer holds
        // the phone, and the viewport crop matches the preview in portrait and landscape.
        int rotation = displayRotation();
        boundRotation = rotation;
        feed = new Preview.Builder().setTargetRotation(rotation).build();
        feed.setSurfaceProvider(((PreviewView)panel.getChildAt(0)).getSurfaceProvider());
        // Field test item 2: the legacy target resolution let CameraX pick a square
        // 2736x2736 buffer. Ask for the camera's own 16:9 stream (2560x1440, as the
        // scan camera uses) and never a padded or upscaled size.
        ResolutionSelector native169 = new ResolutionSelector.Builder()
            .setAspectRatioStrategy(AspectRatioStrategy.RATIO_16_9_FALLBACK_AUTO_STRATEGY)
            .setResolutionStrategy(new ResolutionStrategy(new Size(2560,1440),ResolutionStrategy.FALLBACK_RULE_CLOSEST_LOWER_THEN_HIGHER))
            .build();
        analysis = new ImageAnalysis.Builder().setResolutionSelector(native169).setTargetRotation(rotation)
            .setBackpressureStrategy(ImageAnalysis.STRATEGY_KEEP_ONLY_LATEST).build();
        analysis.setAnalyzer(main,frame -> analyze(frame,current,vehicle));
        // One ViewPort for both use cases: each analysis frame then carries a crop
        // rect matching what the preview shows. Without it the square analysis frame
        // saw well beyond the screen edges and read sign text the officer never saw.
        UseCaseGroup group = new UseCaseGroup.Builder().setViewPort(viewPort())
            .addUseCase(feed).addUseCase(analysis).build();
        camera = provider.bindToLifecycle(getActivity(),CameraSelector.DEFAULT_BACK_CAMERA,group);
        zoomReady = false;
        boolean flash = camera.getCameraInfo().hasFlashUnit();
        if (!flash) torchOn = false;
        if (torchButton!=null) torchButton.setVisibility(flash ? View.VISIBLE : View.GONE);
        if (flash) camera.getCameraControl().enableTorch(torchOn);
        showTorch();
        camera.getCameraInfo().getZoomState().observe(getActivity(),this::onZoomState);
        // A new binding starts at the camera's own frame rate, with a fresh 10 s before idle.
        appliedFpsCap = -1; fpsRange = null; focusRegion = null; hotHoursCheckedAt = Long.MIN_VALUE/2;
        lastPlateAt = SystemClock.elapsedRealtime();
        applyPlateFocus();
        updateFrameRate();
        // Closed with an error: wait for the cameras to close, or retry once (CameraStart).
        camera.getCameraInfo().getCameraState().observe(getActivity(),state -> {
            if (state.getError()==null || !current.equals(session)) return;
            String reason = "error "+state.getError().getCode();
            switch (cameraStart.onError(state.getError().getCode(),framesSinceBind>0)) {
                case WAIT: waitForCamera(current,vehicle,reason); break;
                case RETRY: retryCamera(current,vehicle,reason); break;
                default: break;
            }
        });
        if (frameCheck!=null) later.removeCallbacks(frameCheck);
        frameCheck = () -> {
            if (current.equals(session) && framesSinceBind==0) retryCamera(current,vehicle,"no frames");
        };
        later.postDelayed(frameCheck,CAMERA_RETRY_MS);
    }

    /**
     * The officer turned the phone during a patrol: bind preview and analysis again for the new
     * rotation, keeping the zoom. Reported as a `camera` event (rotated, from and to in degrees).
     */
    private void rebindForRotation() {
        String current = session;
        int to = displayRotation();
        if (current==null || provider==null || camera==null || boundRotation<0 || to==boundRotation) return;
        ZoomState zoom = camera.getCameraInfo().getZoomState().getValue();
        if (zoom!=null) initialZoom = zoom.getZoomRatio();
        int from = boundRotation;
        boolean vehicle = "vehicle".equals(patrolMode);
        try {
            bindCamera(current,vehicle);
        } catch(Exception ex) {
            retryCamera(current,vehicle,"rotation");
            return;
        }
        // Frame and crop sizes are measured again for the stats window.
        frameWidth = frameHeight = cropWidth = cropHeight = ocrWidth = ocrHeight = 0;
        JSObject e = new JSObject();
        e.put("rotated",true); e.put("fromRotation",from*90); e.put("toRotation",to*90);
        notifyListeners("camera",e);
    }

    /** Another camera is still open: bind again once it closes, unless CameraX recovered meanwhile. */
    private void waitForCamera(String current,boolean vehicle,String reason) {
        JSObject e = new JSObject();
        e.put("waiting",true); e.put("reason",reason);
        notifyListeners("camera",e);
        whenCameraReleased(current,() -> {
            cameraStart.waited();
            if (!current.equals(session) || provider==null || framesSinceBind>0) return;
            try { bindCamera(current,vehicle); }
            catch(Exception ex) { retryCamera(current,vehicle,reason); }
        });
    }

    /** One retry per patrol; a second failure ends the patrol so the officer is not left on a dead screen. */
    private void retryCamera(String current,boolean vehicle,String reason) {
        if (!current.equals(session) || provider==null) return;
        if (cameraRetried) {
            // After the retry only the frame check decides: CameraX may still recover from an error.
            if ("no frames".equals(reason) && framesSinceBind==0) { toast("Camera unavailable. Patrol ended."); finish(); }
            return;
        }
        cameraRetried = true;
        JSObject e = new JSObject();
        e.put("retry",true); e.put("reason",reason);
        notifyListeners("camera",e);
        try { bindCamera(current,vehicle); }
        catch(Exception ex) { toast("Camera unavailable. Patrol ended."); finish(); }
    }

    private void toast(String text) {
        android.widget.Toast.makeText(getContext(),text,android.widget.Toast.LENGTH_LONG).show();
    }

    /** Thermal status drives the OCR pace and the heat indicator (API 29+; older phones: no cap). */
    private void watchThermal() {
        if (Build.VERSION.SDK_INT<29) return;
        PowerManager pm = (PowerManager)getContext().getSystemService(Context.POWER_SERVICE);
        pacer.thermal(pm.getCurrentThermalStatus());
        PowerManager.OnThermalStatusChangedListener l = status -> {
            boolean wasHot = pacer.hot();
            pacer.thermal(status);
            heatChanged(wasHot);
        };
        pm.addThermalStatusListener(ContextCompat.getMainExecutor(getContext()),l);
        thermalListener = l;
        // API 30+: the headroom forecast lets the patrol slow down before the phone throttles.
        // Android returns NaN when asked more than about once a second; every 10 s is plenty.
        if (Build.VERSION.SDK_INT>=30) {
            headroomPoll = new Runnable() {
                @Override public void run() {
                    if (session==null || headroomPoll!=this) return;
                    boolean wasHot = pacer.hot();
                    if (Build.VERSION.SDK_INT>=30) pacer.headroom(pm.getThermalHeadroom(HEADROOM_FORECAST_S));
                    heatChanged(wasHot);
                    later.postDelayed(this,HEADROOM_POLL_MS);
                }
            };
            headroomPoll.run();
        }
    }

    private static final int HEADROOM_FORECAST_S = 30;
    private static final long HEADROOM_POLL_MS = 10_000;

    /** The heat level may have moved: heat indicator and camera frame rate follow it. */
    private void heatChanged(boolean wasHot) {
        if (wasHot!=pacer.hot()) showStatus();
        updateFrameRate();
    }

    private void unwatchThermal() {
        if (headroomPoll!=null) { later.removeCallbacks(headroomPoll); headroomPoll = null; }
        if (Build.VERSION.SDK_INT<29 || thermalListener==null) return;
        PowerManager pm = (PowerManager)getContext().getSystemService(Context.POWER_SERVICE);
        pm.removeThermalStatusListener((PowerManager.OnThermalStatusChangedListener)thermalListener);
        thermalListener = null;
    }

    @PluginMethod public void stop(PluginCall call) {getActivity().runOnUiThread(() -> {finish();call.resolve();});}

    private void finish() {
        if(panel==null)return;
        session=null;
        getActivity().getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        lifecycle.reset();
        BackgroundSamples.patrolCamera=false;
        if(noReadDialog!=null){noReadDialog.dismiss();noReadDialog=null;}
        stopAlarm();
        if(confirmTimeout!=null){later.removeCallbacks(confirmTimeout);confirmTimeout=null;}
        alertCard=null;confirmCard=null;signStrip=null;hideMake();makeStrip=null;shutterButton=null;panelHidden=false;
        if(diagnostics) emitStats();
        if(backCallback!=null){backCallback.remove();backCallback=null;}
        unwatchThermal();
        if(frameCheck!=null){later.removeCallbacks(frameCheck);frameCheck=null;}
        if(camera!=null){camera.getCameraInfo().getZoomState().removeObservers(getActivity());camera.getCameraInfo().getCameraState().removeObservers(getActivity());}
        if(provider!=null)provider.unbindAll();
        boundRotation=-1;
        camera=null;feed=null;analysis=null;guide=null;flash=null;topBar=null;controls=null;sliderRow=null;slider=null;
        zoomLabel=null;status=null;zoomButton=null;modeButton=null;torchButton=null;explainer=null;explainerText=null;
        if(reader!=null)reader.close();
        if(tone!=null){tone.release();tone=null;}
        ((ViewGroup)panel.getParent()).removeView(panel);
        panel=null;lastSeen.clear();emitted.clear();recent.clear();hotPlates.reset();variantsReported.clear();pendingVariants.clear();
        // Before "finished": the review that follows decides on these counts.
        for(ReadVotes.Car car:votes.settle()) sendVotes(car);
        votes.clear();shutterRequested=false;
        badges.reset();
        notifyListeners("finished",new JSObject());
    }
    @Override protected void handleOnDestroy(){stopAlarm();finish();if(logos!=null){logos.close();logos=null;}}

    /** The app left the foreground during a patrol (screen locked, app switched, a call). */
    @Override protected void handleOnPause(){ if(panel!=null) emitLifecycle(lifecycle.pause(System.currentTimeMillis(),SystemClock.elapsedRealtime())); }
    @Override protected void handleOnResume(){ if(panel!=null) emitLifecycle(lifecycle.resume(System.currentTimeMillis(),SystemClock.elapsedRealtime())); }

    private void emitLifecycle(PatrolLifecycle.Event ev) {
        JSObject e = new JSObject();
        e.put("state",ev.state);
        e.put("at",ev.at);
        if (ev.pausedMs!=null) e.put("pausedMs",ev.pausedMs.longValue());
        // A pause is delivered to the WebView when it runs again; `at` keeps the real time.
        notifyListeners("lifecycle",e);
    }

    /* ───────────── Screen ───────────── */

    private float dp(float v) { return v*getContext().getResources().getDisplayMetrics().density; }

    private Button button(String text,String description) {
        Button b = new Button(getContext());
        b.setAllCaps(false);
        b.setText(text);
        b.setTextColor(Color.WHITE);
        b.setContentDescription(description);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(0xCC1F2937);
        bg.setStroke((int)dp(1),0x80FFFFFF);
        bg.setCornerRadius(dp(24));
        b.setBackground(bg);
        b.setMinHeight((int)dp(48));
        b.setMinWidth((int)dp(72));
        b.setPadding((int)dp(14),0,(int)dp(14),0);
        return b;
    }

    private void buildScreen(boolean showSos) {
        Context ctx = getContext();
        panel = new FrameLayout(ctx);
        BackgroundSamples.patrolCamera=true;
        panel.setBackgroundColor(Color.BLACK);
        panel.addView(new PreviewView(ctx)); // child 0: camera feed

        // Plate guide: same 3:1 box as the scan screen. Focus and exposure are measured inside it.
        guide = new View(ctx);
        GradientDrawable border = new GradientDrawable();
        border.setStroke((int)dp(3),Color.parseColor("#4FD1C5"));
        border.setCornerRadius(dp(12));
        guide.setBackground(border);
        guide.setContentDescription("Plate capture area");
        panel.addView(guide,new FrameLayout.LayoutParams(0,0,Gravity.CENTER));
        var metrics = ctx.getResources().getDisplayMetrics();
        fitGuide(metrics.widthPixels,metrics.heightPixels);

        // Capture confirmation: a brief white flash over the feed.
        flash = new View(ctx);
        flash.setBackgroundColor(Color.WHITE);
        flash.setAlpha(0f);
        flash.setClickable(false);
        panel.addView(flash,new FrameLayout.LayoutParams(-1,-1));

        // Top bar: Exit, title, capture count and diagnostics indicator.
        topBar = new LinearLayout(ctx);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        topBar.setBackgroundColor(0x99000000);
        Button exit = button("✕  Exit","Exit patrol and review captures");
        exit.setOnClickListener(v -> finish());
        topBar.addView(exit,new LinearLayout.LayoutParams(-2,-2));
        status = new TextView(ctx);
        status.setTextColor(Color.WHITE);
        status.setTextSize(15);
        status.setPadding((int)dp(12),0,0,0);
        topBar.addView(status,new LinearLayout.LayoutParams(0,-2,1f));
        // Shown once the bound camera reports a flash unit.
        torchButton = button("Torch","Torch. Tap to turn the torch on or off.");
        torchButton.setVisibility(View.GONE);
        torchButton.setOnClickListener(v -> toggleTorch());
        LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(-2,-2);
        tp.setMargins(0,0,(int)dp(8),0);
        topBar.addView(torchButton,tp);
        if (showSos) {
            Button sos = button("SOS", "Raise Code 1");
            sos.setBackgroundTintList(android.content.res.ColorStateList.valueOf(0xFFDC2626));
            sos.setOnClickListener(v -> {
                notifyListeners("sos", new JSObject());
                finish();
            });
            topBar.addView(sos, new LinearLayout.LayoutParams(-2, -2));
        }
        // The red sign in force (Clearway, No Stopping, No Parking), under the top bar (owner 27/12/2026).
        signStrip = new TextView(ctx);
        signStrip.setTextColor(Color.WHITE);
        signStrip.setTextSize(17);
        signStrip.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        signStrip.setBackgroundColor(SIGN_RED);
        signStrip.setPadding((int)dp(14),(int)dp(8),(int)dp(14),(int)dp(8));
        signStrip.setVisibility(View.GONE);
        makeStrip = new TextView(ctx);
        makeStrip.setTextColor(Color.WHITE);
        makeStrip.setTextSize(17);
        makeStrip.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        makeStrip.setBackgroundColor(0xE61F2937);
        makeStrip.setPadding((int)dp(14),(int)dp(8),(int)dp(14),(int)dp(8));
        makeStrip.setVisibility(View.GONE);
        LinearLayout top = new LinearLayout(ctx);
        top.setOrientation(LinearLayout.VERTICAL);
        top.addView(topBar,new LinearLayout.LayoutParams(-1,-2));
        top.addView(signStrip,new LinearLayout.LayoutParams(-1,-2));
        top.addView(makeStrip,new LinearLayout.LayoutParams(-1,-2));
        panel.addView(top,new FrameLayout.LayoutParams(-1,-2,Gravity.TOP));

        // Bottom controls: optional zoom slider, then zoom | shutter | capture mode.
        controls = new LinearLayout(ctx);
        controls.setOrientation(LinearLayout.VERTICAL);
        controls.setBackgroundColor(0x99000000);

        explainer = new LinearLayout(ctx);
        explainer.setGravity(Gravity.CENTER_VERTICAL);
        explainer.setBackgroundColor(0xFF1F2937);
        explainer.setPadding((int)dp(12),(int)dp(4),(int)dp(4),(int)dp(4));
        explainerText = new TextView(ctx);
        explainerText.setTextColor(Color.WHITE);
        explainerText.setTextSize(14);
        explainer.addView(explainerText,new LinearLayout.LayoutParams(0,-2,1f));
        Button never = button("Don't show again","Do not show this capture-mode explanation again");
        never.setOnClickListener(v -> {
            getContext().getSharedPreferences(ModeExplainer.PREFS,Context.MODE_PRIVATE).edit().putBoolean(ModeExplainer.prefKey(multi),true).apply();
            showExplainer();
        });
        explainer.addView(never,new LinearLayout.LayoutParams(-2,-2));
        Button ok = button("OK","Close the capture-mode explanation");
        ok.setOnClickListener(v -> { explainerClosed.add(multi); showExplainer(); });
        explainer.addView(ok,new LinearLayout.LayoutParams(-2,-2));
        controls.addView(explainer,new LinearLayout.LayoutParams(-1,-2));

        sliderRow = new LinearLayout(ctx);
        sliderRow.setGravity(Gravity.CENTER_VERTICAL);
        sliderRow.setVisibility(View.GONE);
        zoomLabel = new TextView(ctx);
        zoomLabel.setTextColor(Color.WHITE);
        zoomLabel.setMinWidth((int)dp(56));
        slider = new SeekBar(ctx);
        slider.setMax(SLIDER_STEPS);
        slider.setContentDescription("Zoom");
        slider.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener() {
            @Override public void onProgressChanged(SeekBar s,int p,boolean fromUser) { if (fromUser) setZoom(progressToZoom(p),false); }
            @Override public void onStartTrackingTouch(SeekBar s) {}
            @Override public void onStopTrackingTouch(SeekBar s) { setZoom(progressToZoom(s.getProgress()),true); }
        });
        sliderRow.addView(zoomLabel,new LinearLayout.LayoutParams(-2,-2));
        sliderRow.addView(slider,new LinearLayout.LayoutParams(0,-2,1f));
        controls.addView(sliderRow,new LinearLayout.LayoutParams(-1,(int)dp(48)));

        LinearLayout row = new LinearLayout(ctx);
        row.setGravity(Gravity.CENTER_VERTICAL);
        zoomButton = button("1×","Zoom. Tap for the next zoom step, long-press for a custom zoom.");
        zoomButton.setOnClickListener(v -> { sliderRow.setVisibility(View.GONE); setZoom(nextPreset(currentZoom),true); });
        zoomButton.setOnLongClickListener(v -> {
            sliderRow.setVisibility(sliderRow.getVisibility()==View.VISIBLE ? View.GONE : View.VISIBLE);
            return true; // consumes the press so the zoom does not also step
        });
        row.addView(zoomButton,new LinearLayout.LayoutParams(0,-2,1f));

        Button shutter = new Button(ctx);
        shutter.setContentDescription("Capture number plate");
        GradientDrawable ring = new GradientDrawable();
        ring.setShape(GradientDrawable.OVAL);
        ring.setColor(Color.WHITE);
        ring.setStroke((int)dp(5),0xFF9CA3AF);
        shutter.setBackground(ring);
        shutter.setOnClickListener(v -> { shutterRequested = true; lastPlateAt = SystemClock.elapsedRealtime(); });
        shutterButton = shutter;
        LinearLayout.LayoutParams sp = new LinearLayout.LayoutParams((int)dp(76),(int)dp(76));
        sp.setMargins((int)dp(16),0,(int)dp(16),0);
        row.addView(shutter,sp);

        modeButton = button("","Capture mode. Tap to switch between Multi and Single.");
        modeButton.setOnClickListener(v -> { multi = !multi; for (ReadVotes.Car car:votes.settle()) sendVotes(car); emitted.clear(); lastSeen.clear(); recent.clear(); hotPlates.reset(); variantsReported.clear(); votes.clear(); badges.reset(); showStatus(); });
        row.addView(modeButton,new LinearLayout.LayoutParams(0,-2,1f));
        controls.addView(row,new LinearLayout.LayoutParams(-1,-2));
        panel.addView(controls,new FrameLayout.LayoutParams(-1,-2,Gravity.BOTTOM));

        // Capacitor draws edge to edge and only pads the web page. Keep these controls clear of
        // the status bar, the navigation bar and any display cutout.
        ViewCompat.setOnApplyWindowInsetsListener(panel,(v,insets) -> {
            Insets bars = insets.getInsets(WindowInsetsCompat.Type.systemBars()|WindowInsetsCompat.Type.displayCutout());
            int pad = (int)dp(8);
            topBar.setPadding(bars.left+pad,bars.top+pad,bars.right+pad,pad);
            controls.setPadding(bars.left+pad,pad,bars.right+pad,bars.bottom+pad);
            return insets;
        });
        // Rotation keeps this activity (configChanges), so re-fit the guide and the focus region,
        // and bind the camera again for the new rotation once the layout has settled.
        panel.addOnLayoutChangeListener((v,l,t,r,b,ol,ot,or,ob) -> {
            if (r-l!=or-ol || b-t!=ob-ot) { fitGuide(r-l,b-t); applyPlateFocus(); }
            if (boundRotation>=0 && displayRotation()!=boundRotation) panel.post(this::rebindForRotation);
        });
        showStatus();
    }

    /** The officer's torch button: switch, then report what the camera says it is now. */
    private void toggleTorch() {
        if (camera==null) return;
        boolean requested = !torchOn;
        Camera bound = camera;
        var future = bound.getCameraControl().enableTorch(requested);
        future.addListener(() -> {
            boolean ok;
            try { future.get(); ok = true; } catch (Exception e) { ok = false; }
            Integer state = bound.getCameraInfo().getTorchState().getValue();
            torchOn = ok ? requested : state!=null && state==TorchState.ON;
            showTorch();
            JSObject e = new JSObject();
            e.put("requested",requested); e.put("on",torchOn);
            notifyListeners("torch",e);
        },ContextCompat.getMainExecutor(getContext()));
    }

    private void showTorch() {
        if (torchButton==null) return;
        torchButton.setText(torchOn ? "Torch on" : "Torch");
        torchButton.setTextColor(torchOn ? Color.parseColor("#4FD1C5") : Color.WHITE);
    }

    /** The card for the current mode, unless closed this patrol or hidden for good. */
    private void showExplainer() {
        if (explainer==null) return;
        boolean hidden = explainerClosed.contains(multi)
            || getContext().getSharedPreferences(ModeExplainer.PREFS,Context.MODE_PRIVATE).getBoolean(ModeExplainer.prefKey(multi),false);
        explainerText.setText(ModeExplainer.text(multi));
        explainer.setVisibility(hidden ? View.GONE : View.VISIBLE);
    }

    private void showStatus() {
        if (status==null) return;
        showExplainer();
        String title = "vehicle".equals(patrolMode) ? "Vehicle patrol" : "Walking patrol";
        // Owner decision 2026-12-06: the officer sees when heat has slowed reading.
        status.setText(title+" · "+(multi ? "Multi" : "Single")+"\nCaptured "+captures+(pacer.hot() ? "   \uD83C\uDF21 Hot · reading slower" : "")+(diagnostics ? "   ● DIAG" : ""));
        modeButton.setText(multi ? "Multi" : "Single");
    }

    /** Same 3:1 box as the scan screen: 82% of the width, at most 576 dp wide. */
    private void fitGuide(int width,int height) {
        if (guide==null || width<=0 || height<=0) return;
        int w = (int)Math.min(width*0.82f,dp(576));
        FrameLayout.LayoutParams p = (FrameLayout.LayoutParams)guide.getLayoutParams();
        p.width = w; p.height = w/3;
        guide.setLayoutParams(p);
        // The guide is centred (Gravity.CENTER) on the full-screen preview.
        guideNorm[0] = (width-w)/2f/width; guideNorm[2] = (width+w)/2f/width;
        guideNorm[1] = (height-w/3f)/2f/height; guideNorm[3] = (height+w/3f)/2f/height;
    }

    /** The preview's visible area (FILL_CENTER, like PreviewView), shared with the analysis use case. */
    private ViewPort viewPort() {
        PreviewView view = (PreviewView)panel.getChildAt(0);
        ViewPort port = view.getViewPort();
        if (port!=null) return port;
        // Not laid out yet: the panel fills the screen, so use the display size.
        var metrics = getContext().getResources().getDisplayMetrics();
        int rotation = panel.getDisplay()!=null ? panel.getDisplay().getRotation() : Surface.ROTATION_0;
        return new ViewPort.Builder(new Rational(metrics.widthPixels,metrics.heightPixels),rotation).build();
    }

    /** The part of the frame shown on screen, in upright image coordinates (as ML Kit reports boxes). */
    private static Rect visibleRect(ImageProxy frame,int rotation) {
        Rect c = frame.getCropRect();
        int w = frame.getWidth(), h = frame.getHeight();
        switch (rotation) {
            case 90: return new Rect(h-c.bottom,c.left,h-c.top,c.right);
            case 180: return new Rect(w-c.right,h-c.bottom,w-c.left,h-c.top);
            case 270: return new Rect(c.top,w-c.right,c.bottom,w-c.left);
            default: return new Rect(c);
        }
    }

    /** The plate guide in upright image coordinates, grown by the given fractions of its size. */
    private Rect guideRect(Rect visible,float growX,float growY) {
        float l = guideNorm[0], t = guideNorm[1], r = guideNorm[2], b = guideNorm[3];
        float gx = (r-l)*growX, gy = (b-t)*growY;
        return new Rect(
            visible.left+Math.round(Math.max(0f,l-gx)*visible.width()),
            visible.top+Math.round(Math.max(0f,t-gy)*visible.height()),
            visible.left+Math.round(Math.min(1f,r+gx)*visible.width()),
            visible.top+Math.round(Math.min(1f,b+gy)*visible.height()));
    }

    private static Rect shifted(Rect r,int dx,int dy) { Rect s = new Rect(r); s.offset(dx,dy); return s; }

    /**
     * The guide box `upright` (upright frame pixels) cut from the camera buffer at its native
     * resolution, as an NV21 image for ML Kit (no RGB conversion of the whole frame, no scaling).
     * Sets `read` to the part actually cut, in upright frame pixels. Null when it cannot be cut.
     */
    @androidx.camera.core.ExperimentalGetImage
    private static InputImage guideImage(ImageProxy frame,int rotation,Rect upright,Rect read) {
        Image img = frame.getImage();
        if (img==null || frame.getFormat()!=android.graphics.ImageFormat.YUV_420_888) return null;
        int w = frame.getWidth(), h = frame.getHeight();
        int[] b = FrameGeometry.clip(FrameGeometry.toBuffer(new int[]{upright.left,upright.top,upright.right,upright.bottom},w,h,rotation),w,h);
        if (b==null) return null;
        // Even edges: chroma is subsampled 2x2.
        int left = b[0]&~1, top = b[1]&~1, cw = (b[2]-left)&~1, ch = (b[3]-top)&~1;
        if (cw<16 || ch<16) return null;
        try {
            Image.Plane[] p = img.getPlanes();
            byte[] out = new byte[cw*ch*3/2];
            ByteBuffer y = p[0].getBuffer();
            int yRow = p[0].getRowStride(), yPix = p[0].getPixelStride(), o = 0;
            for (int r=0;r<ch;r++) {
                int base = (top+r)*yRow+left*yPix;
                if (yPix==1) { ByteBuffer d = y.duplicate(); d.position(base); d.get(out,o,cw); o += cw; }
                else for (int c=0;c<cw;c++) out[o++] = y.get(base+c*yPix);
            }
            ByteBuffer u = p[1].getBuffer(), v = p[2].getBuffer();
            int uRow = p[1].getRowStride(), uPix = p[1].getPixelStride(), vRow = p[2].getRowStride(), vPix = p[2].getPixelStride();
            for (int r=0;r<ch/2;r++) for (int c=0;c<cw/2;c++) {
                int row = top/2+r, col = left/2+c;
                out[o++] = v.get(row*vRow+col*vPix);
                out[o++] = u.get(row*uRow+col*uPix);
            }
            int[] cut = FrameGeometry.toUpright(new int[]{left,top,left+cw,top+ch},w,h,rotation);
            read.set(cut[0],cut[1],cut[2],cut[3]);
            return InputImage.fromByteArray(out,cw,ch,rotation,InputImage.IMAGE_FORMAT_NV21);
        } catch (RuntimeException e) {
            return null;
        }
    }

    private void confirmCapture() {
        captures++;
        showStatus();
        if (flash!=null) {
            flash.animate().cancel();
            flash.setAlpha(0.85f);
            flash.animate().alpha(0f).setDuration(220).start();
        }
        if (panel!=null) panel.performHapticFeedback(Build.VERSION.SDK_INT>=30 ? HapticFeedbackConstants.CONFIRM : HapticFeedbackConstants.VIRTUAL_KEY);
    }

    /* ───────────── Recognition ───────────── */

    /** Plate characters of a line, without a state code printed beside them (VIC 1AB 2CD). */
    private static String plateText(Text.Line line) {
        return PlateRules.plateCharacters(line.getText());
    }

    /** The line as read, for the record (the officer can audit what clean-up removed). */
    private static String rawText(Text.Line line) {
        return line.getText().toUpperCase(Locale.ROOT).trim();
    }

    /**
     * State of registration printed on the plate: see stateNearPlate in src/lib/vehicleRead.ts
     * (lines beside, above or below the plate within its width; the plate line itself counts).
     */
    private static String stateNear(Text result,Rect plate) {
        if (result==null || plate==null) return "";
        int w = plate.width(), h = plate.height();
        for (Text.TextBlock block:result.getTextBlocks()) for (Text.Line line:block.getLines()) {
            Rect b = line.getBoundingBox();
            if (b==null) continue;
            float cx = b.exactCenterX(), cy = b.exactCenterY();
            if (cx<plate.left-w*0.5f || cx>plate.left+w*1.5f || cy<plate.top-h*1.5f || cy>plate.top+h*2.5f) continue;
            String s = PlateRules.state(line.getText());
            if (!s.isEmpty()) return s;
        }
        return "";
    }

    private static boolean plateShaped(Text.Line line) {
        Rect box = line.getBoundingBox();
        if (box==null || !plateText(line).matches("[A-Z0-9]{2,8}")) return false;
        // Measured along the text, so a plate seen at an angle (tilted, or foreshortened when the
        // officer passes it) still counts; the axis-aligned box only when there are no corners.
        android.graphics.Point[] c = line.getCornerPoints();
        if (c!=null && c.length==4) {
            int[] xs = {c[0].x,c[1].x,c[2].x,c[3].x}, ys = {c[0].y,c[1].y,c[2].y,c[3].y};
            double a = FrameGeometry.orientedAspect(xs,ys);
            if (a>0) return a>=FrameGeometry.MIN_PLATE_ASPECT;
        }
        return box.width()>=FrameGeometry.MIN_PLATE_ASPECT*box.height();
    }

    /**
     * `frame`, `rotation`, `visible` and `box` (frame coordinates) save the variant's own frame, so
     * the review can show both readings side by side (field test item 8). Null frame: text only.
     */
    private boolean recentlyCaptured(String plate,long now,boolean vehicle,ImageProxy frame,int rotation,Rect visible,Rect box) {
        long window = vehicle ? VARIANT_WINDOW_VEHICLE_MS : VARIANT_WINDOW_WALKING_MS;
        // The same plate again belongs to its own capture, before any look-alike's.
        Long exact = recent.get(plate);
        if (exact!=null && now-exact<=window) { recent.put(plate,now); return true; }
        for (Map.Entry<String,Long> e:recent.entrySet()) {
            if (now-e.getValue()>window || !PlateRules.variant(e.getKey(),plate)) continue;
            e.setValue(now);
            if (!e.getKey().equals(plate) && variantsReported.add(e.getKey()+"|"+plate)) {
                variants++;
                JSObject event = new JSObject();
                event.put("plate",e.getKey()); event.put("variant",plate);
                JSObject saved = frame!=null ? saveFrame(frame,rotation,visible,box) : null;
                if (saved!=null) {
                    event.put("path",saved.getString("path"));
                    event.put("x",saved.getInteger("x")); event.put("y",saved.getInteger("y"));
                    event.put("width",saved.getInteger("width")); event.put("height",saved.getInteger("height"));
                }
                notifyListeners("variant",event);
            }
            return true;
        }
        return false;
    }

    /** The readings as read whose leading character was dropped, offered as variants of the capture. */
    private void reportAsRead(ReadVotes.Car car) {
        if (car.captured==null) return;
        for (String other:car.asRead) {
            if (other.equals(car.captured) || !variantsReported.add(car.captured+"|"+other)) continue;
            variants++;
            JSObject event = new JSObject();
            event.put("plate",car.captured); event.put("variant",other);
            notifyListeners("variant",event);
        }
    }

    /** Phase 02b: a captured car's reading counts to the web layer ("votes" event), when due. */
    private void reportVotes(ReadVotes.Car car,long now) {
        if (votes.reportDue(car,now,VOTE_REPORT_GAP_MS)) sendVotes(car);
    }

    private void sendVotes(ReadVotes.Car car) {
        JSObject event = new JSObject();
        event.put("plate",car.captured);
        event.put("car",car.id);
        event.put("leader",car.leader());
        event.put("frames",car.frames());
        JSObject counts = new JSObject();
        for (Map.Entry<String,Integer> c:car.votes().entrySet()) counts.put(c.getKey(),c.getValue());
        event.put("votes",counts);
        JSArray tails = new JSArray();
        for (Map.Entry<Integer,double[]> t:car.tails(car.captured.length()).entrySet()) {
            JSObject one = new JSObject();
            one.put("at",t.getKey()); one.put("frames",t.getValue().length);
            one.put("score",Math.round(QTail.middle(t.getValue())*1000)/1000.0);
            tails.put(one);
        }
        if (tails.length()>0) event.put("tails",tails);
        notifyListeners("votes",event);
    }

    /**
     * Silent Q tail check (QTail, owner 26/12/2026): measure each O, 0, Q and D of this frame's plate.
     * Logged only, with diagnostics on; a failure never affects the read.
     */
    private static void measureTails(ImageProxy frame,int rotation,Text.Line line,Rect read,String plate,ReadVotes.Car car) {
        try {
            Image img = frame.getImage();
            if (img==null || frame.getFormat()!=android.graphics.ImageFormat.YUV_420_888) return;
            StringBuilder text = new StringBuilder();
            java.util.List<Rect> boxes = new java.util.ArrayList<>();
            for (Text.Element element:line.getElements()) for (Text.Symbol symbol:element.getSymbols()) {
                String c = PlateRules.fold(symbol.getText()).toUpperCase(Locale.ROOT);
                if (c.length()!=1 || !((c.charAt(0)>='A' && c.charAt(0)<='Z') || (c.charAt(0)>='0' && c.charAt(0)<='9'))) continue;
                text.append(c); boxes.add(symbol.getBoundingBox());
            }
            int[] at = QTail.positions(text.toString(),plate);
            if (at==null) return;
            int w = frame.getWidth(), h = frame.getHeight();
            Image.Plane luma = img.getPlanes()[0];
            ByteBuffer y = luma.getBuffer();
            int row = luma.getRowStride(), pixel = luma.getPixelStride();
            for (int i=0;i<at.length;i++) {
                Rect box = boxes.get(at[i]);
                if (box==null || !QTail.lookAlike(text.charAt(at[i])) || box.height()<QTail.MIN_HEIGHT) continue;
                // A little more than the character, mostly below it, where a tail may hang.
                Rect cut = shifted(box,read.left,read.top);
                int side = Math.max(1,box.width()/16), end = Math.max(1,box.height()/12);
                int[] b = FrameGeometry.clip(FrameGeometry.toBuffer(new int[]{cut.left-side,cut.top-end/2,cut.right+side,cut.bottom+end},w,h,rotation),w,h);
                if (b==null) continue;
                int cw = b[2]-b[0], ch = b[3]-b[1];
                byte[] px = new byte[cw*ch];
                for (int r=0;r<ch;r++) for (int c=0;c<cw;c++) px[r*cw+c] = y.get((b[1]+r)*row+(b[0]+c)*pixel);
                boolean upright = rotation%180==0;
                car.addTail(plate,i,QTail.score(QTail.upright(px,cw,ch,rotation),upright ? cw : ch,upright ? ch : cw));
            }
        } catch (RuntimeException ignored) {
            // Measurement only: the reading stands without it.
        }
    }

    /** Drop stale entries so the maps stay small on a long patrol. */
    private void prune(long now) {
        if (lastSeen.size()<200 && recent.size()<200) return;
        lastSeen.values().removeIf(t -> now-t>10_000);
        recent.values().removeIf(t -> now-t>60_000);
        emitted.retainAll(lastSeen.keySet());
    }

    /** Plate readings on screen in this frame (canonical, plate-like), to tell which vehicle a badge is on. */
    private static Set<String> platesOnScreen(Text result,Rect visible,String areaState) {
        Set<String> plates = new HashSet<>();
        for (Text.TextBlock block:result.getTextBlocks()) for (Text.Line line:block.getLines()) {
            Rect box = line.getBoundingBox();
            if (box==null || !visible.contains(box.centerX(),box.centerY()) || !plateShaped(line)) continue;
            String plate = PlateRules.reading(areaState,plateText(line));
            if (PlateRules.autoCapture(plate)) plates.add(plate);
        }
        return plates;
    }

    /** Note badge text on screen; report it for the capture of the same vehicle made just before. */
    private void noteBadges(Text result,Rect visible,long now,boolean vehicle) {
        for (Text.TextBlock block:result.getTextBlocks()) for (Text.Line line:block.getLines()) {
            Rect box = line.getBoundingBox();
            if (box==null || !visible.contains(box.centerX(),box.centerY()) || !PlateRules.makeBadge(line.getText())) continue;
            // Keep the word gaps: short makes are read as whole words (FORD XLT, not FORDXLT).
            String text = line.getText().toUpperCase(Locale.ROOT).trim();
            String plate = badges.seen(text,platesOnScreen(result,visible,areaState),now,badgeWindow(vehicle));
            if (plate!=null) {
                JSObject event = new JSObject();
                event.put("plate",plate); event.put("badge",text);
                notifyListeners("badge",event);
            }
            return;
        }
    }

    private static long badgeWindow(boolean vehicle) { return vehicle ? BADGE_WINDOW_VEHICLE_MS : BADGE_WINDOW_WALKING_MS; }

    private String badgeFor(String plate,long now,boolean vehicle) { return badges.forCapture(plate,now,badgeWindow(vehicle)); }

    @androidx.camera.core.ExperimentalGetImage
    private void analyze(ImageProxy frame,String current,boolean vehicle) {
        if (!current.equals(session) || frame.getImage()==null) {frame.close();return;}
        // Close the window before counting this frame, so its frame and its read land in the same one.
        // 6.3: and not while an OCR run is in flight, so its completion lands in the window it started in.
        if (diagnostics && stats.canClose(SystemClock.elapsedRealtime(),STATS_INTERVAL_MS)) emitStats();
        framesSinceBind++;
        updateFrameRate();
        // 1.6.0: a result screen is open over the patrol (camera kept bound for a quick return): no reads.
        if (panelHidden) {frame.close();return;}
        boolean manual = shutterRequested;
        // Single mode reads nothing until the shutter is pressed: no continuous OCR load. Multi reads
        // are paced as the phone heats up (owner decision 2026-12-06); the shutter is never paced.
        boolean allowed = manual || (multi && pacer.allow(SystemClock.elapsedRealtime(),vehicle));
        // 6.3: a frame is paced (no read allowed), dropped (allowed, OCR still busy; the shutter
        // stays pending for the next frame) or read (counted below where the run starts).
        boolean ocrThisFrame = allowed && !stats.busy();
        if (!allowed) stats.paced();
        else if (!ocrThisFrame) stats.dropped();
        if (frameWidth==0) {
            boolean upright = frame.getImageInfo().getRotationDegrees()%180==0;
            frameWidth = upright ? frame.getWidth() : frame.getHeight();
            frameHeight = upright ? frame.getHeight() : frame.getWidth();
        }
        if (!ocrThisFrame) {frame.close();return;}
        shutterRequested = false;
        int rotation = frame.getImageInfo().getRotationDegrees();
        long at = System.currentTimeMillis();
        long t0 = SystemClock.elapsedRealtime();
        Rect visible = visibleRect(frame,rotation);
        if (cropWidth==0) { cropWidth = visible.width(); cropHeight = visible.height(); }
        // Field test item 2: OCR reads only the guide band, cut from the native frame at its own
        // resolution. ML Kit reports boxes relative to that cut (`read`); `onScreen` is the visible
        // area in the same coordinates. Without a usable cut, the whole frame is read as before.
        Rect read = new Rect();
        InputImage image = guideImage(frame,rotation,guideRect(visible,OCR_BAND_GROW_X,OCR_BAND_GROW_Y),read);
        if (image==null) {
            image = InputImage.fromMediaImage(frame.getImage(),rotation);
            boolean upright = rotation%180==0;
            read.set(0,0,upright ? frame.getWidth() : frame.getHeight(),upright ? frame.getHeight() : frame.getWidth());
        }
        if (ocrWidth==0) { ocrWidth = read.width(); ocrHeight = read.height(); }
        Rect onScreen = shifted(visible,-read.left,-read.top);
        // Every plate in the OCR band counts, in both modes: plates at an angle pass off-centre.
        Rect zone = onScreen;
        int window = stats.started();
        com.google.android.gms.tasks.Task<Text> ocrTask;
        try { ocrTask = reader.process(image); }
        catch(RuntimeException ex) { stats.notStarted(window); frame.close(); return; }
        ocrTask.addOnSuccessListener(result -> {
            if (!current.equals(session)) return;
            long now = SystemClock.elapsedRealtime();
            noteBadges(result,onScreen,now,vehicle);
            if (manual) { captureManual(frame,rotation,at,result,visible,read,vehicle,now); return; }
            Set<String> seen = new HashSet<>();
            prune(now);
            for (Text.TextBlock block:result.getTextBlocks()) for (Text.Line line:block.getLines()) {
                linesSeen++;
                if (!plateShaped(line)) continue;
                Rect box = line.getBoundingBox();
                if (!zone.contains(box.centerX(),box.centerY())) {outsideGuide++;continue;}
                // The state printed on the plate wins over the patrol area's (PR #23 review: an
                // interstate plate is not given the area's format fix).
                String regState = stateNear(result,box);
                String plateState = PlateRules.registrationState(regState,areaState);
                String plate = PlateRules.reading(plateState,plateText(line));
                // Owner decision 21/12/2026: the character dropped before a VIC plate. A listed plate keeps it.
                String edgeRead = PlateRules.droppedEdge(plateText(line),plateState)!=null ? PlateRules.canonical(plateText(line)) : null;
                if (edgeRead!=null) plate = hotPlates.keepListed(plate,edgeRead);
                if (!PlateRules.autoCapture(plate)) {notPlate++;continue;}
                plateLines++;
                lastPlateAt = now;
                if (!seen.add(plate)) continue;
                ReadVotes.Car car = votes.add(plate,now,vehicle ? VARIANT_WINDOW_VEHICLE_MS : VARIANT_WINDOW_WALKING_MS,at);
                for (ReadVotes.Car gone:votes.departed()) sendVotes(gone);
                if (diagnostics) measureTails(frame,rotation,line,read,plate,car);
                // No state read on the plate: it may be a WA 1ABC123, so the officer sees that reading too.
                if (edgeRead!=null && !edgeRead.equals(plate) && regState.isEmpty()) car.asRead.add(edgeRead);
                long gap = vehicle ? 900 : 1500;
                if (hotPlates.capture(plate,now,gap,vehicle ? VARIANT_WINDOW_VEHICLE_MS : VARIANT_WINDOW_WALKING_MS)) {
                    lastSeen.put(plate,now); emitted.add(plate); recent.put(plate,now);
                    if (!emitSighting(frame,rotation,at,plate,rawText(line),shifted(box,read.left,read.top),visible,false,badgeFor(plate,now,vehicle),regState,now,0)) {finish();break;}
                    // A look-alike already captured for this group keeps its own counts.
                    if (car.captured==null) car.captured = plate;
                    continue;
                }
                if (recentlyCaptured(plate,now,vehicle,frame,rotation,visible,shifted(box,read.left,read.top))) { reportAsRead(car); reportVotes(car,now); continue; }
                Long previous = lastSeen.put(plate,now);
                // A plate must be read in two frames close together before it is captured. At an
                // angle consecutive reads often differ by one character (8/0, V/Y): an earlier
                // frame's variant of this reading agrees too, and is offered at review.
                String agreeing = previous!=null && now-previous<=gap ? plate : null;
                if (agreeing==null) for (Map.Entry<String,Long> seenBefore:lastSeen.entrySet()) {
                    String other = seenBefore.getKey();
                    if (!other.equals(plate) && seenBefore.getValue()<now && now-seenBefore.getValue()<=gap && PlateRules.variant(other,plate)) { agreeing = other; break; }
                }
                if (agreeing==null) {emitted.remove(plate);continue;}
                if (emitted.contains(plate) || emitted.contains(agreeing)) continue;
                // Phase 02b: the reading most frames of this car agree on (this frame's on a tie);
                // every other reading counted for it is offered at review.
                String capture = car.captureReading(plate);
                emitted.add(plate); emitted.add(agreeing); emitted.add(capture);
                recent.put(capture,now);
                hotPlates.captured(capture,now);
                for (String other:car.votes().keySet()) {
                    if (other.equals(capture) || !variantsReported.add(capture+"|"+other)) continue;
                    variants++;
                    JSObject v = new JSObject();
                    v.put("plate",capture); v.put("variant",other);
                    pendingVariants.add(v);
                }
                // Capture workplan M0: when the first frame that read this car was taken (same clock as `at`).
                long firstSeenAt = Math.max(0,car.firstFrameAt());
                if (!emitSighting(frame,rotation,at,capture,rawText(line),shifted(box,read.left,read.top),visible,false,badgeFor(capture,now,vehicle),regState,now,firstSeenAt)) {finish();break;}
                car.captured = capture;
                for (JSObject v:pendingVariants) notifyListeners("variant",v);
                pendingVariants.clear();
                reportAsRead(car);
                reportVotes(car,now);
            }
        }).addOnFailureListener(e -> {
            if (manual && current.equals(session)) captureManual(frame,rotation,at,null,visible,read,vehicle,SystemClock.elapsedRealtime());
        }).addOnCompleteListener(task -> { stats.finished(window,SystemClock.elapsedRealtime()-t0); frame.close(); });
    }

    /**
     * Shutter press: always capture the frame, with the plate-shaped line nearest the guide if one
     * was read on screen. Any text counts here (the officer chose the moment), including all-letter
     * personalised plates that Multi does not capture on its own.
     */
    private void captureManual(ImageProxy frame,int rotation,long at,Text result,Rect visible,Rect read,boolean vehicle,long now) {
        // Line boxes are relative to the OCR cut `read`; the sighting is reported in frame coordinates.
        Rect seen = shifted(visible,-read.left,-read.top);
        Rect guideBox = guideRect(seen,0f,0f);
        Text.Line best = null;
        double bestScore = Double.MAX_VALUE;
        if (result!=null) for (Text.TextBlock block:result.getTextBlocks()) for (Text.Line line:block.getLines()) {
            if (!plateShaped(line) || PlateRules.badgeWord(plateText(line)) || !PlateRules.state(plateText(line)).isEmpty()) continue;
            Rect b = line.getBoundingBox();
            if (!seen.contains(b.centerX(),b.centerY())) continue;
            double dx = b.exactCenterX()-guideBox.exactCenterX(), dy = b.exactCenterY()-guideBox.exactCenterY();
            // Prefer the line nearest the guide; larger text breaks near-ties; plate formats win.
            double score = Math.hypot(dx,dy)-b.height()-(PlateRules.autoCapture(PlateRules.reading(PlateRules.registrationState(stateNear(result,b),areaState),plateText(line))) ? guideBox.height() : 0);
            if (score<bestScore) {bestScore=score;best=line;}
        }
        String regState = best!=null ? stateNear(result,best.getBoundingBox()) : "";
        String plate = best!=null ? PlateRules.reading(PlateRules.registrationState(regState,areaState),plateText(best)) : "";
        if (best!=null && PlateRules.droppedEdge(plateText(best),PlateRules.registrationState(regState,areaState))!=null)
            plate = hotPlates.keepListed(plate,PlateRules.canonical(plateText(best)));
        // 8 Dec item 4: nothing read → no sighting (the frame is never saved); ask the officer instead.
        if (plate.isEmpty()) { getActivity().runOnUiThread(this::noPlateRead); return; }
        Rect box = best!=null ? shifted(best.getBoundingBox(),read.left,read.top) : guideRect(visible,0f,0f);
        if (!emitSighting(frame,rotation,at,plate,best!=null ? rawText(best) : "",box,visible,true,badgeFor(plate,now,vehicle),regState,now,0)) finish();
    }

    /**
     * Save the frame as the officer saw it (cropped to the visible area) and report the plate box
     * relative to that saved image.
     */
    private boolean emitSighting(ImageProxy frame,int rotation,long at,String plate,String rawText,Rect plateBox,Rect visible,boolean manual,String badge,String state,long now,long firstSeenAt) {
        JSObject event = saveFrame(frame,rotation,visible,plateBox);
        if (event==null) return false;
        event.put("plate",plate); event.put("raw",rawText); event.put("at",at);
        event.put("manual",manual); event.put("zoom",(double)currentZoom);
        event.put("captureMode",multi ? "multi" : "single");
        if (!badge.isEmpty()) event.put("badge",badge);
        if (!state.isEmpty()) event.put("state",state);
        if (firstSeenAt>0) event.put("firstSeenAt",firstSeenAt);
        notifyListeners("sighting",event);
        badges.captured(plate,!badge.isEmpty(),now);
        confirmCapture();
        return true;
    }

    /** The visible frame saved as a JPEG: its path and the plate box within it, or null on failure. */
    private JSObject saveFrame(ImageProxy frame,int rotation,Rect visible,Rect plateBox) {
        try {
            Bitmap raw = frame.toBitmap();
            Matrix m = new Matrix(); m.postRotate(rotation);
            Bitmap upright = Bitmap.createBitmap(raw,0,0,raw.getWidth(),raw.getHeight(),m,true);
            // raw is in buffer orientation, like frame.getWidth()/getHeight().
            boolean full = raw.getWidth()==frame.getWidth() && raw.getHeight()==frame.getHeight();
            Rect v = new Rect(visible);
            // toBitmap() may or may not apply the crop rect; only crop when it returned the full frame.
            if (full && v.intersect(0,0,upright.getWidth(),upright.getHeight()) && (v.width()<upright.getWidth() || v.height()<upright.getHeight()))
                upright = Bitmap.createBitmap(upright,v.left,v.top,v.width(),v.height());
            Rect box = new Rect(plateBox);
            box.offset(-visible.left,-visible.top);
            if (!box.intersect(0,0,upright.getWidth(),upright.getHeight())) box.set(0,0,upright.getWidth(),upright.getHeight());
            File path = File.createTempFile("patrol-", ".jpg",getContext().getCacheDir());
            try(FileOutputStream out = new FileOutputStream(path)) {upright.compress(Bitmap.CompressFormat.JPEG,88,out);}
            JSObject saved = new JSObject();
            saved.put("path",path.getAbsolutePath());
            saved.put("x",box.left);saved.put("y",box.top);saved.put("width",box.width());saved.put("height",box.height());
            return saved;
        } catch(Exception error) { return null; }
    }

    /**
     * Read text in a still image (the default scan camera's capture) with ML Kit.
     * Returns every recognised line with its box, in image pixels.
     */
    @PluginMethod public void readText(PluginCall call) {
        String data = call.getString("image","");
        Bitmap bitmap;
        try {
            byte[] bytes = Base64.decode(data.substring(data.indexOf(',')+1),Base64.DEFAULT);
            bitmap = BitmapFactory.decodeByteArray(bytes,0,bytes.length);
        } catch(Exception e) { call.reject("Image could not be decoded",e); return; }
        if (bitmap==null) { call.reject("Image could not be decoded"); return; }
        TextRecognizer still = TextRecognition.getClient(TextRecognizerOptions.DEFAULT_OPTIONS);
        long t0 = SystemClock.elapsedRealtime();
        int width = bitmap.getWidth(), height = bitmap.getHeight();
        still.process(InputImage.fromBitmap(bitmap,0)).addOnSuccessListener(result -> {
            JSArray lines = new JSArray();
            for (Text.TextBlock block:result.getTextBlocks()) for (Text.Line line:block.getLines()) {
                Rect b = line.getBoundingBox();
                if (b==null) continue;
                JSObject l = new JSObject();
                l.put("text",line.getText());
                l.put("x",b.left); l.put("y",b.top); l.put("width",b.width()); l.put("height",b.height());
                lines.put(l);
            }
            JSObject out = new JSObject();
            out.put("lines",lines); out.put("width",width); out.put("height",height);
            out.put("durationMs",SystemClock.elapsedRealtime()-t0);
            call.resolve(out);
        }).addOnFailureListener(e -> call.reject("Text recognition failed",e))
          .addOnCompleteListener(task -> still.close());
    }

    /* ───────────── Logo (design 24 Dec 2026, step 3) ───────────── */

    private LogoModels logos;

    /** The make from the logo in a picture of the area above a plate (src/lib/logoMake.ts). Not while the phone is critically hot. */
    @PluginMethod public void readLogo(PluginCall call) {
        if (tooHot()) {
            JSObject out = new JSObject();
            out.put("make",""); out.put("why","hot"); out.put("guess",""); out.put("sure",0); out.put("found",0); out.put("durationMs",0);
            call.resolve(out);
            return;
        }
        if (logos==null) logos = new LogoModels(getContext().getApplicationContext());
        String data = call.getString("image","");
        logos.read(data.substring(data.indexOf(',')+1),(read,ms) -> {
            JSObject out = new JSObject();
            out.put("make",read.make); out.put("why",read.why); out.put("guess",read.guess);
            out.put("sure",Math.round(read.sure*100)/100.0); out.put("found",Math.round(read.found*100)/100.0);
            out.put("durationMs",ms);
            call.resolve(out);
        },error -> call.reject("Logo could not be read: "+error));
    }

    /** Only at Android's critical status or worse: hotter than the camera's heat indicator. */
    private boolean tooHot() {
        if (Build.VERSION.SDK_INT<29) return false;
        return ThermalPacer.logosPaused(((PowerManager)getContext().getSystemService(Context.POWER_SERVICE)).getCurrentThermalStatus());
    }

    /* ───────────── Plate focus ───────────── */

    /**
     * Keep continuous autofocus and auto-exposure, but only measure inside the plate guide,
     * so the lens tracks the plate as distance changes instead of hunting onto passing
     * objects or the background. A fixed focus lock would blur as soon as the officer moved.
     */
    @OptIn(markerClass=ExperimentalCamera2Interop.class)
    private void applyPlateFocus() {
        if (camera==null || panel==null || guide==null) return;
        try {
            Camera2CameraInfo info = Camera2CameraInfo.from(camera.getCameraInfo());
            Rect active = info.getCameraCharacteristic(CameraCharacteristics.SENSOR_INFO_ACTIVE_ARRAY_SIZE);
            if (active==null || panel.getWidth()==0 || panel.getHeight()==0) return;
            float fw = Math.min(1f,guide.getLayoutParams().width/(float)panel.getWidth());
            float fh = Math.min(1f,guide.getLayoutParams().height/(float)panel.getHeight());
            int displayRotation = panel.getDisplay()!=null ? panel.getDisplay().getRotation() : Surface.ROTATION_0;
            int sensor = camera.getCameraInfo().getSensorRotationDegrees(displayRotation);
            // The sensor is landscape: when the screen is rotated against it, screen width runs along sensor height.
            float sx = sensor%180==0 ? fw : fh, sy = sensor%180==0 ? fh : fw;
            int rw = (int)(active.width()*sx), rh = (int)(active.height()*sy);
            MeteringRectangle region = new MeteringRectangle((active.width()-rw)/2,(active.height()-rh)/2,rw,rh,MeteringRectangle.METERING_WEIGHT_MAX);
            boolean continuous = false;
            int[] afModes = info.getCameraCharacteristic(CameraCharacteristics.CONTROL_AF_AVAILABLE_MODES);
            if (afModes!=null) for (int mode:afModes) if (mode==CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE) continuous = true;
            Integer maxAf = info.getCameraCharacteristic(CameraCharacteristics.CONTROL_MAX_REGIONS_AF);
            Integer maxAe = info.getCameraCharacteristic(CameraCharacteristics.CONTROL_MAX_REGIONS_AE);
            focusContinuous = continuous;
            focusAf = maxAf!=null && maxAf>0;
            focusAe = maxAe!=null && maxAe>0;
            focusRegion = region;
            applyCaptureOptions();
        } catch (Exception ignored) {
            // Focus regions are an improvement only; the camera keeps CameraX's default focus.
        }
    }

    /**
     * Plate focus and the frame-rate range in one options set: Camera2CameraControl replaces
     * the whole set on each call, so neither may be applied alone.
     */
    @OptIn(markerClass=ExperimentalCamera2Interop.class)
    private void applyCaptureOptions() {
        if (camera==null) return;
        try {
            CaptureRequestOptions.Builder options = new CaptureRequestOptions.Builder();
            if (focusRegion!=null) {
                if (focusContinuous) options.setCaptureRequestOption(CaptureRequest.CONTROL_AF_MODE,CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE);
                if (focusAf) options.setCaptureRequestOption(CaptureRequest.CONTROL_AF_REGIONS,new MeteringRectangle[]{focusRegion});
                if (focusAe) options.setCaptureRequestOption(CaptureRequest.CONTROL_AE_REGIONS,new MeteringRectangle[]{focusRegion});
            }
            if (fpsRange!=null) options.setCaptureRequestOption(CaptureRequest.CONTROL_AE_TARGET_FPS_RANGE,new Range<>(fpsRange[0],fpsRange[1]));
            Camera2CameraControl.from(camera.getCameraControl()).setCaptureRequestOptions(options.build());
        } catch (Exception ignored) {
            // Both are improvements only; the camera keeps CameraX's defaults.
        }
    }

    /* ───────────── Frame rate (17 Dec 2026, heat) ───────────── */

    /**
     * Ask the camera only for the frames the patrol can use: fewer when the phone is warm or hot,
     * when a result screen is open over the patrol, or when walking with no plate in view.
     * Cheap when nothing changed (called on every frame and on thermal changes).
     */
    @OptIn(markerClass=ExperimentalCamera2Interop.class)
    private void updateFrameRate() {
        if (camera==null) return;
        long now = SystemClock.elapsedRealtime();
        // Hot hours follow the device clock; checked once a minute (and on each new binding).
        if (now-hotHoursCheckedAt>=60_000) {
            hotHoursCheckedAt = now;
            java.util.Calendar c = java.util.Calendar.getInstance();
            boolean wasHot = pacer.hot();
            pacer.hotHours(ThermalPacer.hotHours(c.get(java.util.Calendar.HOUR_OF_DAY)*60+c.get(java.util.Calendar.MINUTE)));
            if (wasHot!=pacer.hot()) showStatus();
        }
        boolean idle = ThermalPacer.idle(now,lastPlateAt,"vehicle".equals(patrolMode),torchOn,pacer.hotHours());
        int cap = pacer.fpsCap(panelHidden,idle);
        if (cap==appliedFpsCap) return;
        appliedFpsCap = cap;
        int[][] available = new int[0][];
        try {
            Range<Integer>[] ranges = Camera2CameraInfo.from(camera.getCameraInfo())
                .getCameraCharacteristic(CameraCharacteristics.CONTROL_AE_AVAILABLE_TARGET_FPS_RANGES);
            if (ranges!=null) {
                available = new int[ranges.length][];
                for (int i=0;i<ranges.length;i++) available[i] = new int[]{ranges[i].getLower(),ranges[i].getUpper()};
            }
        } catch (Exception ignored) {}
        fpsRange = ThermalPacer.range(available,cap);
        applyCaptureOptions();
    }

    /* ───────────── Zoom ───────────── */

    private void onZoomState(ZoomState state) {
        if (state==null || panel==null) return;
        zoomMin = state.getMinZoomRatio();
        zoomMax = Math.max(zoomMin,Math.min(state.getMaxZoomRatio(),MAX_ZOOM));
        if (!zoomReady) {
            zoomReady = true;
            if (diagnostics) {
                JSObject e = new JSObject();
                e.put("zoomMin",(double)zoomMin); e.put("zoomMax",(double)state.getMaxZoomRatio());
                e.put("torch",torchOn); e.put("torchAvailable",camera!=null && camera.getCameraInfo().hasFlashUnit());
                putStreamSettings(e);
                notifyListeners("camera",e);
            }
            setZoom(initialZoom,false);
            return;
        }
        showZoom(state.getZoomRatio());
    }

    /**
     * Field test item 2: the streams actually bound (the native equivalent of getSettings()).
     * Analysis and preview sizes are upright (as patrol_stats frameWidth / frameHeight).
     */
    @OptIn(markerClass=ExperimentalCamera2Interop.class)
    private void putStreamSettings(JSObject e) {
        try {
            if (camera!=null) e.put("cameraId",Camera2CameraInfo.from(camera.getCameraInfo()).getCameraId());
            ResolutionInfo a = analysis!=null ? analysis.getResolutionInfo() : null;
            if (a!=null) {
                boolean upright = a.getRotationDegrees()%180==0;
                Size r = a.getResolution();
                e.put("analysisWidth",upright ? r.getWidth() : r.getHeight());
                e.put("analysisHeight",upright ? r.getHeight() : r.getWidth());
                e.put("analysisRotation",a.getRotationDegrees());
                Rect c = a.getCropRect();
                e.put("analysisCropWidth",upright ? c.width() : c.height());
                e.put("analysisCropHeight",upright ? c.height() : c.width());
            }
            ResolutionInfo p = feed!=null ? feed.getResolutionInfo() : null;
            if (p!=null) {
                boolean upright = p.getRotationDegrees()%180==0;
                Size r = p.getResolution();
                e.put("previewWidth",upright ? r.getWidth() : r.getHeight());
                e.put("previewHeight",upright ? r.getHeight() : r.getWidth());
            }
        } catch (Exception ignored) {
            // Diagnostics only.
        }
    }

    /** Next preset above the current zoom, wrapping to the lowest reachable preset (mirrors src/lib/zoom.ts). */
    private float nextPreset(float z) {
        Float lowest = null;
        for (float p:presets) {
            if (p<zoomMin-1e-3f || p>zoomMax+1e-3f) continue;
            if (lowest==null) lowest = p;
            if (p>z+0.01f) return p;
        }
        return lowest!=null ? lowest : zoomMin;
    }

    private float progressToZoom(int progress) { return zoomMin+(zoomMax-zoomMin)*progress/(float)SLIDER_STEPS; }

    private void setZoom(float requested,boolean persist) {
        if (camera==null) return;
        float z = Float.isNaN(requested) ? zoomMin : Math.max(zoomMin,Math.min(zoomMax,requested));
        camera.getCameraControl().setZoomRatio(z);
        showZoom(z);
        if (persist) {
            JSObject event = new JSObject();
            event.put("ratio",(double)z);
            notifyListeners("zoom",event);
        }
    }

    private void showZoom(float z) {
        currentZoom = z;
        if (zoomLabel==null) return;
        zoomLabel.setText(formatZoom(z));
        zoomButton.setText(formatZoom(z));
        if (!slider.isPressed() && zoomMax>zoomMin) slider.setProgress(Math.round((z-zoomMin)/(zoomMax-zoomMin)*SLIDER_STEPS));
    }

    private static String formatZoom(float z) {
        String s = String.format(Locale.ROOT,"%.2f",z).replaceAll("0+$","").replaceAll("\\.$","");
        return s+"×";
    }

    /* ───────────── Device status and diagnostics ───────────── */

    private void resetStats() {
        stats.reset(SystemClock.elapsedRealtime());
        linesSeen = plateLines = 0;
        outsideGuide = notPlate = variants = 0;
        frameWidth = frameHeight = cropWidth = cropHeight = ocrWidth = ocrHeight = 0;
    }

    private JSObject deviceStatusObject() {
        JSObject s = new JSObject();
        try {
            BatteryManager bm = (BatteryManager)getContext().getSystemService(Context.BATTERY_SERVICE);
            s.put("battery",bm.getIntProperty(BatteryManager.BATTERY_PROPERTY_CAPACITY));
            Intent b = getContext().registerReceiver(null,new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            int plugged = b!=null ? b.getIntExtra(BatteryManager.EXTRA_PLUGGED,0) : 0;
            s.put("charging",plugged!=0);
            if (b!=null) s.put("batteryTempC",b.getIntExtra(BatteryManager.EXTRA_TEMPERATURE,0)/10.0);
        } catch(Exception ignored) {}
        if (Build.VERSION.SDK_INT>=29) {
            PowerManager pm = (PowerManager)getContext().getSystemService(Context.POWER_SERVICE);
            // 0 none, 1 light, 2 moderate, 3 severe, 4 critical, 5 emergency, 6 shutdown
            s.put("thermal",pm.getCurrentThermalStatus());
        }
        return s;
    }

    private static Object orNull(Double v) { return v!=null ? (Object)v : org.json.JSONObject.NULL; }

    /** Battery level, charging state, battery temperature and thermal status. */
    @PluginMethod public void deviceStatus(PluginCall call) { call.resolve(deviceStatusObject()); }

    private void emitStats() {
        long now = SystemClock.elapsedRealtime();
        JSObject e = deviceStatusObject();
        e.put("patrolMode",patrolMode); e.put("captureMode",multi ? "multi" : "single");
        e.put("seconds",stats.elapsedMs(now)/1000.0);
        // Raw counts always; rates only over windows of 5 s or more (null otherwise).
        // frames == reads + dropped + paced (6.3); ocrDone: runs started and finished in this window.
        e.put("frames",stats.frames); e.put("reads",stats.reads);
        e.put("dropped",stats.dropped); e.put("paced",stats.paced); e.put("ocrDone",stats.ocrDone);
        e.put("framesPerMinute",orNull(stats.perMinute(stats.frames,now)));
        e.put("readsPerMinute",orNull(stats.perMinute(stats.reads,now)));
        Double ocrAvg = stats.ocrMsAvg();
        e.put("ocrMsAvg",ocrAvg!=null ? ocrAvg : 0);
        e.put("lines",linesSeen); e.put("plateLines",plateLines); e.put("captures",captures);
        e.put("zoom",(double)currentZoom); e.put("zoomMin",(double)zoomMin); e.put("zoomMax",(double)zoomMax);
        e.put("frameWidth",frameWidth); e.put("frameHeight",frameHeight);
        e.put("cropWidth",cropWidth); e.put("cropHeight",cropHeight);
        e.put("ocrWidth",ocrWidth); e.put("ocrHeight",ocrHeight);
        e.put("outsideGuide",outsideGuide); e.put("notPlate",notPlate); e.put("variants",variants);
        // 17 Dec 2026 heat: the level used, the headroom forecast and the camera frame-rate cap.
        e.put("heatLevel",pacer.level());
        e.put("hotHours",pacer.hotHours());
        float headroom = pacer.headroom();
        e.put("headroom",Float.isNaN(headroom) ? org.json.JSONObject.NULL : (Object)(double)headroom);
        e.put("fpsCap",Math.max(0,appliedFpsCap));
        e.put("fpsRange",fpsRange!=null ? fpsRange[0]+"-"+fpsRange[1] : org.json.JSONObject.NULL);
        notifyListeners("stats",e);
        int w = frameWidth, h = frameHeight, cw = cropWidth, ch = cropHeight, ow = ocrWidth, oh = ocrHeight;
        resetStats();
        frameWidth = w; frameHeight = h; cropWidth = cw; cropHeight = ch; ocrWidth = ow; ocrHeight = oh;
    }

    /* ───────────── No plate read (8 Dec item 4) ───────────── */

    /** Buzz, then Dismiss (the capture is discarded) or VIN (also opens the area's registration check). */
    private void noPlateRead() {
        if (panel==null || (noReadDialog!=null && noReadDialog.isShowing())) return;
        android.os.Vibrator v = (android.os.Vibrator) getContext().getSystemService(Context.VIBRATOR_SERVICE);
        if (v!=null && v.hasVibrator()) {
            long[] buzz = {0,250,120,250};
            if (Build.VERSION.SDK_INT>=26) v.vibrate(android.os.VibrationEffect.createWaveform(buzz,-1));
            else v.vibrate(buzz,-1);
        }
        boolean vin = !regoUrl.isEmpty();
        android.app.AlertDialog.Builder b = new android.app.AlertDialog.Builder(getActivity())
            .setTitle("No plate read")
            .setMessage(vin ? "Nothing was saved. VIN opens the registration check." : "Nothing was saved.")
            .setCancelable(false)
            .setNegativeButton("Dismiss",(d,w) -> noReadAnswered("dismiss"));
        if (vin) b.setPositiveButton("VIN",(d,w) -> { noReadAnswered("vin"); openRegoCheck(); });
        noReadDialog = b.show();
    }

    private void noReadAnswered(String choice) {
        JSObject e = new JSObject();
        e.put("choice",choice); e.put("state",areaState); e.put("at",System.currentTimeMillis());
        notifyListeners("noRead",e);
    }

    /** The state's app when installed (QLD), else its page in the external browser (or Play). */
    private void openRegoCheck() {
        Intent intent = regoPackage.isEmpty() ? null : getContext().getPackageManager().getLaunchIntentForPackage(regoPackage);
        if (intent==null) intent = new Intent(Intent.ACTION_VIEW, android.net.Uri.parse(regoUrl));
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        try { getContext().startActivity(intent); } catch (android.content.ActivityNotFoundException ignored) { /* no browser */ }
    }

    /* ───────────── Real-time alerts (1.6.0, owner 12/12/2026) ───────────── */

    // CivicMAPS design system 2.0 tokens (src/styles/civicmaps/colors_and_type.css).
    private static final int INK = 0xFF111827, MUTED = 0xFF4B5563, SURFACE = 0xFFFFFFFF, PRIMARY = 0xFF1B2A4A,
        ALERT = 0xFFF59E0B, ALERT_TEXT = 0xFF78350F, EMERGENCY = 0xFFDC2626, ACTIVE = 0xFF16A34A, ACTIVE_STRONG = 0xFF166534,
        PLATE_INK = 0xFF000000;

    private TextView label(String text, float sp, int color, boolean bold) {
        TextView t = new TextView(getContext());
        t.setText(text);
        t.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, sp);
        t.setTextColor(color);
        if (bold) t.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        return t;
    }

    /** A number plate drawn as the object: white plate, black characters (as on the web screens). */
    private TextView plateChip(String plate) {
        TextView t = label(plate, 20, PLATE_INK, true);
        t.setTypeface(android.graphics.Typeface.create(android.graphics.Typeface.MONOSPACE, android.graphics.Typeface.BOLD));
        t.setSingleLine(true);
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(Color.WHITE);
        bg.setStroke((int)dp(2), PLATE_INK);
        bg.setCornerRadius(dp(6));
        t.setBackground(bg);
        t.setPadding((int)dp(10),(int)dp(4),(int)dp(10),(int)dp(4));
        return t;
    }

    private GradientDrawable cardBackground(int border) {
        GradientDrawable bg = new GradientDrawable();
        bg.setColor(SURFACE);
        bg.setStroke((int)dp(4), border);
        bg.setCornerRadius(dp(12));
        return bg;
    }

    private Button alertButton(String text, String style) {
        Button b = new Button(getContext());
        b.setAllCaps(false);
        b.setText(text);
        b.setTextSize(android.util.TypedValue.COMPLEX_UNIT_SP, 16);
        b.setTypeface(android.graphics.Typeface.DEFAULT_BOLD);
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(8));
        switch (style) {
            case "emergency": bg.setColor(EMERGENCY); b.setTextColor(Color.WHITE); break;
            case "primary": bg.setColor(PRIMARY); b.setTextColor(Color.WHITE); break;
            default: bg.setColor(SURFACE); bg.setStroke((int)dp(2), PRIMARY); b.setTextColor(PRIMARY); break;
        }
        b.setBackground(bg);
        b.setMinHeight((int)dp(56));
        b.setPadding((int)dp(8),(int)dp(6),(int)dp(8),(int)dp(6));
        return b;
    }

    /**
     * The action banner, low on the screen above the camera controls. The run pauses for alerts until
     * a button is pressed (the camera keeps reading, owner Q1); the shutter is off meanwhile.
     */
    @PluginMethod public void showAlert(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (panel==null || controls==null) { call.reject("Patrol not active"); return; }
            removeAlertCard();
            removeConfirmCard();
            hideMake();
            String id = call.getString("id","");
            boolean hot = "hot".equals(call.getString("tone","alert"));
            LinearLayout card = new LinearLayout(getContext());
            card.setOrientation(LinearLayout.VERTICAL);
            card.setBackground(cardBackground(ALERT));
            card.setPadding((int)dp(14),(int)dp(12),(int)dp(14),(int)dp(12));
            card.setClickable(true); // touches stay on the banner
            card.setAccessibilityLiveRegion(View.ACCESSIBILITY_LIVE_REGION_ASSERTIVE);

            String sign = call.getString("sign","");
            if (sign!=null && !sign.isEmpty()) {
                TextView face = label(sign, 18, SIGN_RED, true);
                face.setGravity(Gravity.CENTER);
                GradientDrawable plateFace = new GradientDrawable();
                plateFace.setColor(Color.WHITE);
                plateFace.setStroke((int)dp(3),SIGN_RED);
                plateFace.setCornerRadius(dp(4));
                face.setBackground(plateFace);
                face.setPadding((int)dp(10),(int)dp(4),(int)dp(10),(int)dp(4));
                LinearLayout.LayoutParams fp = new LinearLayout.LayoutParams(-1,-2);
                fp.setMargins(0,0,0,(int)dp(10));
                card.addView(face, fp);
            }

            LinearLayout head = new LinearLayout(getContext());
            head.setGravity(Gravity.CENTER_VERTICAL);
            head.addView(plateChip(call.getString("plate","")), new LinearLayout.LayoutParams(-2,-2));
            TextView title = label(call.getString("title",""), 18, INK, true);
            LinearLayout.LayoutParams tp = new LinearLayout.LayoutParams(0,-2,1f);
            tp.setMargins((int)dp(12),0,0,0);
            head.addView(title, tp);
            card.addView(head, new LinearLayout.LayoutParams(-1,-2));

            String detail = call.getString("detail","");
            if (detail!=null && !detail.isEmpty()) {
                TextView d = label(detail, 15, hot ? ALERT_TEXT : MUTED, false);
                d.setMaxLines(2);
                d.setEllipsize(android.text.TextUtils.TruncateAt.END);
                LinearLayout.LayoutParams dpm = new LinearLayout.LayoutParams(-1,-2);
                dpm.setMargins(0,(int)dp(8),0,0);
                card.addView(d, dpm);
            }

            LinearLayout row = new LinearLayout(getContext());
            List<Button> buttons = new ArrayList<>();
            JSArray list = call.getArray("buttons");
            // Owner 15/12/2026: four answers (Issue, Official warning, DRTV, Dismiss) go in two rows of two.
            int perRow = list!=null && list.length()>=4 ? 2 : Integer.MAX_VALUE;
            LinearLayout rows = new LinearLayout(getContext());
            rows.setOrientation(LinearLayout.VERTICAL);
            int inRow = 0;
            for (int i=0; list!=null && i<list.length(); i++) {
                org.json.JSONObject o = list.optJSONObject(i);
                if (o==null) continue;
                String button = o.optString("id");
                Button b = alertButton(o.optString("label"), o.optString("style","secondary"));
                b.setOnClickListener(v -> {
                    for (Button x : buttons) x.setEnabled(false); // one answer per alert
                    stopAlarm();
                    JSObject e = new JSObject();
                    e.put("id", id);
                    e.put("button", button);
                    notifyListeners("alertAnswer", e);
                });
                buttons.add(b);
                // Code 1 stays compact; the decision buttons share the rest of the row.
                LinearLayout.LayoutParams bp = "emergency".equals(o.optString("style")) ? new LinearLayout.LayoutParams(-2,-2) : new LinearLayout.LayoutParams(0,-2,1f);
                if (inRow==perRow) {
                    LinearLayout.LayoutParams rowp = new LinearLayout.LayoutParams(-1,-2);
                    if (rows.getChildCount()>0) rowp.setMargins(0,(int)dp(8),0,0);
                    rows.addView(row, rowp);
                    row = new LinearLayout(getContext());
                    inRow = 0;
                }
                if (inRow>0) bp.setMargins((int)dp(8),0,0,0);
                row.addView(b, bp);
                inRow++;
            }
            LinearLayout.LayoutParams lastp = new LinearLayout.LayoutParams(-1,-2);
            if (rows.getChildCount()>0) lastp.setMargins(0,(int)dp(8),0,0);
            rows.addView(row, lastp);
            LinearLayout.LayoutParams rp = new LinearLayout.LayoutParams(-1,-2);
            rp.setMargins(0,(int)dp(12),0,0);
            card.addView(rows, rp);

            LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(-1,-2);
            cp.setMargins(0,0,0,(int)dp(10));
            controls.addView(card, 0, cp);
            alertCard = card;
            if (shutterButton!=null) { shutterButton.setEnabled(false); shutterButton.setAlpha(0.35f); }
            shutterRequested = false;

            int volume = Math.max(0, Math.min(100, call.getInt("volume", 80)));
            if (Boolean.TRUE.equals(call.getBoolean("sound", true)) && volume>0) playAlarm(hot, volume);
            if (Boolean.TRUE.equals(call.getBoolean("vibrate", true)))
                vibrate(hot ? new long[]{0,500,150,500,150,800} : new long[]{0,250,120,250});
            card.performHapticFeedback(HapticFeedbackConstants.LONG_PRESS);
            card.announceForAccessibility(call.getString("plate","")+" "+call.getString("title",""));
            call.resolve();
        });
    }

    /** The red sign in force on the kerb being patrolled; empty text hides it. */
    @PluginMethod public void setSign(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (signStrip==null) { call.reject("Patrol not active"); return; }
            String text = call.getString("text","");
            signStrip.setText(text);
            signStrip.setVisibility(text==null || text.isEmpty() ? View.GONE : View.VISIBLE);
            call.resolve();
        });
    }

    @PluginMethod public void closeAlert(PluginCall call) {
        getActivity().runOnUiThread(() -> { removeAlertCard(); call.resolve(); });
    }

    /** Valid permit tick, exempt, disability time: visual only, gone after a moment (owner 12/12/2026). */
    @PluginMethod public void showConfirm(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (panel==null || controls==null || alertCard!=null) { call.resolve(); return; }
            removeConfirmCard();
            LinearLayout card = new LinearLayout(getContext());
            card.setGravity(Gravity.CENTER_VERTICAL);
            card.setBackground(cardBackground(ACTIVE));
            card.setPadding((int)dp(14),(int)dp(10),(int)dp(14),(int)dp(10));
            TextView tick = label("✓", 24, ACTIVE_STRONG, true);
            tick.setContentDescription("Confirmed");
            card.addView(tick, new LinearLayout.LayoutParams(-2,-2));
            LinearLayout.LayoutParams pp = new LinearLayout.LayoutParams(-2,-2);
            pp.setMargins((int)dp(10),0,0,0);
            card.addView(plateChip(call.getString("plate","")), pp);
            TextView text = label(call.getString("text",""), 17, ACTIVE_STRONG, true);
            LinearLayout.LayoutParams xp = new LinearLayout.LayoutParams(0,-2,1f);
            xp.setMargins((int)dp(12),0,0,0);
            card.addView(text, xp);
            LinearLayout.LayoutParams cp = new LinearLayout.LayoutParams(-1,-2);
            cp.setMargins(0,0,0,(int)dp(10));
            controls.addView(card, 0, cp);
            confirmCard = card;
            card.announceForAccessibility(call.getString("plate","")+" "+call.getString("text",""));
            confirmTimeout = this::removeConfirmCard;
            later.postDelayed(confirmTimeout, 1800);
            call.resolve();
        });
    }

    /** The make read for a car: one line under the top bar, replacing the last, never over an alert. Says whether it showed. */
    @PluginMethod public void showMake(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            boolean shown = makeStrip!=null && alertCard==null && !panelHidden;
            if (shown) {
                String line = call.getString("plate","")+" · "+call.getString("text","");
                makeStrip.setText(line);
                makeStrip.setVisibility(View.VISIBLE);
                makeStrip.announceForAccessibility(line);
                later.removeCallbacks(makeTimeout);
                later.postDelayed(makeTimeout,4000);
            }
            JSObject result = new JSObject();
            result.put("shown", shown);
            call.resolve(result);
        });
    }

    private void hideMake() {
        later.removeCallbacks(makeTimeout);
        if (makeStrip!=null) makeStrip.setVisibility(View.GONE);
    }

    /** A result screen opens over the patrol: the camera stays bound (quick return) and stops reading. */
    @PluginMethod public void hidePanel(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (panel==null) { call.reject("Patrol not active"); return; }
            panelHidden = true;
            shutterRequested = false;
            panel.setVisibility(View.GONE);
            if (backCallback!=null) backCallback.setEnabled(false); // Back belongs to the result screen
            call.resolve();
        });
    }

    @PluginMethod public void showPanel(PluginCall call) {
        getActivity().runOnUiThread(() -> {
            if (panel==null) { call.reject("Patrol not active"); return; }
            panelHidden = false;
            lastPlateAt = SystemClock.elapsedRealtime(); // full frame rate on return, idle again after 10 s
            panel.setVisibility(View.VISIBLE);
            if (backCallback!=null) backCallback.setEnabled(true);
            call.resolve();
        });
    }

    private void removeAlertCard() {
        stopAlarm();
        if (alertCard!=null && controls!=null) controls.removeView(alertCard);
        alertCard = null;
        if (shutterButton!=null) { shutterButton.setEnabled(true); shutterButton.setAlpha(1f); }
    }

    private void removeConfirmCard() {
        if (confirmTimeout!=null) { later.removeCallbacks(confirmTimeout); confirmTimeout = null; }
        if (confirmCard!=null && controls!=null) controls.removeView(confirmCard);
        confirmCard = null;
    }

    /**
     * Alarm channel (owner Q6): heard on silent and through Do Not Disturb when it allows alarms.
     * Independent volume (owner 12/12/2026, Samsung S26 Ultra): the officer's alert volume is its
     * own setting, not the phone's alarm slider. The alarm stream is set to that share of its range
     * while the beats play, then put back as it was.
     * Hot list: four double beeps; other alerts: two. Stops when the banner is answered.
     */
    private void playAlarm(boolean hot, int volume) {
        stopAlarm();
        applyAlarmVolume(volume);
        try { alarmTone = new ToneGenerator(AudioManager.STREAM_ALARM, ToneGenerator.MAX_VOLUME); }
        catch (RuntimeException e) { alarmTone = null; restoreAlarmVolume(); return; } // no tone resources: vibration still runs
        int beats = hot ? 4 : 2;
        for (int i=0;i<beats;i++) {
            Runnable r = () -> { if (alarmTone!=null) alarmTone.startTone(ToneGenerator.TONE_PROP_BEEP2, 400); };
            alarmBeats.add(r);
            later.postDelayed(r, i*700L);
        }
        alarmRestore = this::stopAlarm;
        later.postDelayed(alarmRestore, beats*700L + 300);
    }

    private void stopAlarm() {
        for (Runnable r : alarmBeats) later.removeCallbacks(r);
        alarmBeats.clear();
        if (alarmRestore!=null) { later.removeCallbacks(alarmRestore); alarmRestore = null; }
        if (alarmTone!=null) { alarmTone.stopTone(); alarmTone.release(); alarmTone = null; }
        restoreAlarmVolume();
    }

    private void applyAlarmVolume(int volume) {
        AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        if (am==null) return;
        try {
            int max = am.getStreamMaxVolume(AudioManager.STREAM_ALARM);
            int min = Build.VERSION.SDK_INT>=28 ? am.getStreamMinVolume(AudioManager.STREAM_ALARM) : 0;
            int target = Math.max(Math.max(min,1), Math.round(max*volume/100f));
            int now = am.getStreamVolume(AudioManager.STREAM_ALARM);
            if (savedAlarmVolume<0) savedAlarmVolume = now;
            if (now!=target) am.setStreamVolume(AudioManager.STREAM_ALARM, target, 0);
        } catch (RuntimeException e) { savedAlarmVolume = -1; } // not allowed here: the phone's alarm volume plays
    }

    private void restoreAlarmVolume() {
        if (savedAlarmVolume<0) return;
        AudioManager am = (AudioManager) getContext().getSystemService(Context.AUDIO_SERVICE);
        try { if (am!=null) am.setStreamVolume(AudioManager.STREAM_ALARM, savedAlarmVolume, 0); }
        catch (RuntimeException ignored) { /* left at the alert volume */ }
        savedAlarmVolume = -1;
    }

    private void vibrate(long[] pattern) {
        android.os.Vibrator v = (android.os.Vibrator) getContext().getSystemService(Context.VIBRATOR_SERVICE);
        if (v==null || !v.hasVibrator()) return;
        // Alarm usage: still felt with the ringer on silent (owner Q6), like the alarm sound.
        android.media.AudioAttributes alarm = new android.media.AudioAttributes.Builder()
            .setUsage(android.media.AudioAttributes.USAGE_ALARM).build();
        if (Build.VERSION.SDK_INT>=26) v.vibrate(android.os.VibrationEffect.createWaveform(pattern,-1), alarm);
        else v.vibrate(pattern,-1,alarm);
    }

    /* ───────────── Misc ───────────── */

    @PluginMethod public void alert(PluginCall call) {
        if(tone!=null) tone.startTone(ToneGenerator.TONE_PROP_BEEP,180);
        call.resolve();
    }
    @PluginMethod public void release(PluginCall call) {
        String path = call.getString("path","");
        File f = new File(path);
        if (getContext().getCacheDir().equals(f.getParentFile()) && f.getName().startsWith("patrol-")) f.delete();
        call.resolve();
    }
}
