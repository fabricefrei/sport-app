package io.github.fabricefrei.sportapp;

import java.util.ArrayList;
import java.util.List;
import java.util.Locale;
import java.util.TreeSet;

/**
 * The clock of an endurance workout, the twin of the web app's js/interval-clock.js: the same rules on the same state, so
 * that the page and the locked phone always agree. Change both together; backend/tests/test_interval_clock.py plays the
 * same workout through both. Plain Java, nothing of Android.
 */
final class IntervalClock {

    static final class Step {
        final String kind, label;
        final int minutes, zone;

        Step(String kind, String label, int minutes, int zone) {
            this.kind = kind;
            this.label = label == null ? "" : label;
            this.minutes = minutes;
            this.zone = zone;
        }

        long length() {
            return minutes * 60000L;
        }

        boolean hard() {
            return "work".equals(kind) && zone >= 4;
        }
    }

    /** What really ran: one stretch without a pause. */
    static final class Ran {
        final int i, visit;
        final long from;
        Long to;

        Ran(int i, int visit, long from, Long to) {
            this.i = i;
            this.visit = visit;
            this.from = from;
            this.to = to;
        }
    }

    enum What { STEP, WAIT, END }

    static final class News {
        final What what;
        final long at;

        News(What what, long at) {
            this.what = what;
            this.at = at;
        }
    }

    final List<Step> steps = new ArrayList<>();
    final List<Ran> log = new ArrayList<>();
    int i, visit;
    Long end, left, waiting, over;
    boolean waitHard;

    Step step() {
        return steps.get(i);
    }

    Step next() {
        return i + 1 < steps.size() ? steps.get(i + 1) : null;
    }

    boolean runs() {
        return end != null;
    }

    private void shut(long now) {
        Ran last = log.isEmpty() ? null : log.get(log.size() - 1);
        if (last != null && last.to == null) last.to = Math.max(last.from, now);
    }

    private void enter(int to, long now) {
        shut(now);
        i = to;
        visit++;
        end = now + step().length();
        left = null;
        waiting = null;
        over = null;
        log.add(new Ran(i, visit, now, null));
    }

    /** Brings the clock up to now and says what happened on the way. */
    List<News> advance(long now) {
        List<News> news = new ArrayList<>();
        while (end != null && now >= end) {
            long at = end;
            Step next = next();
            if (next == null) {
                finish(at);
                news.add(new News(What.END, at));
            } else if (waitHard && next.hard()) {
                end = null;
                waiting = at;
                news.add(new News(What.WAIT, at));
            } else {
                enter(i + 1, at);
                news.add(new News(What.STEP, at));
            }
        }
        return news;
    }

    void pause(long now) {
        if (end == null) return;
        left = Math.max(0, end - now);
        end = null;
        shut(now);
    }

    void play(long now) {
        if (waiting != null) {
            enter(i + 1, now);
            return;
        }
        if (left == null) return;
        end = now + left;
        left = null;
        log.add(new Ran(i, visit, now, null));
    }

    void skip(long now) {
        if (next() != null) enter(i + 1, now);
        else finish(now);
    }

    void back(long now) {
        long gone = step().length() - leftOf(now);
        enter(over != null || waiting != null || gone > 5000 ? i : Math.max(0, i - 1), now);
    }

    void finish(long now) {
        shut(now);
        end = null;
        left = null;
        waiting = null;
        over = now;
    }

    long leftOf(long now) {
        if (over != null || waiting != null) return 0;
        return Math.max(0, end != null ? end - now : left == null ? 0 : left);
    }

    long leftInAll(long now) {
        if (over != null) return 0;
        long sum = leftOf(now);
        for (int k = i + 1; k < steps.size(); k++) sum += steps.get(k).length();
        return sum;
    }

    // ---- in words

    static String nameOf(Step step) {
        if (step.hard()) return "Hard";
        String label = step.label.trim();
        String low = label.toLowerCase(Locale.ROOT);
        if (!label.isEmpty() && label.length() <= 12 && !low.startsWith("interval") && !low.startsWith("recovery")) return label;
        switch (step.kind) {
            case "warmup": return "Warm-up";
            case "cooldown": return "Cool-down";
            case "recover": return "Easy";
            default: return step.zone <= 1 ? "Easy" : step.zone == 2 ? "Steady" : step.zone == 3 ? "Tempo" : "Hard";
        }
    }

    /** Which of the main parts it is: { how they are called, the last one begun, how many }, or null when there is only one. */
    private Object[] part(int at) {
        int all = 0, begun = 0;
        boolean hard = true;
        TreeSet<String> names = new TreeSet<>();
        for (int k = 0; k < steps.size(); k++) {
            Step step = steps.get(k);
            if (!"work".equals(step.kind)) continue;
            all++;
            if (k <= at) begun++;
            hard &= step.hard();
            names.add(nameOf(step));
        }
        if (all < 2) return null;
        return new Object[] { hard ? "Interval" : names.size() == 1 && names.contains("Run") ? "Run" : "Part", begun, all };
    }

    String placeOf(int at) {
        Object[] part = part(at);
        if (part == null) return "";
        String word = (String) part[0], low = word.toLowerCase(Locale.ROOT);
        int n = (Integer) part[1], all = (Integer) part[2];
        if ("work".equals(steps.get(at).kind)) return word + " " + n + " of " + all;
        if (n == 0) return all + " " + low + "s to come";
        return n == all ? all + " " + low + "s done" : "After " + low + " " + n + " of " + all;
    }

    /** The same for a small tile: { "Interval", "2/4" }; a workout with one main part counts its steps. */
    String[] tileOf(int at) {
        Object[] part = part(at);
        return part == null ? new String[] { "Part", (at + 1) + "/" + steps.size() }
                : new String[] { (String) part[0], part[1] + "/" + part[2] };
    }

    private static String minutes(int n) {
        return n + " minute" + (n == 1 ? "" : "s");
    }

    static String spokenNext(Step step) {
        return "Next: " + nameOf(step).toLowerCase(Locale.ROOT) + ", " + minutes(step.minutes) + ".";
    }

    String spokenNow() {
        String place = "work".equals(step().kind) ? placeOf(i) : "";
        return (place.isEmpty() ? "" : place + ". ") + nameOf(step()) + ", " + minutes(step().minutes) + ".";
    }

    /** "2:37"; rounded up, as on the page. */
    static String clock(long ms) {
        long s = (ms + 999) / 1000;
        return s / 60 + ":" + String.format(Locale.ROOT, "%02d", s % 60);
    }

    /** "34 min", "1 h 45 min", as formatDuration on the page. */
    static String duration(long ms) {
        long all = (ms + 59999) / 60000, h = all / 60, m = all % 60;
        return h == 0 ? m + " min" : m == 0 ? h + " h" : h + " h " + m + " min";
    }
}
