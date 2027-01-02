package io.github.fabricefrei.sportapp;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.graphics.drawable.Icon;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.view.View;
import android.widget.RemoteViews;

import java.lang.reflect.Method;
import java.time.Duration;
import java.util.Locale;

/**
 * The running workout as a notification, for the lock screen when another app was in front (the owner, 2027-01-02): three
 * tiles, what one does now with the time left, which interval it is, and the heart rate, or without a strap the time
 * left in all. From Android 17 on the phone draws them itself and keeps them on top; before, res/layout/run_tiles.xml.
 */
final class RunNotice {
    static final int ID = 7;
    private static final String CHANNEL = "run";
    
    private RunNotice() { }

    static void show(Context context, RunState run) {
        try {
            manager(context).notify(ID, of(context, run));
        } catch (RuntimeException ignored) {
            // The user does not want notifications: the workout goes on without.
        }
    }

    static void remove(Context context) {
        manager(context).cancel(ID);
    }

    private static NotificationManager manager(Context context) {
        return (NotificationManager) context.getSystemService(Context.NOTIFICATION_SERVICE);
    }

    @SuppressWarnings("deprecation")
    static Notification of(Context context, RunState run) {
        Notification.Builder notice;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(CHANNEL, context.getString(R.string.run_channel), NotificationManager.IMPORTANCE_DEFAULT);
            channel.setSound(null, null); // the workout has its own tones
            channel.enableVibration(false);
            channel.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
            manager(context).createNotificationChannel(channel);
            notice = new Notification.Builder(context, CHANNEL);
        } else notice = new Notification.Builder(context);
        notice.setSmallIcon(R.drawable.run_notice).setOnlyAlertOnce(true).setShowWhen(false)
                .setVisibility(Notification.VISIBILITY_PUBLIC).setCategory(Build.VERSION.SDK_INT >= Build.VERSION_CODES.S
                        ? Notification.CATEGORY_WORKOUT : Notification.CATEGORY_PROGRESS);
        if (run == null) return notice.setContentTitle(context.getString(R.string.app_name)).build();

        Intent open = new Intent(context, MainActivity.class).setAction(MainActivity.ACTION_SCREEN)
                .setData(Uri.fromParts("sport", "#/run/" + run.id, null));
        notice.setContentIntent(PendingIntent.getActivity(context, 0, open, PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        IntervalClock clock = run.clock;
        if (clock.over != null) {
            return notice.setContentTitle("Workout done").setContentText("Tap to save it").setAutoCancel(false).build();
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) notice.setForegroundServiceBehavior(Notification.FOREGROUND_SERVICE_IMMEDIATE);
        boolean waits = clock.waiting != null;
        IntervalClock.Step step = clock.step(), next = clock.next();
        notice.setOngoing(true).setColor(RunCover.ZONES[Math.max(0, Math.min(4, step.zone - 1))]);
        notice.addAction(action(context, RunService.TOGGLE, R.drawable.widget_play, waits ? "Start" : clock.runs() ? "Pause" : "Go on"));
        if (!waits) notice.addAction(action(context, RunService.SKIP, R.drawable.widget_play, "Skip"));
        String then = waits ? "Tap Start for the next interval" : next == null ? "Last part"
                : "Next: " + IntervalClock.nameOf(next).toLowerCase(Locale.ROOT) + ", " + next.minutes + " min";
        notice.setContentTitle(waits ? "Ready?" : clock.runs() ? IntervalClock.nameOf(step) : "Paused").setContentText(then);
        if (Build.VERSION.SDK_INT < 37 || !ownTiles(notice, context, run, then)) tiles(notice, context, run, then);
        return notice.build();
    }

    private static Notification.Action action(Context context, String what, int icon, String says) {
        PendingIntent tap = PendingIntent.getService(context, what.hashCode(), new Intent(context, RunService.class).setAction(what),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);
        return new Notification.Action.Builder(Icon.createWithResource(context, icon), says, tap).build();
    }

    // ---- three tiles of our own

    @SuppressWarnings("deprecation")
    private static void tiles(Notification.Builder notice, Context context, RunState run, String then) {
        IntervalClock clock = run.clock;
        long now = System.currentTimeMillis(), left = clock.leftOf(now);
        int bpm = HeartStrap.of(context).bpm();
        RemoteViews view = new RemoteViews(context.getPackageName(), R.layout.run_tiles);
        view.setTextViewText(R.id.run_what, clock.waiting != null ? "Hard" : clock.runs() ? IntervalClock.nameOf(clock.step()) : "Paused");
        view.setViewVisibility(R.id.run_clock, clock.runs() ? View.VISIBLE : View.GONE);
        view.setViewVisibility(R.id.run_stands, clock.runs() ? View.GONE : View.VISIBLE);
        if (clock.runs()) { // it counts by itself, nothing has to be sent every second
            view.setChronometer(R.id.run_clock, SystemClock.elapsedRealtime() + left, null, true);
            view.setChronometerCountDown(R.id.run_clock, true);
        } else view.setTextViewText(R.id.run_stands, clock.waiting != null ? "Ready?" : IntervalClock.clock(left));
        String[] part = clock.tileOf(clock.waiting != null ? clock.i + 1 : clock.i);
        view.setTextViewText(R.id.run_part, part[0]);
        view.setTextViewText(R.id.run_count, part[1]);
        view.setTextViewText(R.id.run_third, bpm > 0 ? "Heart rate" : "Total left");
        view.setTextViewText(R.id.run_value, bpm > 0 ? String.valueOf(bpm) : IntervalClock.duration(clock.leftInAll(now)));
        notice.setStyle(new Notification.DecoratedCustomViewStyle()).setCustomContentView(view).setCustomBigContentView(view);
        notice.setSubText(then);
    }

    // ---- the phone's own (Notification.MetricStyle, Android 17). By name: this app is built against Android 16.

    private static boolean ownTiles(Notification.Builder notice, Context context, RunState run, String then) {
        try {
            IntervalClock clock = run.clock;
            long now = System.currentTimeMillis(), real = SystemClock.elapsedRealtime(), left = clock.leftOf(now);
            int bpm = HeartStrap.of(context).bpm();
            Class<?> time = Class.forName("android.app.Notification$Metric$TimeDifference");
            int chronometer = time.getField("FORMAT_CHRONOMETER").getInt(null), adaptive = time.getField("FORMAT_ADAPTIVE").getInt(null);
            Method until = time.getMethod("forTimer", long.class, int.class), stands = time.getMethod("forPausedTimer", Duration.class, int.class);
            String[] part = clock.tileOf(clock.waiting != null ? clock.i + 1 : clock.i);
            Object style = Class.forName("android.app.Notification$MetricStyle").getConstructor().newInstance();
            add(style, clock.waiting != null ? text("Ready?") : clock.runs() ? until.invoke(null, real + left, chronometer)
                    : stands.invoke(null, Duration.ofMillis(left), chronometer),
                    clock.waiting != null ? "Hard" : clock.runs() ? IntervalClock.nameOf(clock.step()) : "Paused");
            add(style, text(part[1]), part[0]);
            if (bpm > 0) {
                add(style, Class.forName("android.app.Notification$Metric$FixedInt").getConstructor(int.class).newInstance(bpm), "Heart rate");
            } else {
                long all = clock.leftInAll(now);
                add(style, clock.runs() ? until.invoke(null, real + all, adaptive) : stands.invoke(null, Duration.ofMillis(all), adaptive), "Total left");
            }
            notice.setStyle((Notification.Style) style).setSubText(then);
            // On top of the lock screen and as a small clock in the status bar, when the user allows it.
            Bundle promoted = new Bundle();
            promoted.putBoolean("android.requestPromotedOngoing", true);
            notice.addExtras(promoted);
            return true;
        } catch (ReflectiveOperationException | RuntimeException missing) {
            return false;
        }
    }

    private static Object text(String says) throws ReflectiveOperationException {
        return Class.forName("android.app.Notification$Metric$FixedText").getConstructor(CharSequence.class).newInstance(says);
    }

    private static void add(Object style, Object value, String label) throws ReflectiveOperationException {
        Class<?> metric = Class.forName("android.app.Notification$Metric");
        Object made = metric.getConstructor(Class.forName("android.app.Notification$Metric$MetricValue"), CharSequence.class).newInstance(value, label);
        style.getClass().getMethod("addMetric", metric).invoke(style, made);
    }
}
