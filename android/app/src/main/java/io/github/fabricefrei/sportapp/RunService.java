package io.github.fabricefrei.sportapp;

import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

import org.json.JSONException;

import java.util.List;

/**
 * An endurance workout that runs: it keeps time, rings, buzzes and speaks also while the phone is locked or another app
 * is in front. The web app starts it and hands over every change (set), a tap on the lock screen or in the notification
 * changes it here (act) and goes back to the page; both count by the same rules (IntervalClock). All on the main thread.
 */
public class RunService extends Service {
    static final String TOGGLE = "toggle", SKIP = "skip", BACK = "back";
    private static final String KEY = "run";
    private static final long LATE_MS = 3000; // nothing rings for what is long past
    private static final long VOICE_AFTER_MS = 1100; // the tone first
    private static final long SAVE_MS = 15000;

    /** The workout that runs or waits to be saved, or null. */
    private static RunState state;
    private static boolean read;
    private static RunService running;
    /** The web app's page, told of what was tapped outside of it, and of a workout that begins or is gone. */
    static Runnable page, follow;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable look = this::look;
    private RunSounds sounds;
    private PowerManager.WakeLock awake;
    private long before = -1; // what was left of the step at the last look
    private long savedAt;
    private String shown; // what the notification says
    private long shownAt;
    private int shownBpm;

    // ---- from outside

    static RunState state(Context context) {
        if (!read) {
            read = true;
            String kept = prefs(context).getString(KEY, null);
            try {
                if (kept != null) state = RunState.parse(kept);
            } catch (JSONException broken) {
                prefs(context).edit().remove(KEY).apply();
            }
        }
        return state;
    }

    /** What the page has. The copy that is further along counts: false when that is the one here. */
    static boolean set(Context context, String json) {
        RunState now = state(context), sent;
        try {
            sent = RunState.parse(json);
        } catch (JSONException broken) {
            return true;
        }
        boolean same = now != null && now.id.equals(sent.id), ahead = same && now.newerThan(sent);
        if (same) {
            sent.beats = now.beats;
            sent.beatCount = now.beatCount;
        }
        if (ahead) {
            sent.clock = now.clock;
            sent.rev = now.rev;
        }
        boolean paused = running != null && same && !ahead && now.clock.runs() && sent.clock.left != null;
        state = sent;
        save(context);
        if (running != null) running.changed(!ahead && (!same || now.clock.visit != sent.clock.visit || now.clock.over == null && sent.clock.over != null), paused);
        else if (sent.clock.over == null) start(context, !same);
        if (!same && follow != null) follow.run();
        return !ahead;
    }

    static void clear(Context context) {
        if (state(context) == null) return;
        state = null;
        prefs(context).edit().remove(KEY).apply();
        if (running != null) running.end();
        RunNotice.remove(context);
        if (follow != null) follow.run();
    }

    /** A tap outside of the page. */
    static void act(Context context, String what) {
        RunState run = state(context);
        if (run == null || run.clock.over != null) return;
        long now = System.currentTimeMillis();
        IntervalClock clock = run.clock;
        clock.advance(now);
        int was = clock.visit;
        boolean pause = TOGGLE.equals(what) && clock.runs();
        if (pause) clock.pause(now);
        else if (TOGGLE.equals(what)) clock.play(now);
        else if (SKIP.equals(what)) clock.skip(now);
        else if (BACK.equals(what)) clock.back(now);
        run.rev++;
        save(context);
        if (running != null) running.changed(clock.visit != was || clock.over != null, pause);
        else start(context, false);
        if (pause && running != null) running.sounds.say("Paused.", 0, run.voice);
        if (page != null) page.run();
    }

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences("run", Context.MODE_PRIVATE);
    }

    private static void save(Context context) {
        prefs(context).edit().putString(KEY, state.json()).apply();
    }

    private static void start(Context context, boolean fresh) {
        Intent intent = new Intent(context, RunService.class).putExtra("fresh", fresh);
        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) context.startForegroundService(intent);
            else context.startService(intent);
        } catch (RuntimeException ignored) {
            // Android lets nothing start out of sight: the page hands it over again once it is in front.
        }
    }

    // ---- the service

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    @Override
    public void onCreate() {
        super.onCreate();
        sounds = new RunSounds(getApplicationContext());
        awake = ((PowerManager) getSystemService(POWER_SERVICE)).newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "sport:run");
        awake.setReferenceCounted(false);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        String what = intent == null ? null : intent.getAction();
        RunState run = state(this);
        running = this;
        try { // every start must show itself, also one that has nothing to do
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(RunNotice.ID, RunNotice.of(this, run), ServiceInfo.FOREGROUND_SERVICE_TYPE_MEDIA_PLAYBACK);
            } else startForeground(RunNotice.ID, RunNotice.of(this, run));
        } catch (RuntimeException refused) {
            end();
            return START_NOT_STICKY;
        }
        if (run == null || run.clock.over != null) {
            end();
            return START_NOT_STICKY;
        }
        HeartStrap.of(this).workout = this::beat;
        HeartStrap.of(this).forWorkout(true);
        if (what != null) act(this, what);
        else changed(intent != null && intent.getBooleanExtra("fresh", false), false);
        return START_STICKY;
    }

    private void end() {
        running = null;
        handler.removeCallbacks(look);
        if (awake.isHeld()) awake.release();
        HeartStrap.of(this).forWorkout(false);
        stopForeground(true);
        stopSelf();
    }

    @Override
    public void onDestroy() {
        handler.removeCallbacks(look);
        if (awake.isHeld()) awake.release();
        HeartStrap strap = HeartStrap.of(this);
        if (running == null || running == this) { // else the next one runs already
            strap.forWorkout(false);
            strap.workout = null;
            running = null;
        }
        sounds.close();
        super.onDestroy();
    }

    /** The page or a tap changed it. */
    private void changed(boolean step, boolean paused) {
        before = -1;
        if (!state.voice) sounds.hush();
        if (state.clock.over != null) {
            if (step) announce(IntervalClock.What.END);
            done();
            return;
        }
        if (step) announce(IntervalClock.What.STEP);
        else if (paused) sounds.hush();
        look();
    }

    /** Looks at the clock, rings what is due and comes back for the next thing. */
    private void look() {
        handler.removeCallbacks(look);
        if (state == null) return;
        IntervalClock clock = state.clock;
        long now = System.currentTimeMillis();
        List<IntervalClock.News> news = clock.advance(now);
        if (!news.isEmpty()) {
            save(this);
            IntervalClock.News last = news.get(news.size() - 1);
            if (now - last.at < LATE_MS) announce(last.what);
            before = -1;
            if (clock.over != null) {
                done();
                return;
            }
        }
        show();
        if (!clock.runs()) {
            before = -1;
            if (awake.isHeld()) awake.release();
            return;
        }
        long left = clock.leftOf(now);
        if (clock.next() != null && passed(10000, left)) sounds.say(IntervalClock.spokenNext(clock.next()), 0, state.voice);
        for (int s = 3; s > 0; s--) if (passed(s * 1000, left)) sounds.signal("tick", state.sound);
        before = left;
        awake.acquire(clock.leftInAll(now) + 600000);
        long wait = left;
        for (long mark : new long[] { 10000, 3000, 2000, 1000 }) if (left > mark) wait = Math.min(wait, left - mark);
        handler.postDelayed(look, Math.min(wait + 5, 30000));
    }

    private boolean passed(long mark, long left) {
        return before > mark && left <= mark && mark - left < LATE_MS;
    }

    private void announce(IntervalClock.What what) {
        IntervalClock clock = state.clock;
        if (what == IntervalClock.What.END) {
            sounds.signal("end", state.sound);
            sounds.say("Workout done.", VOICE_AFTER_MS, state.voice);
        } else if (what == IntervalClock.What.WAIT) {
            sounds.signal("easy", state.sound);
            sounds.say("Tap when you are ready.", VOICE_AFTER_MS, state.voice);
        } else {
            int was = clock.i == 0 ? 3 : clock.steps.get(clock.i - 1).zone;
            sounds.signal(clock.step().zone > was ? "hard" : "easy", state.sound);
            sounds.say(clock.spokenNow(), VOICE_AFTER_MS, state.voice);
        }
    }

    /** The end: the notification stays and leads to Save. */
    private void done() {
        RunState over = state;
        end();
        RunNotice.show(this, over);
    }

    /** With every heart rate of the strap, and when it falls silent. */
    private void beat() {
        if (state == null) return;
        int bpm = HeartStrap.of(this).bpm();
        IntervalClock clock = state.clock;
        if (bpm > 0 && (clock.runs() || clock.waiting != null)) {
            state.beats += bpm;
            state.beatCount++;
            long now = System.currentTimeMillis();
            if (now - savedAt > SAVE_MS) {
                savedAt = now;
                save(this);
            }
        }
        show();
    }

    /** The notification, only when it says something new, a heart rate at most every 3 seconds. */
    private void show() {
        if (state.clock.over != null) return;
        int bpm = HeartStrap.of(this).bpm();
        IntervalClock clock = state.clock;
        String says = clock.visit + "|" + clock.end + "|" + clock.left + "|" + clock.waiting + "|" + (bpm > 0);
        long now = System.currentTimeMillis();
        boolean same = says.equals(shown);
        if (same && (now - shownAt < 3000 || shownBpm == bpm && now - shownAt < 30000)) return;
        shown = says;
        shownAt = now;
        shownBpm = bpm;
        RunNotice.show(this, state);
    }
}
