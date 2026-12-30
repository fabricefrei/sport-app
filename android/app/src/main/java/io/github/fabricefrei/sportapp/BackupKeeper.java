package io.github.fabricefrei.sportapp;

import android.content.Context;
import android.net.Uri;
import android.webkit.CookieManager;

import org.json.JSONArray;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.util.Arrays;
import java.util.zip.ZipFile;

/**
 * Copies of the server's backups inside the app (js/components/phone-backup.js says which to load and which to drop). No
 * other app can read them, Android's own backup to the cloud leaves this folder out, and they go when the app goes. The
 * user saves one to a place of their choice from Settings › Backup, or from the setup page when the server is gone.
 */
final class BackupKeeper {

    private static final String NAME = "sport-[0-9]{4}-[0-9]{2}-[0-9]{2}-[0-9]{4}";
    private static final String END = ".zip";
    private static final long MOST_BYTES = 500L * 1024 * 1024;

    private final File folder;

    BackupKeeper(Context context) {
        folder = new File(context.getNoBackupFilesDir(), "backups");
    }

    /** The names of the copies here, without their ending, the oldest first. */
    JSONArray list() {
        JSONArray names = new JSONArray();
        String[] files = folder.list();
        if (files == null) return names;
        Arrays.sort(files);
        for (String file : files) {
            if (file.matches(NAME + "\\.zip")) names.put(file.substring(0, file.length() - END.length()));
        }
        return names;
    }

    /** Loads one from the server the page came from. It gets its name only once it is here whole. */
    JSONArray load(String server, String name) throws IOException {
        File copy = file(name);
        if (!folder.isDirectory() && !folder.mkdirs()) throw new IOException("The phone did not take the file.");
        File part = new File(folder, "loading");
        try {
            download(server + "/api/backup/files/" + name + END, part);
            try (ZipFile zip = new ZipFile(part)) { // its list of files stands at the end, so half a file has none
                if (zip.getEntry("manifest.json") == null) throw new IOException("This is no backup.");
            }
            if (!part.renameTo(copy)) throw new IOException("The phone did not take the file.");
        } finally {
            part.delete();
        }
        return list();
    }

    JSONArray drop(String name) {
        file(name).delete();
        return list();
    }

    boolean has(String name) {
        return name != null && name.matches(NAME) && file(name).isFile();
    }

    /** To the place the user chose in Android's own window. */
    void save(Context context, String name, Uri place) throws IOException {
        try (InputStream in = new FileInputStream(file(name)); OutputStream out = context.getContentResolver().openOutputStream(place)) {
            if (out == null) throw new IOException("The phone did not take the file.");
            pour(in, out);
        }
    }

    private File file(String name) {
        if (name == null || !name.matches(NAME)) throw new IllegalArgumentException("not a backup");
        return new File(folder, name + END);
    }

    private static long pour(InputStream in, OutputStream out) throws IOException {
        byte[] block = new byte[64 * 1024];
        long total = 0;
        for (int n; (n = in.read(block)) != -1; ) {
            total += n;
            if (total > MOST_BYTES) throw new IOException("The file is too large.");
            out.write(block, 0, n);
        }
        return total;
    }

    private static void download(String address, File target) throws IOException {
        HttpURLConnection call = (HttpURLConnection) new URL(address).openConnection();
        try {
            call.setConnectTimeout(10_000);
            call.setReadTimeout(60_000);
            call.setInstanceFollowRedirects(false); // the sign-in goes to this server only
            String cookie = CookieManager.getInstance().getCookie(address);
            if (cookie != null) call.setRequestProperty("Cookie", cookie);
            if (call.getResponseCode() != HttpURLConnection.HTTP_OK) throw new IOException("The server said " + call.getResponseCode() + ".");
            long expected = call.getContentLengthLong();
            try (InputStream in = call.getInputStream(); OutputStream out = new FileOutputStream(target)) {
                long total = pour(in, out);
                if (expected >= 0 && total != expected) throw new IOException("The file did not arrive whole.");
            }
        } finally {
            call.disconnect();
        }
    }
}
