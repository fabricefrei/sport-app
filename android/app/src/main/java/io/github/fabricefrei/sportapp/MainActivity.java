package io.github.fabricefrei.sportapp;

import android.Manifest;
import android.app.Activity;
import android.app.KeyguardManager;
import android.bluetooth.BluetoothAdapter;
import android.content.BroadcastReceiver;
import android.content.ActivityNotFoundException;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.graphics.Insets;
import android.health.connect.HealthConnectManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.KeyEvent;
import android.view.View;
import android.view.Window;
import android.view.WindowInsets;
import android.view.WindowInsetsController;
import android.view.WindowManager;
import android.webkit.CookieManager;
import android.webkit.JavascriptInterface;
import android.webkit.ValueCallback;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceError;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.Toast;

import androidx.health.connect.client.HealthConnectClient;
import androidx.health.connect.client.PermissionController;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.IOException;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * The Android app is a shell around the web app on the user's own server: it opens the address saved
 * on first start in a full-screen WebView. Screens and data all come from the server, so the APK only
 * changes when the shell itself does (Updater.java). Nothing about the server is built in.
 */
public class MainActivity extends Activity {

    static final String PREFS = "shell";
    static final String KEY_SERVER = "server";
    /** A tap on a widget: the screen of the web app stands in the data ("sport:#/preview/12"). */
    static final String ACTION_SCREEN = "io.github.fabricefrei.sportapp.SCREEN";
    private static final String HEALTH_APP = "com.google.android.apps.healthdata"; // Android 9 to 13
    private static final String KEY_BAR = "barColour";
    private static final String SETUP_PAGE = "file:///android_asset/setup.html";
    private static final int PICK_FILE = 1;
    private static final int ASK_HEALTH = 2;
    private static final int ASK_HEALTH_EXPORT = 3;
    private static final int ASK_INSTALL = 4;
    private static final int SAVE_COPY = 5;
    private static final int ASK_NOTICES = 6;
    private static final int ASK_STRAP = 7;
    private static final int ASK_BLUETOOTH = 8;
    private static final String KEY_COPY = "copyToSave";
    private static final String KEY_NOTICES_ASKED = "noticesAsked";

    private SharedPreferences prefs;
    private FrameLayout root;
    private WebView web;
    private ValueCallback<Uri[]> pendingFiles;
    private HealthReader health; // null as long as healthStatus() is not "ready"
    private HealthWriter healthWriter; // null when health is
    private String pendingHealth; // the page's call that waits for the permission screen
    private volatile boolean backClosesWindow; // while the keyboard is open, back closes the page's window with it
    private String copyToSave; // the backup that waits for the place the user chooses
    private boolean webAppShown; // a page of the server has loaded, not the setup page or an error
    private RunCover cover; // over the page while a workout runs and the phone is locked
    private boolean wantsAwake; // the page: a session runs
    private final Runnable workoutTapped = this::tellWorkout, workoutChanged = this::followWorkout, strapHeard = this::tellStrap;
    private final BroadcastReceiver unlocked = new BroadcastReceiver() {
        @Override
        public void onReceive(Context context, Intent intent) {
            coverWhenLocked();
        }
    };
    private final ExecutorService background = Executors.newSingleThreadExecutor();

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        prefs = getSharedPreferences(PREFS, MODE_PRIVATE);
        if (savedInstanceState != null) copyToSave = savedInstanceState.getString(KEY_COPY);

        root = new FrameLayout(this);
        web = new PageView();
        root.addView(web, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
        setContentView(root);
        fitBetweenBars();
        applyBarColour(prefs.getInt(KEY_BAR, getColor(R.color.page)));

        WebSettings settings = web.getSettings();
        settings.setJavaScriptEnabled(true);
        settings.setDomStorageEnabled(true);
        // The exercise videos play muted and looped on their own, as in the browser.
        settings.setMediaPlaybackRequiresUserGesture(false);
        settings.setUserAgentString(settings.getUserAgentString() + " SportAppAndroid/" + versionName());
        CookieManager.getInstance().setAcceptCookie(true);

        RunService.page = workoutTapped;
        RunService.follow = workoutChanged;
        HeartStrap.of(this).page = strapHeard;
        registerReceiver(unlocked, new IntentFilter(Intent.ACTION_USER_PRESENT));
        followWorkout();

        web.addJavascriptInterface(new Bridge(), "SportShell");
        web.setWebViewClient(new ShellClient());
        web.setWebChromeClient(new ShellChrome());

        if (savedInstanceState != null && web.restoreState(savedInstanceState) != null) return;
        openStart(screenOf(getIntent()));
    }

    /** The app is open already and a widget was tapped: the web app changes its screen, nothing loads anew. */
    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        String screen = screenOf(intent);
        if (screen == null) return;
        if (webAppShown) web.evaluateJavascript("location.hash = " + JSONObject.quote(screen), null);
        else openStart(screen);
    }

    /**
     * The screen a widget asks for, or null. An app opened again from the list of recent apps gets its first intent once
     * more: then it must not start a session again. Other apps may send this too, so only an address inside the web app counts.
     */
    static String screenOf(Intent intent) {
        if (intent == null || !ACTION_SCREEN.equals(intent.getAction()) || intent.getData() == null) return null;
        if ((intent.getFlags() & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0) return null;
        String screen = intent.getData().getSchemeSpecificPart();
        return screen != null && screen.matches("#/[A-Za-z0-9/_.-]{1,200}") ? screen : null;
    }

    private String versionName() {
        try {
            return getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
        } catch (Exception e) {
            return "1";
        }
    }

    private void openStart(String screen) {
        String server = server();
        web.loadUrl(server == null ? SETUP_PAGE : server + "/" + (screen == null ? "" : screen));
    }

    private String server() {
        return prefs.getString(KEY_SERVER, null);
    }

    /** The page draws edge to edge; padding keeps it between the status bar, navigation bar and keyboard. */
    private void fitBetweenBars() {
        Window window = getWindow();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            window.setDecorFitsSystemWindows(false);
            window.setStatusBarColor(Color.TRANSPARENT);
            window.setNavigationBarColor(Color.TRANSPARENT);
            root.setOnApplyWindowInsetsListener((view, insets) -> {
                Insets bars = insets.getInsets(WindowInsets.Type.systemBars()
                        | WindowInsets.Type.displayCutout() | WindowInsets.Type.ime());
                view.setPadding(bars.left, bars.top, bars.right, bars.bottom);
                return WindowInsets.CONSUMED;
            });
        } else {
            root.setFitsSystemWindows(true);
        }
    }

    /** The bars take the page background of the chosen theme (the page calls this through the bridge). */
    @SuppressWarnings("deprecation")
    private void applyBarColour(int colour) {
        root.setBackgroundColor(colour);
        if (cover == null) web.setBackgroundColor(colour);
        boolean light = (0.299 * Color.red(colour) + 0.587 * Color.green(colour) + 0.114 * Color.blue(colour)) > 150;
        Window window = getWindow();
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.R) {
            int both = WindowInsetsController.APPEARANCE_LIGHT_STATUS_BARS
                    | WindowInsetsController.APPEARANCE_LIGHT_NAVIGATION_BARS;
            WindowInsetsController controller = window.getInsetsController();
            if (controller != null) controller.setSystemBarsAppearance(light ? both : 0, both);
        } else {
            window.setStatusBarColor(colour);
            window.setNavigationBarColor(colour);
            int flags = window.getDecorView().getSystemUiVisibility();
            int lightFlags = View.SYSTEM_UI_FLAG_LIGHT_STATUS_BAR;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) lightFlags |= View.SYSTEM_UI_FLAG_LIGHT_NAVIGATION_BAR;
            window.getDecorView().setSystemUiVisibility(light ? flags | lightFlags : flags & ~lightFlags);
        }
    }

    /** "chonk.example.ts.net:8449/" -> "https://chonk.example.ts.net:8449"; null when it is no web address. */
    static String normalise(String typed) {
        if (typed == null) return null;
        String text = typed.trim();
        if (text.isEmpty()) return null;
        if (!text.matches("(?i)^https?://.*")) text = "https://" + text;
        Uri uri = Uri.parse(text);
        if (uri.getHost() == null || uri.getHost().isEmpty()) return null;
        String path = uri.getPath() == null ? "" : uri.getPath().replaceAll("/+$", "");
        return uri.getScheme().toLowerCase() + "://" + uri.getEncodedAuthority() + path;
    }

    /**
     * Android gives back to an open keyboard first, which only hides itself. The coach asks for more (setBackPastKeyboard):
     * then this view, which hears of the key before the keyboard does, closes the coach and the keyboard goes with it.
     * The keyboard's own key for hiding does not come through here.
     */
    private class PageView extends WebView {
        private boolean taken;

        PageView() {
            super(MainActivity.this);
        }

        @Override
        public boolean dispatchKeyEventPreIme(KeyEvent event) {
            if (event.getKeyCode() != KeyEvent.KEYCODE_BACK) return super.dispatchKeyEventPreIme(event);
            if (event.getAction() == KeyEvent.ACTION_DOWN && event.getRepeatCount() == 0) taken = backClosesWindow && keyboardOpen();
            if (!taken) return super.dispatchKeyEventPreIme(event);
            if (event.getAction() == KeyEvent.ACTION_UP) {
                taken = false;
                if (!event.isCanceled()) evaluateJavascript("window.sportBack && window.sportBack()", null);
            }
            return true;
        }

        private boolean keyboardOpen() {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.R) return false;
            WindowInsets insets = getRootWindowInsets();
            return insets != null && insets.isVisible(WindowInsets.Type.ime());
        }
    }

    /** Pages of the user's server and the shell's own pages stay in the app; every other link opens the browser. */
    private boolean belongsToApp(Uri uri) {
        if ("file".equals(uri.getScheme())) return true;
        String server = server();
        if (server == null) return false;
        Uri home = Uri.parse(server);
        return home.getScheme().equalsIgnoreCase(uri.getScheme())
                && home.getEncodedAuthority().equalsIgnoreCase(uri.getEncodedAuthority());
    }

    private class Bridge {
        @JavascriptInterface
        public String getServer() {
            String server = server();
            return server == null ? "" : server;
        }

        /** From the setup page. Returns false when the text is no web address. */
        @JavascriptInterface
        public boolean saveServer(String typed) {
            String server = normalise(typed);
            if (server == null) return false;
            if (!server.equals(server())) SportWidget.later(() -> {
                WidgetData.clear(getApplicationContext());
                SportWidget.showAll(getApplicationContext());
            });
            prefs.edit().putString(KEY_SERVER, server).apply();
            runOnUiThread(() -> {
                web.clearHistory();
                web.loadUrl(server + "/");
            });
            return true;
        }

        @JavascriptInterface
        public void retry() {
            runOnUiThread(() -> openStart(null));
        }

        @JavascriptInterface
        public void setBarColour(String hex) {
            try {
                int colour = Color.parseColor(hex);
                prefs.edit().putInt(KEY_BAR, colour).apply();
                runOnUiThread(() -> { if (cover == null) applyBarColour(colour); });
            } catch (IllegalArgumentException ignored) {
                // Not a colour: keep the current one.
            }
        }

        /** While the coach is open (js/components/coach-card.js). */
        @JavascriptInterface
        public void setBackPastKeyboard(boolean on) {
            backClosesWindow = on;
        }

        /** While a session runs (js/stay-awake.js). Android lets go by itself once the app is out of sight. */
        @JavascriptInterface
        public void setStayAwake(boolean on) {
            forServerPage(() -> stayAwake(on));
        }

        // An endurance workout that runs (js/endurance-run.js). The phone keeps time, rings and speaks, also while it is
        // locked; what is tapped outside of the page comes back through window.sportRun(json).

        /** The running workout, after every change. */
        @JavascriptInterface
        public void runSet(String json) {
            forServerPage(() -> {
                if (!RunService.set(MainActivity.this, json)) tellWorkout();
                askForNotices();
            });
        }

        @JavascriptInterface
        public void runClear() {
            forServerPage(() -> RunService.clear(MainActivity.this));
        }

        /** Asks for the phone's own copy, answered through window.sportRun(json). */
        @JavascriptInterface
        public void runAsk() {
            forServerPage(MainActivity.this::tellWorkout);
        }

        /** The average of the strap in this workout, or 0. */
        @JavascriptInterface
        public int runPulse(String id) {
            RunState run = RunService.state(MainActivity.this);
            return run == null || !run.id.equals(id) ? 0 : run.average();
        }

        // The heart rate strap (js/components/strap.js), told through window.sportStrap({ state, name, bpm, found }).

        @JavascriptInterface
        public void strapAsk() {
            forServerPage(MainActivity.this::tellStrap);
        }

        /** While the window with the straps is open. Asks for what Android wants to be asked for. */
        @JavascriptInterface
        public void strapSearch(boolean on) {
            forServerPage(() -> {
                if (on) searchStrap(true);
                else HeartStrap.of(MainActivity.this).search(false);
            });
        }

        @JavascriptInterface
        public void strapUse(String id) {
            forServerPage(() -> HeartStrap.of(MainActivity.this).use(id));
        }

        @JavascriptInterface
        public void strapForget() {
            forServerPage(() -> HeartStrap.of(MainActivity.this).forget());
        }

        // The home screen widgets (js/phone-widgets.js): what they show, and the pictures of the movements.

        @JavascriptInterface
        public void setWidgets(String json) {
            forServerPage(() -> SportWidget.later(() -> {
                WidgetData.save(getApplicationContext(), json);
                SportWidget.showAll(getApplicationContext());
            }));
        }

        /** This APK lays the figure over a picture of its landscape. Older ones do not have this method. */
        @JavascriptInterface
        public boolean widgetScenes() {
            return true;
        }

        /** Which pictures the phone has: { name: tag }. */
        @JavascriptInterface
        public String widgetPictures() {
            return WidgetData.pictures(MainActivity.this);
        }

        @JavascriptInterface
        public void setWidgetPicture(String name, String tag, String base64) {
            forServerPage(() -> SportWidget.later(() -> {
                boolean shown = WidgetData.savePicture(getApplicationContext(), name, tag, base64);
                if (shown) SportWidget.showAll(getApplicationContext());
            }));
        }

        // A newer APK (js/components/app-update.js). The page is told through window.sportUpdateReady().

        /** The update that waits, {"version", "news"}, or "". */
        @JavascriptInterface
        public String update() {
            String ready = Updater.ready();
            return ready == null ? "" : ready;
        }

        /** The version of this APK, such as "1.0.40". */
        @JavascriptInterface
        public String version() {
            return Updater.own(getApplicationContext()).versionName;
        }

        /** Looks for a newer APK now; answered through window.sportUpdateSearched(worked), update() then has it. */
        @JavascriptInterface
        public void searchUpdate() {
            forServerPage(() -> Updater.search(MainActivity.this, worked -> forServerPage(() ->
                    web.evaluateJavascript("window.sportUpdateSearched && window.sportUpdateSearched(" + worked + ")", null))));
        }

        @JavascriptInterface
        public void installUpdate() {
            forServerPage(MainActivity.this::installUpdate);
        }

        // Copies of the server's backups (js/components/phone-backup.js), answered like the calls of Health Connect below.

        @JavascriptInterface
        public void backupList(String call) {
            forServerPage(() -> answer(call, () -> new BackupKeeper(getApplicationContext()).list()));
        }

        @JavascriptInterface
        public void backupLoad(String call, String name) {
            forServerPage(() -> answer(call, () -> new BackupKeeper(getApplicationContext()).load(server(), name)));
        }

        @JavascriptInterface
        public void backupDrop(String call, String name) {
            forServerPage(() -> answer(call, () -> new BackupKeeper(getApplicationContext()).drop(name)));
        }

        /** For the setup page, where there is no server: the newest copy, or "". */
        @JavascriptInterface
        public String backupNewest() {
            JSONArray names = new BackupKeeper(getApplicationContext()).list();
            return names.length() == 0 ? "" : names.optString(names.length() - 1);
        }

        /** Android's own window asks where to, then the copy goes there; a toast says how it went. */
        @JavascriptInterface
        public void backupSave(String name) {
            runOnUiThread(() -> saveCopy(name));
        }

        // Health Connect (js/components/health-sync.js). Each call is answered later through
        // window.sportHealthReply(call, { value } or { error }).

        @JavascriptInterface
        public boolean healthAvailable() {
            return "ready".equals(healthStatus());
        }

        /** "ready"; "missing": the phone needs the Health Connect app or a newer one, see healthInstall; "none". */
        @JavascriptInterface
        public String healthStatus() {
            return MainActivity.this.healthStatus();
        }

        /** Health Connect in the Play Store (Android 9 to 13; later it is part of Android). */
        @JavascriptInterface
        public void healthInstall() {
            forServerPage(() -> {
                Uri store = Uri.parse("https://play.google.com/store/apps/details?id=" + HEALTH_APP);
                try {
                    startActivity(new Intent(Intent.ACTION_VIEW, store).setPackage("com.android.vending"));
                } catch (ActivityNotFoundException noStore) {
                    try {
                        startActivity(new Intent(Intent.ACTION_VIEW, store));
                    } catch (ActivityNotFoundException ignored) {
                        // Nothing on the phone opens it.
                    }
                }
            });
        }

        @JavascriptInterface
        public void healthGranted(String call) {
            forHealth(() -> answer(call, () -> health.mayRead()));
        }

        /** Shows Android's permission screen. After two refusals Android answers no without showing it. */
        @JavascriptInterface
        public void healthAsk(String call) {
            forHealth(() -> askHealth(call, HealthReader.PERMISSIONS, ASK_HEALTH));
        }

        @JavascriptInterface
        public void healthList(String call) {
            forHealth(() -> answer(call, () -> health.list()));
        }

        @JavascriptInterface
        public void healthDetails(String call, String id) {
            forHealth(() -> answer(call, () -> health.details(id)));
        }

        // The other way (js/components/health-export.js): workouts logged in the app, for other apps on the phone.

        @JavascriptInterface
        public void healthExportGranted(String call) {
            forHealth(() -> answer(call, () -> healthWriter.mayWrite()));
        }

        @JavascriptInterface
        public void healthExportAsk(String call) {
            forHealth(() -> askHealth(call, HealthWriter.PERMISSIONS, ASK_HEALTH_EXPORT));
        }

        @JavascriptInterface
        public void healthExport(String call, String wanted) {
            forHealth(() -> answer(call, () -> healthWriter.write(wanted)));
        }

        /** This app's page in the phone's Health Connect settings, or their first page where Android keeps it to itself. */
        @JavascriptInterface
        public void healthSettings() {
            forHealth(() -> {
                Intent[] pages = healthIsPartOfAndroid()
                        ? new Intent[] {
                                new Intent(HealthConnectManager.ACTION_MANAGE_HEALTH_PERMISSIONS)
                                        .putExtra(Intent.EXTRA_PACKAGE_NAME, getPackageName()),
                                new Intent("android.health.connect.action.HEALTH_HOME_SETTINGS"),
                        }
                        : new Intent[] { new Intent("androidx.health.ACTION_HEALTH_CONNECT_SETTINGS").setPackage(HEALTH_APP) };
                for (Intent page : pages) {
                    try {
                        startActivity(page);
                        return;
                    } catch (ActivityNotFoundException | SecurityException ignored) {
                        // The phone has no such page, or only its own apps may open it.
                    }
                }
            });
        }
    }

    private void stayAwake(boolean on) {
        wantsAwake = on;
        if (on && cover == null) getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
    }

    // ---- a workout that runs

    private void tellWorkout() {
        RunState run = RunService.state(this);
        tellPage("sportRun", run == null ? "null" : run.json());
    }

    private void tellStrap() {
        tellPage("sportStrap", HeartStrap.of(this).view().toString());
    }

    private void tellPage(String name, String json) {
        forServerPage(() -> web.evaluateJavascript("window." + name + " && window." + name + "(" + json + ")", null));
    }

    /** While a workout runs this app may lie over the lock screen, but only its cover is seen there. */
    @SuppressWarnings("deprecation")
    private void followWorkout() {
        boolean runs = RunService.state(this) != null;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) setShowWhenLocked(runs);
        else if (runs) getWindow().addFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
        else getWindow().clearFlags(WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED);
        coverWhenLocked();
    }

    private boolean locked() {
        return ((KeyguardManager) getSystemService(KEYGUARD_SERVICE)).isKeyguardLocked();
    }

    /**
     * The cover comes as soon as the screen goes off, so that the page is never seen over the lock screen, and goes only
     * once the phone is unlocked, also when the workout ended meanwhile.
     */
    private void coverWhenLocked() {
        boolean off = !((PowerManager) getSystemService(POWER_SERVICE)).isInteractive();
        boolean wanted = cover != null ? off || locked() : RunService.state(this) != null && (off || locked());
        if (wanted == (cover != null)) return;
        if (wanted) {
            cover = new RunCover(this, this::unlock);
            web.setVisibility(View.INVISIBLE);
            root.addView(cover, new FrameLayout.LayoutParams(
                    FrameLayout.LayoutParams.MATCH_PARENT, FrameLayout.LayoutParams.MATCH_PARENT));
            applyBarColour(Color.BLACK);
        } else {
            root.removeView(cover);
            cover = null;
            web.setVisibility(View.VISIBLE);
            applyBarColour(prefs.getInt(KEY_BAR, getColor(R.color.page)));
        }
        stayAwake(wantsAwake);
    }

    private void unlock() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        ((KeyguardManager) getSystemService(KEYGUARD_SERVICE)).requestDismissKeyguard(this, new KeyguardManager.KeyguardDismissCallback() {
            @Override
            public void onDismissSucceeded() {
                coverWhenLocked();
            }
        });
    }

    /** For the lock screen, once: the workout runs also without. */
    private void askForNotices() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || prefs.getBoolean(KEY_NOTICES_ASKED, false)
                || checkSelfPermission(Manifest.permission.POST_NOTIFICATIONS) == PackageManager.PERMISSION_GRANTED) return;
        prefs.edit().putBoolean(KEY_NOTICES_ASKED, true).apply();
        requestPermissions(new String[] { Manifest.permission.POST_NOTIFICATIONS }, ASK_NOTICES);
    }

    private void searchStrap(boolean ask) {
        HeartStrap strap = HeartStrap.of(this);
        if (ask && strap.possible() && !strap.mayUse()) requestPermissions(HeartStrap.permissions(), ASK_STRAP);
        else if (ask && strap.possible() && !strap.switchedOn()) {
            try {
                startActivityForResult(new Intent(BluetoothAdapter.ACTION_REQUEST_ENABLE), ASK_BLUETOOTH);
            } catch (ActivityNotFoundException | SecurityException e) {
                strap.search(true);
            }
        } else strap.search(true);
    }

    /** Runs what the page asks for, but only for a page of the user's own server. */
    private void forServerPage(Runnable call) {
        runOnUiThread(() -> {
            if (isDestroyed()) return;
            String url = web.getUrl();
            if (url == null || url.startsWith("file:") || !belongsToApp(Uri.parse(url))) return;
            call.run();
        });
    }

    /** The first time, Android wants the user to allow this app to install; onActivityResult then goes on. */
    private void installUpdate() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O && !getPackageManager().canRequestPackageInstalls()) {
            try {
                startActivityForResult(new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                        Uri.parse("package:" + getPackageName())), ASK_INSTALL);
            } catch (ActivityNotFoundException e) {
                sayUpdateFailed();
            }
            return;
        }
        Updater.install(this, () -> runOnUiThread(this::sayUpdateFailed));
    }

    private void sayUpdateFailed() {
        Toast.makeText(getApplicationContext(), R.string.update_failed, Toast.LENGTH_LONG).show();
    }

    private static boolean healthIsPartOfAndroid() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.UPSIDE_DOWN_CAKE;
    }

    /** Asked anew each time: on Android 13 and older the app for it can be installed while this one is open. */
    private synchronized String healthStatus() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return "none";
        int status = HealthConnectClient.getSdkStatus(this);
        if (status == HealthConnectClient.SDK_UNAVAILABLE_PROVIDER_UPDATE_REQUIRED) return "missing";
        if (status != HealthConnectClient.SDK_AVAILABLE) return "none";
        if (health == null) {
            health = new HealthReader(getApplicationContext());
            healthWriter = new HealthWriter(getApplicationContext(), health);
        }
        return "ready";
    }

    private void forHealth(Runnable call) {
        if ("ready".equals(healthStatus())) forServerPage(call);
    }

    /** Android's own permission screen, or the one of the Health Connect app. */
    private void askHealth(String call, String[] permissions, int request) {
        pendingHealth = call;
        if (healthIsPartOfAndroid()) {
            requestPermissions(permissions, request);
            return;
        }
        try {
            startActivityForResult(PermissionController.createRequestPermissionResultContract()
                    .createIntent(this, HealthReader.setOf(permissions)), request);
        } catch (ActivityNotFoundException | SecurityException e) {
            healthAsked(request);
        }
    }

    private void healthAsked(int request) {
        if ((request != ASK_HEALTH && request != ASK_HEALTH_EXPORT) || pendingHealth == null) return;
        String call = pendingHealth;
        pendingHealth = null;
        answer(call, () -> request == ASK_HEALTH ? health.mayRead() : healthWriter.mayWrite());
    }

    private void saveCopy(String name) {
        if (isDestroyed() || !new BackupKeeper(this).has(name)) return;
        copyToSave = name;
        try {
            startActivityForResult(new Intent(Intent.ACTION_CREATE_DOCUMENT).addCategory(Intent.CATEGORY_OPENABLE)
                    .setType("application/zip").putExtra(Intent.EXTRA_TITLE, name + ".zip"), SAVE_COPY);
        } catch (ActivityNotFoundException e) {
            copyToSave = null;
            Toast.makeText(this, R.string.copy_failed, Toast.LENGTH_LONG).show();
        }
    }

    private void copyPlaced(Uri place) {
        String name = copyToSave;
        copyToSave = null;
        if (place == null || name == null) return;
        Context app = getApplicationContext();
        background.execute(() -> {
            int said = R.string.copy_saved;
            try {
                new BackupKeeper(app).save(app, name, place);
            } catch (IOException | RuntimeException e) {
                said = R.string.copy_failed;
            }
            int text = said;
            runOnUiThread(() -> Toast.makeText(app, text, Toast.LENGTH_LONG).show());
        });
    }

    private interface HealthCall {
        Object run() throws Exception;
    }

    private void answer(String call, HealthCall work) {
        background.execute(() -> {
            JSONObject reply = new JSONObject();
            try {
                try {
                    reply.put("value", work.run());
                } catch (Exception e) {
                    reply.put("error", String.valueOf(e.getMessage()));
                }
            } catch (org.json.JSONException impossible) {
                return;
            }
            String script = "window.sportHealthReply && window.sportHealthReply("
                    + JSONObject.quote(call) + "," + reply + ")";
            forServerPage(() -> web.evaluateJavascript(script, null));
        });
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] results) {
        if (requestCode == ASK_STRAP) searchStrap(HeartStrap.of(this).mayUse());
        healthAsked(requestCode);
    }

    private class ShellClient extends WebViewClient {
        @Override
        public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
            Uri uri = request.getUrl();
            if (belongsToApp(uri)) return false;
            try {
                startActivity(new Intent(Intent.ACTION_VIEW, uri));
            } catch (ActivityNotFoundException ignored) {
                // Nothing on the phone opens it.
            }
            return true;
        }

        @Override
        public void onReceivedError(WebView view, WebResourceRequest request, WebResourceError error) {
            if (!request.isForMainFrame() || "file".equals(request.getUrl().getScheme())) return;
            String reason = String.valueOf(error.getDescription());
            view.loadUrl(SETUP_PAGE + "?error=" + Uri.encode(reason));
        }

        @Override
        public void onPageStarted(WebView view, String url, Bitmap favicon) {
            webAppShown = false;
            backClosesWindow = false;
            stayAwake(false); // the new page asks for it again
        }

        @Override
        public void onPageFinished(WebView view, String url) {
            webAppShown = url != null && !url.startsWith("file:") && belongsToApp(Uri.parse(url));
            CookieManager.getInstance().flush();
        }
    }

    private class ShellChrome extends WebChromeClient {
        /** The FIT upload on Activities: any file, the server checks what it is. */
        @Override
        public boolean onShowFileChooser(WebView view, ValueCallback<Uri[]> callback, FileChooserParams params) {
            if (pendingFiles != null) pendingFiles.onReceiveValue(null);
            pendingFiles = callback;
            Intent pick = new Intent(Intent.ACTION_GET_CONTENT);
            pick.addCategory(Intent.CATEGORY_OPENABLE);
            pick.setType("*/*");
            pick.putExtra(Intent.EXTRA_ALLOW_MULTIPLE, params.getMode() == FileChooserParams.MODE_OPEN_MULTIPLE);
            try {
                startActivityForResult(Intent.createChooser(pick, null), PICK_FILE);
            } catch (ActivityNotFoundException e) {
                pendingFiles = null;
                callback.onReceiveValue(null);
                return false;
            }
            return true;
        }
    }

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        if (requestCode == ASK_INSTALL) { // the result code says nothing on some phones
            if (getPackageManager().canRequestPackageInstalls()) installUpdate();
            return;
        }
        if (requestCode == ASK_BLUETOOTH) {
            searchStrap(false);
            return;
        }
        if (requestCode == SAVE_COPY) {
            copyPlaced(resultCode == RESULT_OK && data != null ? data.getData() : null);
            return;
        }
        if (requestCode == ASK_HEALTH || requestCode == ASK_HEALTH_EXPORT) {
            healthAsked(requestCode);
            return;
        }
        if (requestCode != PICK_FILE || pendingFiles == null) {
            super.onActivityResult(requestCode, resultCode, data);
            return;
        }
        Uri[] picked = null;
        if (resultCode == RESULT_OK && data != null) {
            if (data.getClipData() != null) {
                picked = new Uri[data.getClipData().getItemCount()];
                for (int i = 0; i < picked.length; i++) picked[i] = data.getClipData().getItemAt(i).getUri();
            } else if (data.getData() != null) {
                picked = new Uri[] { data.getData() };
            }
        }
        pendingFiles.onReceiveValue(picked);
        pendingFiles = null;
    }

    @Override
    @SuppressWarnings("deprecation")
    public void onBackPressed() {
        if (cover != null) return; // over the lock screen
        // An open window of the web app (a sheet, the coach) closes first; only then does back leave the page.
        web.evaluateJavascript("Boolean(window.sportBack && window.sportBack())", closed -> {
            if ("true".equals(closed)) return;
            if (web.canGoBack()) web.goBack();
            else super.onBackPressed();
        });
    }

    @Override
    protected void onSaveInstanceState(Bundle outState) {
        super.onSaveInstanceState(outState);
        web.saveState(outState);
        outState.putString(KEY_COPY, copyToSave);
    }

    @Override
    protected void onStart() {
        super.onStart();
        coverWhenLocked();
        Updater.look(this, () -> forServerPage(() ->
                web.evaluateJavascript("window.sportUpdateReady && window.sportUpdateReady()", null)));
    }

    @Override
    protected void onResume() {
        super.onResume();
        coverWhenLocked();
    }

    @Override
    protected void onPause() {
        super.onPause();
        coverWhenLocked();
        CookieManager.getInstance().flush();
    }

    @Override
    protected void onStop() {
        super.onStop();
        coverWhenLocked();
    }

    @Override
    public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        coverWhenLocked();
    }

    @Override
    protected void onDestroy() {
        unregisterReceiver(unlocked);
        if (RunService.page == workoutTapped) RunService.page = null;
        if (RunService.follow == workoutChanged) RunService.follow = null;
        HeartStrap strap = HeartStrap.of(this);
        if (strap.page == strapHeard) {
            strap.search(false);
            strap.page = null;
        }
        background.shutdownNow();
        web.destroy();
        super.onDestroy();
    }
}
