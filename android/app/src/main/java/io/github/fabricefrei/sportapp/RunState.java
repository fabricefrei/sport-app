package io.github.fabricefrei.sportapp;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * An endurance workout that runs, as the web app handed it over (js/endurance-run.js): { id, title, run, sound, voice,
 * large, floors }. `run` is the clock with its `rev`, one more with every tap, on whichever side it was made.
 */
final class RunState {
    String id, title;
    IntervalClock clock;
    int rev;
    boolean sound, voice;
    boolean large; // the heart rate large, the time below it
    int[] floors = new int[0]; // where the five zones begin, or empty
    // The heart rates the strap sent while the workout ran, for its average.
    long beats;
    int beatCount;

    int average() {
        return beatCount < 10 ? 0 : Math.round(beats / (float) beatCount);
    }

    static RunState parse(String json) throws JSONException {
        JSONObject all = new JSONObject(json), run = all.getJSONObject("run");
        RunState state = new RunState();
        state.id = all.getString("id");
        state.title = all.optString("title");
        state.sound = all.optBoolean("sound", true);
        state.voice = all.optBoolean("voice", true);
        state.large = all.optBoolean("large");
        state.beats = all.optLong("beats");
        state.beatCount = all.optInt("beatCount");
        JSONArray floors = all.optJSONArray("floors");
        if (floors != null && floors.length() == 5) {
            state.floors = new int[5];
            for (int k = 0; k < 5; k++) state.floors[k] = floors.getInt(k);
        }

        IntervalClock clock = new IntervalClock();
        JSONArray steps = run.getJSONArray("steps");
        for (int k = 0; k < steps.length(); k++) {
            JSONObject step = steps.getJSONObject(k);
            clock.steps.add(new IntervalClock.Step(step.optString("kind"), step.isNull("label") ? "" : step.optString("label"),
                    step.getInt("minutes"), step.optInt("zone", 1)));
        }
        clock.i = run.getInt("i");
        if (clock.i < 0 || clock.i >= clock.steps.size()) throw new JSONException("no such step");
        clock.visit = run.getInt("visit");
        clock.end = time(run, "end");
        clock.left = time(run, "left");
        clock.waiting = time(run, "waiting");
        clock.over = time(run, "over");
        clock.waitHard = run.optBoolean("waitHard");
        JSONArray log = run.getJSONArray("log");
        for (int k = 0; k < log.length(); k++) {
            JSONObject ran = log.getJSONObject(k);
            clock.log.add(new IntervalClock.Ran(ran.getInt("i"), ran.getInt("visit"), ran.getLong("from"), time(ran, "to")));
        }
        state.clock = clock;
        state.rev = run.optInt("rev");
        return state;
    }

    private static Long time(JSONObject from, String name) throws JSONException {
        return from.isNull(name) ? null : from.getLong(name);
    }

    String json() {
        try {
            JSONArray steps = new JSONArray(), log = new JSONArray(), zones = new JSONArray();
            for (IntervalClock.Step step : clock.steps) {
                steps.put(new JSONObject().put("kind", step.kind).put("label", step.label).put("minutes", step.minutes).put("zone", step.zone));
            }
            for (IntervalClock.Ran ran : clock.log) {
                log.put(new JSONObject().put("i", ran.i).put("visit", ran.visit).put("from", ran.from).put("to", orNull(ran.to)));
            }
            for (int floor : floors) zones.put(floor);
            JSONObject run = new JSONObject().put("steps", steps).put("i", clock.i).put("visit", clock.visit)
                    .put("end", orNull(clock.end)).put("left", orNull(clock.left)).put("waiting", orNull(clock.waiting))
                    .put("over", orNull(clock.over)).put("waitHard", clock.waitHard).put("log", log).put("rev", rev);
            return new JSONObject().put("id", id).put("title", title).put("run", run).put("sound", sound).put("voice", voice)
                    .put("large", large).put("floors", zones).put("beats", beats).put("beatCount", beatCount).toString();
        } catch (JSONException impossible) {
            return "";
        }
    }

    private static Object orNull(Long value) {
        return value == null ? JSONObject.NULL : value;
    }

    /** Further along than the other copy of the same workout: more taps, or as many and more steps. */
    boolean newerThan(RunState other) {
        return id.equals(other.id) && (rev > other.rev || rev == other.rev && clock.visit > other.clock.visit);
    }

    /** The zone a heart rate lies in, 1 to 5, or 0 without zones. */
    int zoneOf(int bpm) {
        if (floors.length == 0) return 0;
        int zone = 1;
        for (int k = 1; k < 5; k++) if (bpm >= floors[k]) zone = k + 1;
        return zone;
    }

    /** Where it stands on a scale of five zones of the same width, 0 to 1. The last one is as wide as the one before. */
    float placeOf(int bpm) {
        int top = floors[4] + (floors[4] - floors[3]);
        int held = Math.max(floors[0], Math.min(top, bpm)), zone = zoneOf(held);
        int from = floors[zone - 1], to = zone == 5 ? top : floors[zone];
        return (zone - 1 + (held - from) / (float) Math.max(1, to - from)) / 5;
    }
}
