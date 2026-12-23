package io.github.fabricefrei.sportapp;

import android.content.Context;
import android.widget.RemoteViews;

import org.json.JSONObject;

/** The "Quick start" widget: starts today's session, or opens the coach (without the coach: Progress). */
public class QuickWidget extends SportWidget {

    @Override
    RemoteViews views(Context context, JSONObject state, JSONObject entry, float w, float h, Paint paint) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.widget_quick);
        JSONObject told = entry.optJSONObject("quick");
        JSONObject quick = told == null ? new JSONObject() : told;
        boolean coach = state.optBoolean("coach", true);
        paint.into(views, R.id.widget_picture, night -> new WidgetPainter(context, state, night, w, h, paint.scale()).quick(quick, coach));
        views.setContentDescription(R.id.widget_button, quick.optString("label") + ": " + quick.optString("sub"));
        views.setOnClickPendingIntent(R.id.widget_button, open(context, quick.optString("href", "#/today")));
        views.setContentDescription(R.id.widget_coach, coach ? "Coach" : "Progress");
        views.setOnClickPendingIntent(R.id.widget_coach, open(context, coach ? "#/coach" : "#/progress"));
        return views;
    }
}
