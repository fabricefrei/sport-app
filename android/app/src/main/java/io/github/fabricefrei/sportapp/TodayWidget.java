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
 * The picture has the style chosen in the web app's settings. In the ink landscape the person moves (res/drawable-v28,
 * built by scripts/build_widget_animations.mjs): an <animated-image> that starts by itself, over the picture of the
 * landscape, and Android only plays it while the home screen is in view. The other style stands still.
 */
public class TodayWidget extends SportWidget {

    @Override
    RemoteViews views(Context context, JSONObject state, JSONObject entry, float w, float h, Paint paint) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_today);
        int figure = state.optBoolean("moves", true) && moves(context) ? drawable(context, "move_" + WidgetData.movement(state, entry)) : 0;
        Bitmap art = figure == 0 ? WidgetData.picture(context, state, entry) : WidgetData.place(context, state, entry);
        WidgetPainter.Today[] made = new WidgetPainter.Today[2]; // by day, by night
        for (int i = 0; i < 2; i++) {
            boolean night = i == 1;
            if (paint.needs(night)) {
                made[i] = new WidgetPainter(context, state, night, w, h, paint.scale()).today(entry, art, figure != 0,
                        context.getDrawable(R.drawable.art_circle));
            }
        }
        paint.into(views, R.id.widget_picture, night -> made[night ? 1 : 0].picture);
        views.setContentDescription(R.id.widget_picture,
                entry.optString("tag") + ": " + entry.optString("title") + ", " + entry.optString("meta"));
        views.setOnClickPendingIntent(R.id.widget_picture, open(context, entry.optString("href")));

        RectF at = (made[0] != null ? made[0] : made[1]).figure;
        // Said both ways: the home screen changes the widget it already shows, and what is not said stays as it was. A
        // figure that is not hidden would go on moving over the picture of the other style.
        views.setViewVisibility(R.id.widget_figure, at != null ? View.VISIBLE : View.GONE);
        if (at != null) {
            float dp = context.getResources().getDisplayMetrics().density;
            views.setImageViewResource(R.id.widget_figure, figure);
            views.setViewPadding(R.id.widget_figure, Math.round(at.left * dp), Math.round(at.top * dp),
                    Math.round((w - at.right) * dp), Math.round((h - at.bottom) * dp));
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
}
