package io.github.fabricefrei.sportapp;

import android.content.ContentResolver;
import android.content.ContentUris;
import android.content.ContentValues;
import android.content.Context;
import android.database.Cursor;
import android.net.Uri;
import android.os.Build;
import android.os.Environment;
import android.provider.MediaStore;
import android.webkit.CookieManager;

import org.json.JSONArray;

import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.Set;
import java.util.TreeSet;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Copies of the server's backups in Downloads/Sport App, encrypted by the server (js/components/phone-backup.js says which
 * to load and which to drop). They lie in the shared folder and not with the app, so they are still there when the app is
 * gone, and can be copied to a computer. From Android 10 on an app may put files there without asking for anything, and
 * sees only its own.
 */
final class BackupKeeper {

    private static final String FOLDER = Environment.DIRECTORY_DOWNLOADS + "/Sport App/";
    private static final String NAME = "sport-[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{4}";
    private static final String END = ".backup";
    // An app installed anew does not see the files from before; where one of the same name lies, Android adds " (1)".
    private static final Pattern FILE = Pattern.compile("(" + NAME + ")( \\([0-9]+\\))?\\.backup");
    private static final byte[] MAGIC = "SPORTBK1".getBytes(StandardCharsets.US_ASCII);
    private static final long MOST_BYTES = 500L * 1024 * 1024;

    private final Context context;

    BackupKeeper(Context context) {
        this.context = context;
    }

    static boolean works() {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q;
    }

    /** The names of the copies here, without their ending. One the user deleted or moved is not in it. */
    JSONArray list() {
        Set<String> names = new TreeSet<>();
        try (Cursor rows = all()) {
            while (rows != null && rows.moveToNext()) {
                Matcher file = FILE.matcher(rows.getString(1));
                if (file.matches()) names.add(file.group(1));
            }
        }
        return new JSONArray(names);
    }

    /** Loads one from the server the page came from. It gets its name only once it is here whole. */
    JSONArray load(String server, String name) throws IOException {
        checkName(name);
        ContentResolver files = context.getContentResolver();
        ContentValues values = new ContentValues();
        values.put(MediaStore.Downloads.DISPLAY_NAME, name + END);
        values.put(MediaStore.Downloads.MIME_TYPE, "application/octet-stream");
        values.put(MediaStore.Downloads.RELATIVE_PATH, FOLDER);
        values.put(MediaStore.Downloads.IS_PENDING, 1);
        Uri file = files.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, values);
        if (file == null) throw new IOException("The phone did not take the file.");
        try {
            try (OutputStream out = files.openOutputStream(file)) {
                if (out == null) throw new IOException("The phone did not take the file.");
                download(server + "/api/backup/files/" + name + ".zip", out);
            }
            ContentValues done = new ContentValues();
            done.put(MediaStore.Downloads.IS_PENDING, 0);
            files.update(file, done, null, null);
        } catch (IOException | RuntimeException e) {
            files.delete(file, null, null);
            throw e;
        }
        return list();
    }

    JSONArray drop(String name) {
        checkName(name);
        try (Cursor rows = all()) {
            while (rows != null && rows.moveToNext()) {
                Matcher found = FILE.matcher(rows.getString(1));
                if (!found.matches() || !name.equals(found.group(1))) continue;
                Uri file = ContentUris.withAppendedId(MediaStore.Downloads.EXTERNAL_CONTENT_URI, rows.getLong(0));
                context.getContentResolver().delete(file, null, null);
            }
        }
        return list();
    }

    private static void checkName(String name) {
        if (name == null || !name.matches(NAME)) throw new IllegalArgumentException("not a backup");
    }

    private Cursor all() {
        return context.getContentResolver().query(MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                new String[] { MediaStore.Downloads._ID, MediaStore.Downloads.DISPLAY_NAME },
                MediaStore.Downloads.RELATIVE_PATH + "=?", new String[] { FOLDER }, null);
    }

    private static void download(String address, OutputStream out) throws IOException {
        HttpURLConnection call = (HttpURLConnection) new URL(address).openConnection();
        try {
            call.setConnectTimeout(10_000);
            call.setReadTimeout(60_000);
            call.setInstanceFollowRedirects(false); // the sign-in goes to this server only
            String cookie = CookieManager.getInstance().getCookie(address);
            if (cookie != null) call.setRequestProperty("Cookie", cookie);
            if (call.getResponseCode() != HttpURLConnection.HTTP_OK) throw new IOException("The server said " + call.getResponseCode() + ".");
            long expected = call.getContentLengthLong();
            long total = 0;
            byte[] start = new byte[MAGIC.length];
            byte[] block = new byte[64 * 1024];
            try (InputStream in = call.getInputStream()) {
                for (int n; (n = in.read(block)) != -1; total += n) {
                    for (int i = 0; i < n && total + i < start.length; i++) start[(int) total + i] = block[i];
                    out.write(block, 0, n);
                    if (total > MOST_BYTES) throw new IOException("The file is too large.");
                }
            }
            if (!Arrays.equals(start, MAGIC) || (expected >= 0 && total != expected)) throw new IOException("The file did not arrive whole.");
        } finally {
            call.disconnect();
        }
    }
}
