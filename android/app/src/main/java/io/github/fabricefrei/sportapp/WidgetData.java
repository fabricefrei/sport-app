package io.github.fabricefrei.sportapp;

import android.content.Context;
import android.content.SharedPreferences;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.util.Base64;
import android.webkit.CookieManager;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.SimpleDateFormat;
import java.util.Date;
import java.util.Locale;

/**
 * What the home screen widgets show, kept on the phone: the next two weeks day by day, the running session, the
 * theme's colours and the pictures of each movement. The web app hands all of it over while it is open
 * (frontend/js/phone-widgets.js); in between only the days are asked for again, with the sign-in of the web app.
 */
final class WidgetData {

    private static final String PICTURES = "widgetPictures"; // preferences: picture -> which version and colour it has
    private static final String PLACE = "Place"; // after the name of a movement: its picture without the person
    private static final String TRIED = "lastTry";
    private static final long PAUSE_MS = 5 * 60 * 1000; // both widgets are woken at the same time: one asks
    // Asked for in a broadcast, which has ten seconds.
    private static final int CONNECT_MS = 4000;
    private static final int READ_MS = 4000;
    private static final int MOST_BYTES = 512 * 1024;
    private static final Object LOCK = new Object();

    // Before the app was opened with this version: the default theme and nothing to show yet.
    private static final String COLOURS = "{\"from\":\"#A347C9\",\"to\":\"#5B1391\",\"surface\":\"#FFFFFF\",\"accent\":\"#8138B4\","
            + "\"onAccent\":\"#FFFFFF\",\"accentWeak\":\"#F2E5FF\",\"accentStrong\":\"#671797\"}";
    private static final String START = "{\"days\":[],\"coach\":true,\"mode\":\"light\",\"light\":" + COLOURS + ",\"dark\":" + COLOURS
            + ",\"font\":\"Outfit\",\"displayFont\":\"Outfit\",\"displayWeight\":600}";
    private static final String NOTHING = "{\"state\":\"empty\",\"tag\":\"Sport\",\"title\":\"Open the app\",\"meta\":\"to see your training here\","
            + "\"short\":\"to see your training\",\"href\":\"#/today\",\"button\":{\"label\":\"Open Sport\",\"href\":\"#/today\"},"
            + "\"quick\":{\"label\":\"Sport\",\"sub\":\"Open the app\",\"href\":\"#/today\",\"starts\":false},\"picture\":\"unknown\"}";

    private WidgetData() {
    }

    private static File folder(Context context) {
        File folder = new File(context.getFilesDir(), "widgets");
        folder.mkdirs();
        return folder;
    }

    static JSONObject read(Context context) {
        synchronized (LOCK) {
            try (InputStream in = new FileInputStream(new File(folder(context), "state.json"))) {
                return new JSONObject(text(in));
            } catch (IOException | JSONException e) {
                try {
                    return new JSONObject(START);
                } catch (JSONException impossible) {
                    throw new IllegalStateException(impossible);
                }
            }
        }
    }

    /** From the page. Text that is no JSON object is left out. */
    static void save(Context context, String json) {
        try {
            write(context, new JSONObject(json));
        } catch (JSONException ignored) {
            // Not from our page: keep what is there.
        }
    }

    /** Another server: what the last one planned is gone; the pictures are the same everywhere. */
    static void clear(Context context) {
        synchronized (LOCK) {
            new File(folder(context), "state.json").delete();
        }
    }

    private static void write(Context context, JSONObject state) {
        synchronized (LOCK) {
            put(new File(folder(context), "state.json"), state.toString().getBytes(StandardCharsets.UTF_8));
        }
    }

    /** Written beside and then moved into place, so that a widget never reads half a file. */
    private static boolean put(File file, byte[] bytes) {
        File fresh = new File(file.getPath() + ".new");
        try (FileOutputStream out = new FileOutputStream(fresh)) {
            out.write(bytes);
        } catch (IOException e) {
            return false;
        }
        return fresh.renameTo(file);
    }

    /** What to show now: the running session, else the entry of this day. */
    static JSONObject entry(JSONObject state, long now) {
        JSONObject live = state.optJSONObject("live");
        if (live != null && now < live.optLong("until")) return live;
        String today = new SimpleDateFormat("yyyy-MM-dd", Locale.US).format(new Date(now));
        JSONArray days = state.optJSONArray("days");
        for (int i = 0; days != null && i < days.length(); i++) {
            JSONObject day = days.optJSONObject(i);
            if (day != null && today.equals(day.optString("date"))) return day;
        }
        try {
            return new JSONObject(NOTHING);
        } catch (JSONException impossible) {
            throw new IllegalStateException(impossible);
        }
    }

    // ---- pictures

    private static SharedPreferences tags(Context context) {
        return context.getSharedPreferences(PICTURES, Context.MODE_PRIVATE);
    }

    private static File file(Context context, String name) {
        return new File(folder(context), name + ".png");
    }

    static String pictures(Context context) {
        JSONObject has = new JSONObject();
        for (String name : tags(context).getAll().keySet()) {
            try {
                if (file(context, name).exists()) has.put(name, tags(context).getString(name, ""));
            } catch (JSONException impossible) {
                // A text under a name always fits.
            }
        }
        return has.toString();
    }

    /** From the page. True when the widget shows this picture now. */
    static boolean savePicture(Context context, String name, String tag, String base64) {
        if (!name.matches("[A-Za-z]{1,32}")) return false;
        byte[] picture;
        try {
            picture = Base64.decode(base64, Base64.DEFAULT);
        } catch (IllegalArgumentException e) {
            return false;
        }
        if (!put(file(context, name), picture)) return false;
        tags(context).edit().putString(name, tag).apply();
        JSONObject state = read(context);
        String movement = movement(state, entry(state, System.currentTimeMillis()));
        return name.equals("unknown") || name.equals(movement) || name.equals(movement + PLACE);
    }

    static String movement(JSONObject state, JSONObject entry) {
        String key = entry.optString("picture");
        JSONObject movements = state.optJSONObject("movements");
        return movements == null ? key : movements.optString(key, key);
    }

    /** The movement alone: a picture painted for a second kind of training says so in its name ("yogaForOther"). */
    static String figure(JSONObject state, JSONObject entry) {
        return movement(state, entry).replaceFirst("For[A-Z][a-z]+$", "");
    }

    /** The picture of an entry; one the phone does not have yet is that of a sport nobody has drawn, or none (null). */
    static Bitmap picture(Context context, JSONObject state, JSONObject entry) {
        String name = movement(state, entry);
        Bitmap found = name.matches("[A-Za-z]{1,32}") ? BitmapFactory.decodeFile(file(context, name).getPath()) : null;
        return found != null ? found : BitmapFactory.decodeFile(file(context, "unknown").getPath());
    }

    /** The landscape of an entry without the person, who moves over it; null when the phone does not have it yet. */
    static Bitmap place(Context context, JSONObject state, JSONObject entry) {
        String name = movement(state, entry);
        return name.matches("[A-Za-z]{1,32}") ? BitmapFactory.decodeFile(file(context, name + PLACE).getPath()) : null;
    }

    // ---- asking the server

    /** Asks for the days again. Without a connection, or from an older server, everything stays as it is. */
    static void refresh(Context context) {
        SharedPreferences prefs = context.getSharedPreferences(MainActivity.PREFS, Context.MODE_PRIVATE);
        String server = prefs.getString(MainActivity.KEY_SERVER, null);
        long now = System.currentTimeMillis();
        synchronized (LOCK) {
            if (server == null || Math.abs(now - prefs.getLong(TRIED, 0)) < PAUSE_MS) return;
            prefs.edit().putLong(TRIED, now).apply();
        }
        HttpURLConnection call = null;
        try {
            String cookie = CookieManager.getInstance().getCookie(server);
            if (cookie == null) return;
            call = (HttpURLConnection) new URL(server + "/api/widget").openConnection();
            call.setConnectTimeout(CONNECT_MS);
            call.setReadTimeout(READ_MS);
            call.setInstanceFollowRedirects(false); // the sign-in goes to this server only
            call.setRequestProperty("Cookie", cookie);
            int status = call.getResponseCode();
            if (status == HttpURLConnection.HTTP_OK) {
                keep(context, new JSONObject(text(call.getInputStream())));
            } else if (status == HttpURLConnection.HTTP_UNAUTHORIZED) {
                keep(context, new JSONObject("{\"days\":[],\"coach\":true}")); // signed out
            }
        } catch (Exception ignored) {
            // Tailscale is off, the server is down or the phone has no WebView right now: the next try is in half an hour.
        } finally {
            if (call != null) call.disconnect();
        }
    }

    private static void keep(Context context, JSONObject answer) throws JSONException {
        JSONArray days = answer.getJSONArray("days");
        synchronized (LOCK) {
            JSONObject state = read(context);
            state.put("days", days).put("coach", answer.optBoolean("coach", true));
            if (days.length() == 0) state.remove("live");
            write(context, state);
        }
    }

    private static String text(InputStream in) throws IOException {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] part = new byte[8192];
        for (int n; (n = in.read(part)) > 0; ) {
            out.write(part, 0, n);
            if (out.size() > MOST_BYTES) throw new IOException("too long");
        }
        return new String(out.toByteArray(), StandardCharsets.UTF_8);
    }
}
