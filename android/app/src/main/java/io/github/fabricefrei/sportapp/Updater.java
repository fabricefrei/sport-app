package io.github.fabricefrei.sportapp;

import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageInfo;
import android.content.pm.PackageInstaller;
import android.content.pm.PackageManager;
import android.content.pm.Signature;
import android.os.Build;
import android.text.format.DateUtils;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.InputStreamReader;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.function.Consumer;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipFile;

/**
 * Keeps this APK up to date without a store. When the app opens, at most once a day, it asks GitHub for the latest
 * release (tag "v1.0.<versionCode>", one APK each, .github/workflows/android.yml), loads a newer APK into the cache and
 * checks it. The web app then offers it (js/components/app-update.js); Android asks once more and installs.
 * Without a connection nothing is said. An app installed by Obtainium or a store is updated by that one. Settings can
 * search at any time, whoever installed the app.
 */
final class Updater {

    private static final String LATEST = "https://api.github.com/repos/fabricefrei/sport-app/releases/latest";
    private static final Pattern TAG = Pattern.compile("v(?:\\d+\\.)*(\\d+)");
    private static final String KEY_ASKED = "updateAsked";
    private static final String KEY_REFUSED = "updateRefused"; // a release whose APK did not pass: not loaded again
    private static final String NEWS = "assets/whats-new.txt";
    private static final Set<String> STORES = new HashSet<>(Arrays.asList(
            "dev.imranr.obtainium", "dev.imranr.obtainium.fdroid", "org.fdroid.fdroid", "org.fdroid.basic",
            "com.looker.droidify", "com.machiav3lli.fdroid", "com.aurora.store", "com.android.vending"));

    /** One thing at a time, also when the activity is made anew during a download. */
    private static final ExecutorService ONE = Executors.newSingleThreadExecutor();

    /** The checked APK that waits: {"version", "news": [...]}; null when there is none. */
    private static volatile String ready;

    private Updater() { }

    static String ready() {
        return ready;
    }

    /** Runs `found` (on another thread) when an update waits: one loaded before at once, a new one once it is here. */
    static void look(Context context, Runnable found) {
        Context app = context.getApplicationContext();
        ONE.execute(() -> {
            if (fromStore(app)) return;
            ready = offer(app);
            if (ready != null) found.run();
            try {
                if (load(app, false)) {
                    ready = offer(app);
                    if (ready != null) found.run();
                }
            } catch (IOException | JSONException noAnswer) {
                // No connection, or not GitHub that answered: the next opening asks again.
            }
        });
    }

    /** The user asked for it. Answers (on another thread) whether that worked; ready() then says if there is an update. */
    static void search(Context context, Consumer<Boolean> answer) {
        Context app = context.getApplicationContext();
        ONE.execute(() -> {
            boolean worked = true;
            try {
                load(app, true);
            } catch (IOException | JSONException noAnswer) {
                worked = false;
            }
            ready = offer(app);
            answer.accept(worked);
        });
    }

    /** Hands the APK to Android, which asks the user (UpdateReceiver). Runs `failed` when that was not possible. */
    static void install(Context context, Runnable failed) {
        Context app = context.getApplicationContext();
        ONE.execute(() -> {
            try {
                if (!isUpdate(app, apk(app))) throw new IOException("no update here");
                hand(app, apk(app));
            } catch (IOException | RuntimeException e) {
                failed.run();
            }
        });
    }

    private static File apk(Context app) {
        return new File(app.getCacheDir(), "update.apk");
    }

    private static SharedPreferences prefs(Context app) {
        return app.getSharedPreferences(MainActivity.PREFS, Context.MODE_PRIVATE);
    }

    private static boolean fromStore(Context app) {
        try {
            PackageManager packages = app.getPackageManager();
            String by = Build.VERSION.SDK_INT >= Build.VERSION_CODES.R
                    ? packages.getInstallSourceInfo(app.getPackageName()).getInstallingPackageName()
                    : packages.getInstallerPackageName(app.getPackageName());
            return STORES.contains(by);
        } catch (PackageManager.NameNotFoundException | IllegalArgumentException e) {
            return false;
        }
    }

    // --- Asking and loading

    /** True when a newer release was loaded and passed. By itself (not `asked`) once a day, a refused APK never again. */
    private static boolean load(Context app, boolean asked) throws IOException, JSONException {
        SharedPreferences prefs = prefs(app);
        if (!asked && DateUtils.isToday(prefs.getLong(KEY_ASKED, 0))) return false;

        HttpURLConnection answer = open(LATEST);
        JSONObject release;
        try {
            int status = answer.getResponseCode();
            prefs.edit().putLong(KEY_ASKED, System.currentTimeMillis()).apply();
            if (status != 200) throw new IOException("status " + status);
            release = new JSONObject(text(answer.getInputStream()));
        } finally {
            answer.disconnect();
        }

        String tag = release.getString("tag_name");
        Matcher number = TAG.matcher(tag);
        if (!number.matches() || (!asked && tag.equals(prefs.getString(KEY_REFUSED, null)))) return false;
        long offered = Long.parseLong(number.group(1));
        PackageInfo waiting = info(app, apk(app));
        if (offered <= own(app).versionCode || (waiting != null && offered <= waiting.versionCode)) return false;

        JSONArray files = release.getJSONArray("assets");
        for (int i = 0; i < files.length(); i++) {
            JSONObject file = files.getJSONObject(i);
            if (!file.getString("name").endsWith(".apk")) continue;
            File part = new File(app.getCacheDir(), "update.part");
            try {
                try {
                    download(file.getString("browser_download_url"), part, file.getLong("size"));
                } catch (IOException e) {
                    prefs.edit().remove(KEY_ASKED).apply(); // cut off: tried again at the next opening
                    throw e;
                }
                if (isUpdate(app, part)) return part.renameTo(apk(app));
                prefs.edit().putString(KEY_REFUSED, tag).apply();
                throw new IOException("not this app's");
            } finally {
                part.delete();
            }
        }
        return false;
    }

    private static HttpURLConnection open(String address) throws IOException {
        HttpURLConnection connection = (HttpURLConnection) new URL(address).openConnection();
        connection.setConnectTimeout(10_000);
        connection.setReadTimeout(30_000);
        connection.setRequestProperty("User-Agent", "sport-app"); // else Android names the phone's model
        return connection;
    }

    private static void download(String address, File to, long size) throws IOException {
        HttpURLConnection answer = open(address);
        try (InputStream in = answer.getInputStream(); OutputStream out = new FileOutputStream(to)) {
            if (copy(in, out, size) != size) throw new IOException("not the whole file");
        } finally {
            answer.disconnect();
        }
    }

    /** Copies at most a little more than `limit`, so an endless answer does not fill the phone. */
    private static long copy(InputStream in, OutputStream out, long limit) throws IOException {
        byte[] buffer = new byte[64 * 1024];
        long total = 0;
        for (int n; total <= limit && (n = in.read(buffer)) != -1; total += n) out.write(buffer, 0, n);
        return total;
    }

    private static String text(InputStream in) throws IOException {
        StringBuilder all = new StringBuilder();
        for (String line : lines(in)) all.append(line).append('\n');
        return all.toString();
    }

    private static List<String> lines(InputStream in) throws IOException {
        List<String> lines = new ArrayList<>();
        try (BufferedReader reader = new BufferedReader(new InputStreamReader(in, StandardCharsets.UTF_8))) {
            for (String line; (line = reader.readLine()) != null; ) lines.add(line);
        }
        return lines;
    }

    // --- Checking

    /** This app, signed with the same key, and newer. Android checks the same again when it installs. */
    private static boolean isUpdate(Context app, File file) {
        PackageInfo update = info(app, file);
        PackageInfo own = own(app);
        return update != null
                && app.getPackageName().equals(update.packageName)
                && update.versionCode > own.versionCode
                && own.signatures != null && own.signatures.length > 0 && update.signatures != null
                && new HashSet<Signature>(Arrays.asList(own.signatures)).equals(new HashSet<>(Arrays.asList(update.signatures)));
    }

    // GET_SIGNATURES: for a file, GET_SIGNING_CERTIFICATES gives nothing on some Android versions.
    @SuppressWarnings("deprecation")
    private static PackageInfo info(Context app, File file) {
        if (!file.exists()) return null;
        return app.getPackageManager().getPackageArchiveInfo(file.getPath(), PackageManager.GET_SIGNATURES);
    }

    @SuppressWarnings("deprecation")
    static PackageInfo own(Context app) {
        try {
            return app.getPackageManager().getPackageInfo(app.getPackageName(), PackageManager.GET_SIGNATURES);
        } catch (PackageManager.NameNotFoundException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    /** What the web app shows about the APK in the cache. One that is no update (any more) is deleted. */
    private static String offer(Context app) {
        File file = apk(app);
        if (!file.exists()) return null;
        if (!isUpdate(app, file)) {
            file.delete();
            return null;
        }
        try {
            return new JSONObject()
                    .put("version", info(app, file).versionName)
                    .put("news", new JSONArray(news(app, file))).toString();
        } catch (JSONException impossible) {
            return null;
        }
    }

    /** The lines of its whats-new.txt that this app's own does not have, so skipped versions are in it too. */
    private static List<String> news(Context app, File file) {
        List<String> news = new ArrayList<>();
        try (ZipFile zip = new ZipFile(file)) {
            ZipEntry entry = zip.getEntry(NEWS);
            if (entry == null) return news;
            List<String> known = lines(app.getAssets().open(NEWS.substring("assets/".length())));
            for (String line : lines(zip.getInputStream(entry))) {
                if (line.startsWith("- ") && !known.contains(line)) news.add(line.substring(2).trim());
            }
        } catch (IOException e) {
            // The update is fine without its news.
        }
        return news;
    }

    // --- Installing

    private static void hand(Context app, File file) throws IOException {
        PackageInstaller installer = app.getPackageManager().getPackageInstaller();
        for (PackageInstaller.SessionInfo old : installer.getMySessions()) installer.abandonSession(old.getSessionId());
        PackageInstaller.SessionParams params =
                new PackageInstaller.SessionParams(PackageInstaller.SessionParams.MODE_FULL_INSTALL);
        params.setAppPackageName(app.getPackageName());
        params.setSize(file.length());
        int id = installer.createSession(params);
        try (PackageInstaller.Session session = installer.openSession(id)) {
            try (InputStream in = new FileInputStream(file);
                 OutputStream out = session.openWrite("sport-app.apk", 0, file.length())) {
                copy(in, out, file.length());
                session.fsync(out);
            }
            int flags = PendingIntent.FLAG_UPDATE_CURRENT; // mutable: Android writes its answer into it
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) flags |= PendingIntent.FLAG_MUTABLE;
            session.commit(PendingIntent.getBroadcast(app, id, new Intent(app, UpdateReceiver.class), flags)
                    .getIntentSender());
        }
    }
}
