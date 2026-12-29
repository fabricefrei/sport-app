package io.github.fabricefrei.sportapp;

import android.annotation.TargetApi;
import android.content.Context;
import android.content.SharedPreferences;
import android.health.connect.datatypes.ExerciseSessionType;
import android.os.Build;

import androidx.health.connect.client.HealthConnectClient;
import androidx.health.connect.client.records.ActiveCaloriesBurnedRecord;
import androidx.health.connect.client.records.ExerciseSessionRecord;
import androidx.health.connect.client.records.Record;
import androidx.health.connect.client.records.metadata.Device;
import androidx.health.connect.client.records.metadata.Metadata;
import androidx.health.connect.client.time.TimeRangeFilter;
import androidx.health.connect.client.units.Energy;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.IdentityHashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;

import kotlin.jvm.JvmClassMappingKt;

/**
 * Writes the workouts logged in the app into Health Connect: the session and an estimate of its active calories, so that
 * other apps can count them. The server says what should stand there (services/health_export.py); this class adds what
 * is missing, corrects what changed and takes out what was deleted. Each of the two goes out again on its own, once another
 * app has it there (the owner, 2026-12-28): the session when another app recorded the workout, the calories when another app
 * counts them. All calls block: use a background thread.
 */
@TargetApi(Build.VERSION_CODES.P)
final class HealthWriter {

    /** Reading is needed to see what other apps recorded and count already. */
    static final String[] PERMISSIONS = {
            HealthReader.PERMISSION + "WRITE_EXERCISE",
            HealthReader.PERMISSION + "WRITE_ACTIVE_CALORIES_BURNED",
            HealthReader.PERMISSION + "READ_ACTIVE_CALORIES_BURNED",
            HealthReader.PERMISSION + "READ_EXERCISE",
    };

    private static final List<Class<? extends Record>> WRITES =
            Arrays.asList(ExerciseSessionRecord.class, ActiveCaloriesBurnedRecord.class);
    private static final String WRITTEN = "health-written"; // id -> what was written, to see what changed
    /** In what is remembered of a workout: which of the two records stand there. */
    private static final String SESSION = "session";
    private static final String CALORIES = "calories";
    private static final int MIN_KCAL = 10;
    /** A record this long that holds the whole workout is the running sum of a watch or a pedometer: how much of it the
     * workout was nobody can tell, at most all of it. */
    private static final Duration DAY_SUM = Duration.ofHours(3);
    /** What a device measured is better than our estimate, also when it is less. Under a quarter of it, it is not the
     * workout but a few steps on the way. */
    private static final int ENOUGH = 4;
    /** A workout goes out right after its finish: the server's clock may be a little ahead of the phone's. */
    private static final Duration CLOCKS_DIFFER = Duration.ofMinutes(10);

    private final Context context;
    private final HealthConnectClient client;
    private final HealthReader reader;

    HealthWriter(Context context, HealthReader reader) {
        this.context = context;
        this.reader = reader;
        this.client = reader.client;
    }

    boolean mayWrite() throws Exception {
        return reader.granted().containsAll(HealthReader.setOf(PERMISSIONS));
    }

    /** `wanted` is the server's answer: { since, items: [{ id, type, title, start, end, kcal, byHand, recording }] };
     * `recording` { start, end } when the server knows that a device recorded it.
     * Returns { shared, kcal, written: [ids], leftOut: { id: the package whose calories are there, both are }, counted: [ids
     * of leftOut whose calories come from another app than the recording], beside: { id: the package that recorded it, only
     * our calories stand there }, sessionOnly: { id: the package that counts the calories, only our session stands there },
     * later: [ids the phone's clock is behind] }. */
    JSONObject write(String wanted) throws Exception {
        JSONObject list = new JSONObject(wanted);
        JSONArray items = list.getJSONArray("items");
        Instant since = time(list.getString("since"));
        Instant now = Instant.now();
        SharedPreferences written = context.getSharedPreferences(WRITTEN, Context.MODE_PRIVATE);
        if (written.getAll().isEmpty()) clear(since, now); // a new install does not know what the last one wrote

        List<ActiveCaloriesBurnedRecord> counted = ofOthers(ActiveCaloriesBurnedRecord.class, since, now);
        List<ExerciseSessionRecord> recorded = ofOthers(ExerciseSessionRecord.class, since, now);
        Map<String, JSONObject> keep = new HashMap<>();
        List<Record> records = new ArrayList<>();
        int kcal = 0;
        JSONObject leftOut = new JSONObject();
        JSONArray calories = new JSONArray();
        JSONArray later = new JSONArray();
        JSONObject beside = new JSONObject();
        JSONObject sessionOnly = new JSONObject();
        ExerciseSessionRecord[] recordings = recordingsOf(items, recorded);
        for (int i = 0; i < items.length(); i++) {
            JSONObject item = items.getJSONObject(i);
            Instant start = time(item.getString("start"));
            Instant end = time(item.getString("end"));
            String id = item.getString("id");
            if (end.isAfter(now) && end.isBefore(now.plus(CLOCKS_DIFFER))) end = now; // just finished
            if (end.isAfter(now) || !start.isBefore(end)) { // next time
                later.put(id);
                continue;
            }
            ExerciseSessionRecord same = recordings[i];
            Instant[] known = span(item);
            // Another app's calories lie where it recorded the workout, not where ours say it was.
            Map<String, Double> others = same != null ? countedBetween(counted, same.getStartTime(), same.getEndTime())
                    : known != null ? countedBetween(counted, known[0], known[1]) : countedBetween(counted, start, end);
            double most = 0;
            String by = "";
            for (Map.Entry<String, Double> other : others.entrySet()) {
                if (other.getValue() <= most) continue;
                most = other.getValue();
                by = other.getKey();
            }
            long rest = Math.round(item.getInt("kcal") - most);
            boolean measured = (same != null || known != null) && most * ENOUGH >= item.getInt("kcal");
            boolean hasCalories = measured || rest < MIN_KCAL;
            if (hasCalories && same != null) {
                leftOut.put(id, by);
                if (!by.equals(app(same))) calories.put(id);
                continue;
            }
            if (same != null) beside.put(id, app(same));
            if (hasCalories) {
                sessionOnly.put(id, by);
                rest = 0;
            }
            item.put(SESSION, same == null);
            item.put(CALORIES, !hasCalories);
            item.put("kcal", rest);
            kcal += (int) rest;
            keep.put(id, item);
            if (item.toString().equals(written.getString(id, null))) continue;
            ZoneOffset zone = OffsetDateTime.parse(item.getString("start")).getOffset();
            if (same == null) records.add(new ExerciseSessionRecord(start, zone, end, zone, about(item, now),
                    HealthTypes.ofLibrary(item.getInt("type")), item.getString("title")));
            if (!hasCalories) records.add(new ActiveCaloriesBurnedRecord(start, zone, end, zone, Energy.kilocalories(rest), about(item, now)));
        }

        takeOut(written, keep, since);
        takeOutPart(ExerciseSessionRecord.class, SESSION, written, keep);
        takeOutPart(ActiveCaloriesBurnedRecord.class, CALORIES, written, keep);
        if (!records.isEmpty()) {
            HealthReader.await(done -> client.insertRecords(records, done)); // the same client id replaces the older version
        }
        SharedPreferences.Editor edit = written.edit().clear();
        for (Map.Entry<String, JSONObject> item : keep.entrySet()) edit.putString(item.getKey(), item.getValue().toString());
        edit.apply();
        return new JSONObject().put("shared", keep.size()).put("kcal", kcal).put("leftOut", leftOut)
                .put("written", new JSONArray(keep.keySet())).put("counted", calories).put("beside", beside)
                .put("sessionOnly", sessionOnly)
                .put("later", later);
    }

    private static Metadata about(JSONObject item, Instant now) throws JSONException {
        Device phone = new Device(Device.TYPE_PHONE, null, null);
        return item.getBoolean("byHand")
                ? Metadata.manualEntry(item.getString("id"), now.toEpochMilli(), phone)
                : Metadata.activelyRecorded(phone, item.getString("id"), now.toEpochMilli());
    }

    /** "2026-12-22T18:00:00+01:00" */
    private static Instant time(String text) {
        return OffsetDateTime.parse(text).toInstant();
    }

    private static String app(Record record) {
        return record.getMetadata().getDataOrigin().getPackageName();
    }

    private <R extends Record> List<R> ofOthers(Class<R> type, Instant since, Instant now) throws Exception {
        List<R> out = new ArrayList<>();
        // A day's sum begins before the workout does.
        for (R r : reader.read(type, since.minus(Duration.ofDays(1)), now, null)) {
            if (!context.getPackageName().equals(app(r))) out.add(r);
        }
        return out;
    }

    /** When the server knows that a device recorded this workout; null when it does not. */
    private static Instant[] span(JSONObject item) throws JSONException {
        JSONObject known = item.optJSONObject("recording");
        return known == null ? null : new Instant[] { time(known.getString("start")), time(known.getString("end")) };
    }

    /** Other apps' recordings of these workouts, null where there is none: at the same time for half of it (ours, not asked
     * of one ticked off by hand because its time is made up, or the recording's the server knows), else the same sport on the
     * same day. One that only shares the day stands for one workout: its calories are not those of a second one. */
    private static ExerciseSessionRecord[] recordingsOf(JSONArray items, List<ExerciseSessionRecord> recorded)
            throws JSONException {
        ExerciseSessionRecord[] out = new ExerciseSessionRecord[items.length()];
        Set<ExerciseSessionRecord> used = Collections.newSetFromMap(new IdentityHashMap<>());
        for (int i = 0; i < out.length; i++) {
            JSONObject item = items.getJSONObject(i);
            Instant[] known = span(item);
            for (ExerciseSessionRecord r : recorded) {
                if (known != null && atTheSameTime(r, known[0], known[1]) || !item.getBoolean("byHand")
                        && atTheSameTime(r, time(item.getString("start")), time(item.getString("end")))) {
                    if (out[i] == null) out[i] = r;
                    used.add(r);
                }
            }
        }
        ZoneId zone = ZoneId.systemDefault();
        for (int i = 0; i < out.length; i++) {
            JSONObject item = items.getJSONObject(i);
            LocalDate day = time(item.getString("start")).atZone(zone).toLocalDate();
            for (ExerciseSessionRecord r : recorded) {
                if (out[i] != null) break;
                if (used.contains(r) || sport(HealthTypes.ofAndroid(r.getExerciseType())) != sport(item.getInt("type"))
                        || !r.getStartTime().atZone(zone).toLocalDate().equals(day)) continue;
                out[i] = r;
                used.add(r);
            }
        }
        return out;
    }

    private static boolean atTheSameTime(ExerciseSessionRecord r, Instant start, Instant end) {
        Instant from = r.getStartTime().isAfter(start) ? r.getStartTime() : start;
        Instant to = r.getEndTime().isBefore(end) ? r.getEndTime() : end;
        return Duration.between(from, to).multipliedBy(2).compareTo(Duration.between(start, end)) >= 0;
    }

    /** One number for the types that apps use for the same sport. */
    private static int sport(int type) {
        switch (type) {
            case ExerciseSessionType.EXERCISE_SESSION_TYPE_RUNNING_TREADMILL:
                return ExerciseSessionType.EXERCISE_SESSION_TYPE_RUNNING;
            case ExerciseSessionType.EXERCISE_SESSION_TYPE_BIKING_STATIONARY:
                return ExerciseSessionType.EXERCISE_SESSION_TYPE_BIKING;
            case ExerciseSessionType.EXERCISE_SESSION_TYPE_SWIMMING_OPEN_WATER:
                return ExerciseSessionType.EXERCISE_SESSION_TYPE_SWIMMING_POOL;
            case ExerciseSessionType.EXERCISE_SESSION_TYPE_ROWING_MACHINE:
                return ExerciseSessionType.EXERCISE_SESSION_TYPE_ROWING;
            case ExerciseSessionType.EXERCISE_SESSION_TYPE_WEIGHTLIFTING:
            case ExerciseSessionType.EXERCISE_SESSION_TYPE_CALISTHENICS:
                return ExerciseSessionType.EXERCISE_SESSION_TYPE_STRENGTH_TRAINING;
            case ExerciseSessionType.EXERCISE_SESSION_TYPE_YOGA:
                return ExerciseSessionType.EXERCISE_SESSION_TYPE_STRETCHING;
            default:
                return type;
        }
    }

    /** Active kcal per app within the workout; a record that reaches beyond it counts by its share of time. */
    private static Map<String, Double> countedBetween(List<ActiveCaloriesBurnedRecord> counted, Instant start, Instant end) {
        Map<String, Double> out = new HashMap<>();
        for (ActiveCaloriesBurnedRecord r : counted) {
            Instant from = r.getStartTime().isAfter(start) ? r.getStartTime() : start;
            Instant to = r.getEndTime().isBefore(end) ? r.getEndTime() : end;
            double shared = Duration.between(from, to).toMillis();
            Duration length = Duration.between(r.getStartTime(), r.getEndTime());
            double kcal = r.getEnergy().getKilocalories();
            if (shared <= 0 || length.isZero() || kcal <= 0) continue;
            boolean daySum = length.compareTo(DAY_SUM) > 0 && from.equals(start) && to.equals(end);
            out.merge(app(r), daySum ? kcal : kcal * shared / length.toMillis(), Double::sum);
        }
        return out;
    }

    /** Workouts written before that are gone since, or counted by another app now. Older ones than the server looks at stay. */
    private void takeOut(SharedPreferences written, Map<String, JSONObject> keep, Instant since) throws Exception {
        List<String> gone = new ArrayList<>();
        for (Map.Entry<String, ?> old : written.getAll().entrySet()) {
            if (keep.containsKey(old.getKey())) continue;
            if (time(new JSONObject(String.valueOf(old.getValue())).getString("start")).isBefore(since)) continue;
            gone.add(old.getKey());
        }
        if (gone.isEmpty()) return;
        for (Class<? extends Record> type : WRITES) {
            HealthReader.await(done -> client.deleteRecords(JvmClassMappingKt.getKotlinClass(type),
                    Collections.emptyList(), gone, done));
        }
    }

    /** Another app has this part of these workouts by now, but not the other one, which stays. */
    private void takeOutPart(Class<? extends Record> type, String part, SharedPreferences written, Map<String, JSONObject> keep)
            throws Exception {
        List<String> gone = new ArrayList<>();
        for (Map.Entry<String, JSONObject> item : keep.entrySet()) {
            String old = written.getString(item.getKey(), null);
            // Older versions of the app always wrote both.
            if (old != null && new JSONObject(old).optBoolean(part, true) && !item.getValue().getBoolean(part)) {
                gone.add(item.getKey());
            }
        }
        if (gone.isEmpty()) return;
        HealthReader.await(done -> client.deleteRecords(JvmClassMappingKt.getKotlinClass(type), Collections.emptyList(), gone,
                done));
    }

    /** Health Connect only ever deletes an app's own records. */
    private void clear(Instant since, Instant now) throws Exception {
        TimeRangeFilter time = TimeRangeFilter.between(since, now);
        for (Class<? extends Record> type : WRITES) {
            HealthReader.await(done -> client.deleteRecords(JvmClassMappingKt.getKotlinClass(type), time, done));
        }
    }
}
