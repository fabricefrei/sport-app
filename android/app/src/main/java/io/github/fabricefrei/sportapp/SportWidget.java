package io.github.fabricefrei.sportapp;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.res.Configuration;
import android.graphics.Bitmap;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.util.SizeF;
import android.widget.RemoteViews;

import org.json.JSONObject;

import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

/**
 * What both home screen widgets share: one picture for every size the home screen says it uses, by day and by night,
 * and the taps that open a screen of the web app. Android wakes them about every half hour (res/xml/widget_*.xml).
 */
abstract class SportWidget extends AppWidgetProvider {

    // Android refuses a widget whose pictures take more than one and a half screens of memory; this stays well below.
    private static final float MOST_BYTES = 10_000_000f;

    private static final ExecutorService LATER = Executors.newSingleThreadExecutor();

    /** Runs what the web app hands over, one after the other, beside the page. */
    static void later(Runnable work) {
        LATER.execute(work);
    }

    /** The picture and the taps for one size. `bitmaps` holds the picture by day and, where it follows the phone, by night. */
    abstract RemoteViews views(Context context, JSONObject state, JSONObject entry, float w, float h, Paint paint);

    interface Paint {
        /** Puts the picture into R.id.widget_picture: `draw` paints it for one size of dot, by day or by night. */
        void into(RemoteViews views, Draw draw);
    }

    interface Draw {
        Bitmap at(float scale, boolean night);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        show(context, manager, ids);
        PendingResult result = goAsync();
        Context app = context.getApplicationContext();
        new Thread(() -> { // not in the line of `later`: this one waits for the network
            try {
                WidgetData.refresh(app);
                showAll(app);
            } finally {
                result.finish();
            }
        }).start();
    }

    @Override
    public void onAppWidgetOptionsChanged(Context context, AppWidgetManager manager, int id, Bundle options) {
        show(context, manager, new int[] { id });
    }

    /** Draws every widget on the home screen anew from what the phone knows. */
    static void showAll(Context context) {
        AppWidgetManager manager = AppWidgetManager.getInstance(context);
        if (manager == null) return; // a device without widgets
        for (SportWidget widget : new SportWidget[] { new TodayWidget(), new QuickWidget() }) {
            widget.show(context, manager, manager.getAppWidgetIds(new ComponentName(context, widget.getClass())));
        }
    }

    private void show(Context context, AppWidgetManager manager, int[] ids) {
        if (ids.length == 0) return;
        JSONObject state = WidgetData.read(context);
        JSONObject entry = WidgetData.entry(state, System.currentTimeMillis());
        for (int id : ids) manager.updateAppWidget(id, build(context, state, entry, manager.getAppWidgetOptions(id)));
    }

    RemoteViews build(Context context, JSONObject state, JSONObject entry, Bundle options) {
        List<SizeF> sizes = sizes(options);
        String mode = state.optString("mode");
        boolean follows = "auto".equals(mode);
        // Since Android 12 a widget can carry both pictures and the home screen changes them with the phone.
        boolean both = follows && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S;
        boolean night = follows
                ? (context.getResources().getConfiguration().uiMode & Configuration.UI_MODE_NIGHT_MASK) == Configuration.UI_MODE_NIGHT_YES
                : "dark".equals(mode);
        float area = 0;
        for (SizeF size : sizes) area += size.getWidth() * size.getHeight();
        float scale = Math.min(context.getResources().getDisplayMetrics().density,
                (float) Math.sqrt(MOST_BYTES / (area * 4 * (both ? 2 : 1))));
        Paint paint = (views, draw) -> {
            if (both) {
                views.setIcon(R.id.widget_picture, "setImageIcon",
                        Icon.createWithBitmap(draw.at(scale, false)), Icon.createWithBitmap(draw.at(scale, true)));
            } else {
                views.setImageViewBitmap(R.id.widget_picture, draw.at(scale, night));
            }
        };
        List<RemoteViews> made = new ArrayList<>();
        for (SizeF size : sizes) made.add(views(context, state, entry, size.getWidth(), size.getHeight(), paint));
        if (made.size() == 1) return made.get(0);
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S) return new RemoteViews(made.get(1), made.get(0));
        Map<SizeF, RemoteViews> bySize = new HashMap<>();
        for (int i = 0; i < made.size(); i++) bySize.put(sizes.get(i), made.get(i));
        return new RemoteViews(bySize);
    }

    /** The sizes in dp the home screen shows this widget in: usually upright and lying. Upright first. */
    @SuppressWarnings("deprecation")
    private static List<SizeF> sizes(Bundle options) {
        List<SizeF> sizes = new ArrayList<>();
        if (options != null && Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            ArrayList<SizeF> told = options.getParcelableArrayList(AppWidgetManager.OPTION_APPWIDGET_SIZES);
            if (told != null) {
                for (SizeF size : told) {
                    if (size.getWidth() > 0 && size.getHeight() > 0 && sizes.size() < 4 && !sizes.contains(size)) sizes.add(size);
                }
            }
        }
        if (sizes.isEmpty() && options != null) {
            int minW = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_WIDTH);
            int maxW = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_WIDTH);
            int minH = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MIN_HEIGHT);
            int maxH = options.getInt(AppWidgetManager.OPTION_APPWIDGET_MAX_HEIGHT);
            if (minW > 0 && maxH > 0) sizes.add(new SizeF(minW, maxH));
            if (!sizes.isEmpty() && maxW > 0 && minH > 0 && (maxW != minW || maxH != minH)) sizes.add(new SizeF(maxW, minH));
        }
        if (sizes.isEmpty()) sizes.add(new SizeF(320, 110)); // the home screen has not said yet
        return sizes;
    }

    /** Opens a screen of the web app (MainActivity.screenOf reads it). */
    static PendingIntent open(Context context, String href) {
        Intent intent = new Intent(context, MainActivity.class)
                .setAction(MainActivity.ACTION_SCREEN)
                .setData(Uri.fromParts("sport", href, null)) // tells the taps apart
                .addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        return PendingIntent.getActivity(context, 0, intent, PendingIntent.FLAG_IMMUTABLE | PendingIntent.FLAG_UPDATE_CURRENT);
    }
}
