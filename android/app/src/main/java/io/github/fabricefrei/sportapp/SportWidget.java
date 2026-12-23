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
import android.util.DisplayMetrics;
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

    private static final ExecutorService LATER = Executors.newSingleThreadExecutor();

    /** Runs what the web app hands over, one after the other, beside the page. */
    static void later(Runnable work) {
        LATER.execute(work);
    }

    /** The pictures and the taps for one size. */
    abstract RemoteViews views(Context context, JSONObject state, JSONObject entry, float w, float h, Paint paint);

    /** How pictures get into a widget: by day, by night or both, when the home screen changes them with the phone. */
    interface Paint {
        /** Dots of the picture per dp. */
        float scale();

        boolean needs(boolean night);

        void into(RemoteViews views, int id, Draw draw);
    }

    interface Draw {
        Bitmap at(boolean night);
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
        // Android refuses a widget whose pictures take more than one and a half screens of memory. These stay below one: the
        // picture itself, and a third more for the words on top of it (TodayWidget).
        DisplayMetrics screen = context.getResources().getDisplayMetrics();
        float scale = Math.min(screen.density, (float) Math.sqrt(
                (float) screen.widthPixels * screen.heightPixels / (area * 1.33f * (both ? 2 : 1))));
        Paint paint = new Paint() {
            @Override
            public float scale() {
                return scale;
            }

            @Override
            public boolean needs(boolean dark) {
                return both || dark == night;
            }

            @Override
            public void into(RemoteViews views, int id, Draw draw) {
                if (both) {
                    views.setIcon(id, "setImageIcon", Icon.createWithBitmap(draw.at(false)), Icon.createWithBitmap(draw.at(true)));
                } else {
                    views.setImageViewBitmap(id, draw.at(night));
                }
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
