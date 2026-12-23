package io.github.fabricefrei.sportapp;

import android.content.Context;
import android.graphics.Bitmap;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONObject;

/** The "Today" widget: today's training with its picture and length. A tap looks at it, the large size has its button. */
public class TodayWidget extends SportWidget {

    @Override
    RemoteViews views(Context context, JSONObject state, JSONObject entry, float w, float h, Paint paint) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_today);
        Bitmap art = WidgetData.picture(context, state, entry);
        paint.into(views, (scale, night) -> new WidgetPainter(context, state, night, w, h, scale).today(entry, art));
        views.setContentDescription(R.id.widget_picture,
                entry.optString("tag") + ": " + entry.optString("title") + ", " + entry.optString("meta"));
        views.setOnClickPendingIntent(R.id.widget_picture, open(context, entry.optString("href")));

        JSONObject button = entry.optJSONObject("button");
        boolean shown = button != null && WidgetPainter.isLarge(w, h);
        views.setViewVisibility(R.id.widget_button, shown ? View.VISIBLE : View.GONE);
        if (shown) {
            views.setContentDescription(R.id.widget_button, button.optString("label"));
            views.setOnClickPendingIntent(R.id.widget_button, open(context, button.optString("href")));
        }
        return views;
    }
}
