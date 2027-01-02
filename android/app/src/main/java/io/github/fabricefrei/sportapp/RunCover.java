package io.github.fabricefrei.sportapp;

import android.annotation.SuppressLint;
import android.content.Context;
import android.graphics.Canvas;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.RectF;
import android.graphics.Typeface;
import android.os.Build;
import android.text.format.DateFormat;
import android.view.MotionEvent;
import android.view.View;

import java.util.Date;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * The running workout over the lock screen (the owner's pick "C", 2027-01-02): the page of the web app once more, in
 * black and drawn here, because the real one would open the whole app to whoever holds the phone. It lies over the page
 * as long as the phone is locked and lets no tap through: only the buttons it draws do something.
 */
@SuppressLint("ViewConstructor")
final class RunCover extends View {
    /** The five zones as in the night themes of the web app (--zone-1 to 5). */
    static final int[] ZONES = { 0xFF576574, 0xFF5B92BF, 0xFF54BCE2, 0xFFF4A34B, 0xFFFA695C };
    private static final int TEXT = 0xFFF0EFF8, MUTED = 0xFFA9A3B4, TRACK = 0xFF2A2732, SOFT = 0xFF24212C, HEART = 0xFFFA695C;
    private static final long REDRAW_MS = 250;
    private static final String UNLOCK = "unlock";

    private final Runnable unlock;
    private final float dp;
    private final Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG);
    private final Typeface plain, bold;
    private final Map<String, RectF> buttons = new LinkedHashMap<>();
    private String pressed;

    RunCover(Context context, Runnable unlock) {
        super(context);
        this.unlock = unlock;
        dp = getResources().getDisplayMetrics().density;
        plain = font(450);
        bold = font(700);
        setClickable(true);
        setBackgroundColor(0xFF000000);
    }

    private Typeface font(int weight) {
        try {
            return Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? new Typeface.Builder(getContext().getAssets(), "fonts/outfit.ttf").setFontVariationSettings("'wght' " + weight).build()
                    : Typeface.createFromAsset(getContext().getAssets(), "fonts/outfit.ttf");
        } catch (RuntimeException missing) {
            return weight > 600 ? Typeface.DEFAULT_BOLD : Typeface.DEFAULT;
        }
    }

    @Override
    protected void onDraw(Canvas canvas) {
        buttons.clear();
        RunState run = RunService.state(getContext());
        if (run == null) return;
        long now = System.currentTimeMillis();
        IntervalClock clock = run.clock;
        int bpm = HeartStrap.of(getContext()).bpm();
        float w = getWidth(), h = getHeight(), side = 20 * dp, mid = w / 2, wide = w - 2 * side;
        // On a small screen everything is a little smaller
        float u = Math.min(1, h / (680 * dp)) * dp;

        text(canvas, DateFormat.getTimeFormat(getContext()).format(new Date(now)), side, 42 * u, 26 * u, bold, TEXT, Paint.Align.LEFT);
        if (clock.over != null) {
            over(canvas, run, mid, h, u);
            return;
        }
        text(canvas, IntervalClock.duration(clock.leftInAll(now)) + " left", w - side, 40 * u, 17 * u, plain, MUTED, Paint.Align.RIGHT);

        boolean waits = clock.waiting != null;
        long left = clock.leftOf(now);
        float share = waits ? 0 : left / (float) clock.step().length();
        int zone = Math.max(1, Math.min(5, clock.step().zone)), colour = ZONES[zone - 1];
        String what = waits ? "Ready?" : clock.runs() ? IntervalClock.nameOf(clock.step()) : "Paused";
        String time = waits ? "+" + IntervalClock.clock(now - clock.waiting) : IntervalClock.clock(left);
        boolean scale = bpm > 0 && run.floors.length == 5, large = scale && run.large && !waits;

        steps(canvas, clock, share, side, 62 * u, wide, 40 * u);
        String place = clock.placeOf(clock.i);
        text(canvas, place.isEmpty() ? run.title : place, mid, 142 * u, 20 * u, bold, TEXT, Paint.Align.CENTER);

        float foot = h - 150 * u; // above it the next step, below the buttons
        float below = scale && !large ? 92 * u : large ? 84 * u : 0;
        float top = 160 * u, room = foot - 34 * u - below - top, size = Math.min(room, Math.min(wide, 310 * u));
        float cy = top + room / 2;
        if (large) gauge(canvas, run, bpm, zone, mid, cy, size);
        else ring(canvas, share, colour, what, time, waits ? "Tap to start" : scale || run.floors.length != 5 ? "Zone " + zone : "Zone " + zone + " · " + aim(run, zone), mid, cy, size);
        if (scale && !large) scale(canvas, run, bpm, zone, side, foot - 34 * u - below + 8 * u, wide, u);
        if (large) {
            float y = foot - 34 * u - below;
            text(canvas, what, side, y + 40 * u, 24 * u, bold, TEXT, Paint.Align.LEFT);
            text(canvas, time, w - side, y + 44 * u, 46 * u, bold, TEXT, Paint.Align.RIGHT);
            bar(canvas, side, y + 60 * u, wide, 11 * u, TRACK);
            bar(canvas, side, y + 60 * u, wide * share, 11 * u, colour);
        }
        IntervalClock.Step next = clock.next();
        text(canvas, next == null ? "Last part" : "Next  " + IntervalClock.nameOf(next) + " " + next.minutes + " min", mid, foot, 19 * u, plain, MUTED, Paint.Align.CENTER);

        float y = h - 84 * u;
        button(canvas, RunService.BACK, mid - 106 * u, y, 28 * u);
        button(canvas, RunService.TOGGLE, mid, y, 40 * u);
        button(canvas, RunService.SKIP, mid + 106 * u, y, 28 * u);
        unlock(canvas, "Unlock", mid, h - 20 * u, u);
        postInvalidateDelayed(REDRAW_MS);
    }

    private static String aim(RunState run, int zone) {
        int[] f = run.floors;
        return zone == 5 ? "from " + f[4] : zone == 1 ? "up to " + (f[1] - 1) : f[zone - 1] + " to " + (f[zone] - 1);
    }

    private void over(Canvas canvas, RunState run, float mid, float h, float u) {
        float y = h * 0.4f, r = 64 * u;
        stroke(ZONES[2], 9 * u);
        canvas.drawCircle(mid, y, r, paint);
        Path tick = new Path();
        tick.moveTo(mid - r * 0.4f, y + r * 0.02f);
        tick.lineTo(mid - r * 0.1f, y + r * 0.32f);
        tick.lineTo(mid + r * 0.42f, y - r * 0.28f);
        canvas.drawPath(tick, paint);
        text(canvas, "Workout done", mid, y + r + 58 * u, 28 * u, bold, TEXT, Paint.Align.CENTER);
        if (run.average() > 0) text(canvas, run.average() + " bpm on average", mid, y + r + 90 * u, 18 * u, plain, MUTED, Paint.Align.CENTER);
        unlock(canvas, "Unlock to save", mid, h - 60 * u, u);
    }

    // ---- its parts

    /** The whole workout: as wide as long, as high as hard, what is over pale. */
    private void steps(Canvas canvas, IntervalClock clock, float share, float x, float y, float wide, float high) {
        float gap = 2 * dp, all = 0;
        for (IntervalClock.Step step : clock.steps) all += step.minutes;
        float room = wide - gap * (clock.steps.size() - 1);
        for (int k = 0; k < clock.steps.size(); k++) {
            IntervalClock.Step step = clock.steps.get(k);
            int zone = Math.max(1, Math.min(5, step.zone));
            float w = room * step.minutes / all, tall = high * (0.18f + 0.164f * zone), gone = k < clock.i ? 1 : k > clock.i ? 0 : 1 - share;
            fill(pale(ZONES[zone - 1]));
            canvas.drawRoundRect(x, y + high - tall, x + w, y + high, 3 * dp, 3 * dp, paint);
            if (gone < 1) {
                canvas.save();
                canvas.clipRect(x + w * gone, y, x + w, y + high);
                fill(ZONES[zone - 1]);
                canvas.drawRoundRect(x, y + high - tall, x + w, y + high, 3 * dp, 3 * dp, paint);
                canvas.restore();
            }
            x += w + gap;
        }
    }

    private void ring(Canvas canvas, float share, int colour, String what, String time, String aim, float x, float y, float size) {
        float thick = size * 0.06f, r = size / 2 - thick / 2;
        stroke(TRACK, thick);
        canvas.drawCircle(x, y, r, paint);
        if (share > 0) {
            stroke(colour, thick);
            canvas.drawArc(x - r, y - r, x + r, y + r, -90, 360 * share, false, paint);
        }
        text(canvas, what, x, y - size * 0.19f, size * 0.088f, bold, TEXT, Paint.Align.CENTER);
        text(canvas, time, x, y + size * 0.1f, size * (time.length() > 4 ? 0.25f : 0.3f), bold, TEXT, Paint.Align.CENTER);
        text(canvas, aim, x, y + size * 0.22f, size * 0.06f, plain, MUTED, Paint.Align.CENTER);
    }

    /** The heart rate under the ring, with an arrow over the five zones; the planned one is strong. */
    private void scale(Canvas canvas, RunState run, int bpm, int zone, float x, float y, float wide, float u) {
        heart(canvas, x + 13 * u, y + 20 * u, 26 * u);
        text(canvas, String.valueOf(bpm), x + 34 * u, y + 35 * u, 42 * u, bold, TEXT, Paint.Align.LEFT);
        text(canvas, "Aim: " + aim(run, zone) + " bpm", x + wide, y + 33 * u, 17 * u, plain, MUTED, Paint.Align.RIGHT);
        float gap = 3 * u, part = (wide - 4 * gap) / 5, line = y + 60 * u;
        for (int k = 0; k < 5; k++) bar(canvas, x + k * (part + gap), line, part, 11 * u, k + 1 == zone ? ZONES[k] : pale(ZONES[k]));
        float at = x + wide * run.placeOf(bpm);
        Path arrow = new Path();
        arrow.moveTo(at - 8 * u, line - 13 * u);
        arrow.lineTo(at + 8 * u, line - 13 * u);
        arrow.lineTo(at, line - 3 * u);
        arrow.close();
        fill(TEXT);
        canvas.drawPath(arrow, paint);
    }

    /** The heart rate large, its zone on an arc around it (for easy workouts). */
    private void gauge(Canvas canvas, RunState run, int bpm, int zone, float x, float y, float size) {
        float thick = size * 0.065f, r = size / 2 - thick;
        y += size * 0.06f;
        for (int k = 0; k < 5; k++) {
            stroke(k + 1 == zone ? ZONES[k] : pale(ZONES[k]), thick);
            paint.setStrokeCap(Paint.Cap.BUTT);
            canvas.drawArc(x - r, y - r, x + r, y + r, -210 + 48 * k + 1, 46, false, paint);
        }
        double angle = Math.toRadians(-210 + 240 * run.placeOf(bpm));
        float nx = x + r * (float) Math.cos(angle), ny = y + r * (float) Math.sin(angle);
        fill(0xFF000000);
        canvas.drawCircle(nx, ny, thick * 0.9f, paint);
        fill(TEXT);
        canvas.drawCircle(nx, ny, thick * 0.66f, paint);
        heart(canvas, x, y - size * 0.25f, size * 0.09f);
        text(canvas, String.valueOf(bpm), x, y + size * 0.12f, size * 0.34f, bold, TEXT, Paint.Align.CENTER);
        text(canvas, aim(run, zone) + " bpm", x, y + size * 0.25f, size * 0.06f, plain, MUTED, Paint.Align.CENTER);
    }

    private void heart(Canvas canvas, float x, float y, float size) {
        float s = size / 24;
        Path path = new Path();
        path.moveTo(x, y + 9 * s);
        path.cubicTo(x - 14 * s, y - s, x - 11 * s, y - 9 * s, x - 5.5f * s, y - 9 * s);
        path.cubicTo(x - 2.5f * s, y - 9 * s, x - s, y - 7 * s, x, y - 5 * s);
        path.cubicTo(x + s, y - 7 * s, x + 2.5f * s, y - 9 * s, x + 5.5f * s, y - 9 * s);
        path.cubicTo(x + 11 * s, y - 9 * s, x + 14 * s, y - s, x, y + 9 * s);
        fill(HEART);
        canvas.drawPath(path, paint);
    }

    private void button(Canvas canvas, String what, float x, float y, float r) {
        boolean main = RunService.TOGGLE.equals(what);
        buttons.put(what, new RectF(x - r * 1.15f, y - r * 1.15f, x + r * 1.15f, y + r * 1.15f));
        fill(what.equals(pressed) ? 0xFF8C8798 : main ? TEXT : SOFT);
        canvas.drawCircle(x, y, r, paint);
        fill(main ? 0xFF000000 : TEXT);
        float s = r * (main ? 0.42f : 0.36f);
        if (main && RunService.state(getContext()).clock.runs()) {
            canvas.drawRoundRect(x - s * 0.9f, y - s, x - s * 0.22f, y + s, s * 0.2f, s * 0.2f, paint);
            canvas.drawRoundRect(x + s * 0.22f, y - s, x + s * 0.9f, y + s, s * 0.2f, s * 0.2f, paint);
            return;
        }
        float to = RunService.BACK.equals(what) ? -1 : 1, shift = main ? s * 0.15f : 0;
        Path triangle = new Path();
        triangle.moveTo(x - to * s * 0.85f + shift, y - s);
        triangle.lineTo(x + to * s * 0.85f + shift, y);
        triangle.lineTo(x - to * s * 0.85f + shift, y + s);
        triangle.close();
        canvas.drawPath(triangle, paint);
        if (!main) canvas.drawRect(Math.min(x + to * s * 0.85f, x + to * s * 1.15f), y - s, Math.max(x + to * s * 0.85f, x + to * s * 1.15f), y + s, paint);
    }

    private void unlock(Canvas canvas, String says, float x, float y, float u) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return; // there the phone's own way out is the only one
        buttons.put(UNLOCK, new RectF(x - 90 * u, y - 24 * u, x + 90 * u, y + 20 * u));
        text(canvas, says, x, y + 5 * u, 16 * u, bold, UNLOCK.equals(pressed) ? MUTED : TEXT, Paint.Align.CENTER);
    }

    private void text(Canvas canvas, String says, float x, float y, float size, Typeface font, int colour, Paint.Align align) {
        fill(colour);
        paint.setTypeface(font);
        paint.setTextSize(size);
        paint.setTextAlign(align);
        canvas.drawText(says, x, y, paint);
    }

    private void bar(Canvas canvas, float x, float y, float wide, float high, int colour) {
        if (wide <= 0) return;
        fill(colour);
        canvas.drawRoundRect(x, y, x + wide, y + high, high / 2.5f, high / 2.5f, paint);
    }

    private void fill(int colour) {
        paint.setStyle(Paint.Style.FILL);
        paint.setColor(colour);
    }

    private void stroke(int colour, float thick) {
        paint.setStyle(Paint.Style.STROKE);
        paint.setStrokeWidth(thick);
        paint.setStrokeCap(Paint.Cap.ROUND);
        paint.setStrokeJoin(Paint.Join.ROUND);
        paint.setColor(colour);
    }

    private static int pale(int colour) {
        return (colour & 0xFFFFFF) | 0x59000000;
    }

    // ---- taps

    @Override
    @SuppressLint("ClickableViewAccessibility")
    public boolean onTouchEvent(MotionEvent event) {
        String hit = null;
        for (Map.Entry<String, RectF> one : buttons.entrySet()) {
            if (one.getValue().contains(event.getX(), event.getY())) hit = one.getKey();
        }
        if (event.getActionMasked() == MotionEvent.ACTION_DOWN) pressed = hit;
        else if (event.getActionMasked() == MotionEvent.ACTION_CANCEL) pressed = null;
        else if (event.getActionMasked() == MotionEvent.ACTION_UP) {
            String tapped = hit != null && hit.equals(pressed) ? hit : null;
            pressed = null;
            if (UNLOCK.equals(tapped)) unlock.run();
            else if (tapped != null) RunService.act(getContext(), tapped);
        }
        invalidate();
        return true; // nothing reaches the page below
    }
}
