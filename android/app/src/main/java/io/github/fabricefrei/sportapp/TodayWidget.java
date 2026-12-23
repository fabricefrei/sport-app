package io.github.fabricefrei.sportapp;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Bitmap;
import android.graphics.RectF;
import android.os.Build;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONObject;

import java.util.Locale;

/**
 * The "Today" widget: today's training with its picture and length. A tap looks at it, the large size has its button.
 * The figure and the birds move (res/drawable-v28, built by scripts/build_widget_animations.mjs): each is an
 * <animated-image> that starts by itself, and Android only plays it while the home screen is in view.
 */
public class TodayWidget extends SportWidget {

    @Override
    RemoteViews views(Context context, JSONObject state, JSONObject entry, float w, float h, Paint paint) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_today);
        int figure = moves(context) ? drawable(context, "move_" + WidgetData.movement(state, entry)) : 0;
        Bitmap still = figure == 0 ? WidgetData.picture(context, state, entry) : null;
        WidgetPainter.Today[] made = new WidgetPainter.Today[2]; // by day, by night
        for (int i = 0; i < 2; i++) {
            boolean night = i == 1;
            if (paint.needs(night)) {
                made[i] = new WidgetPainter(context, state, night, w, h, paint.scale()).today(entry, still,
                        figure == 0 ? null : context.getDrawable(R.drawable.art_circle));
            }
        }
        paint.into(views, R.id.widget_picture, night -> made[night ? 1 : 0].ground);
        views.setContentDescription(R.id.widget_picture,
                entry.optString("tag") + ": " + entry.optString("title") + ", " + entry.optString("meta"));
        views.setOnClickPendingIntent(R.id.widget_picture, open(context, entry.optString("href")));

        WidgetPainter.Today one = made[0] != null ? made[0] : made[1];
        boolean alive = one.art != null;
        if (alive) {
            RectF at = new RectF(one.art.left, one.art.top, w - one.art.right, h - one.art.bottom);
            int ring = WidgetPainter.ring(state);
            moving(context, views, R.id.widget_circle_birds, drawable(context, "art_circle_birds"), at);
            views.setInt(R.id.widget_circle_birds, "setColorFilter", ring);
            moving(context, views, R.id.widget_loose_birds, drawable(context, "art_loose_birds"), at);
            at.left += WidgetPainter.FIGURE_X * one.art.width() / WidgetPainter.ART_W;
            moving(context, views, R.id.widget_figure, figure, at);
        }
        if (one.words != null) {
            paint.into(views, R.id.widget_words, night -> made[night ? 1 : 0].words);
            place(context, views, R.id.widget_words, one.wordsAt);
        }

        JSONObject button = entry.optJSONObject("button");
        boolean shown = button != null && WidgetPainter.isLarge(w, h);
        views.setViewVisibility(R.id.widget_button, shown ? View.VISIBLE : View.GONE);
        if (shown) {
            views.setContentDescription(R.id.widget_button, button.optString("label"));
            views.setOnClickPendingIntent(R.id.widget_button, open(context, button.optString("href")));
        }
        return views;
    }

    /** Not before Android 9, and not for someone who has switched animations off or is saving battery. */
    private static boolean moves(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.P) return false;
        PowerManager power = context.getSystemService(PowerManager.class);
        return Settings.Global.getFloat(context.getContentResolver(), Settings.Global.ANIMATOR_DURATION_SCALE, 1) != 0
                && (power == null || !power.isPowerSaveMode());
    }

    /** By name, 0 when this APK does not have it: a movement the web app learned later keeps its still picture. */
    @SuppressLint("DiscouragedApi")
    private static int drawable(Context context, String name) {
        return context.getResources().getIdentifier(name.toLowerCase(Locale.ROOT), "drawable", context.getPackageName());
    }

    private static void moving(Context context, RemoteViews views, int id, int drawable, RectF at) {
        if (drawable == 0) return;
        views.setImageViewResource(id, drawable);
        place(context, views, id, at);
    }

    /** Puts a picture `at` its distance (dp) from the four edges. */
    private static void place(Context context, RemoteViews views, int id, RectF at) {
        float dp = context.getResources().getDisplayMetrics().density;
        views.setViewPadding(id, Math.round(at.left * dp), Math.round(at.top * dp), Math.round(at.right * dp), Math.round(at.bottom * dp));
        views.setViewVisibility(id, View.VISIBLE);
    }
}
