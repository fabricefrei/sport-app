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
import java.time.OffsetDateTime;
import java.time.ZoneId;
import java.time.ZoneOffset;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import kotlin.jvm.JvmClassMappingKt;

/**
 * Writes the workouts logged in the app into Health Connect: the session and an estimate of its active calories, so that
 * other apps can count them. The server says what should stand there (services/health_export.py); this class adds what
 * is missing, corrects what changed and takes out what was deleted. A workout that another app recorded, or whose
 * calories it counts already, is left out. All calls block: use a background thread.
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
    private static final int MIN_KCAL = 10;
    /** A record this long that holds the whole workout is the running sum of a watch or a pedometer: it counted the
     * workout too, and how much of it nobody can tell. */
    private static final Duration DAY_SUM = Duration.ofHours(3);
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

    /** `wanted` is the server's answer: { since, items: [{ id, type, title, start, end, kcal, byHand }] }.
     * Returns { shared, kcal, written: [ids], leftOut: { id: the package that has it already }, counted: [ids of leftOut
     * whose calories that app counts, without a recording of the workout], later: [ids the phone's clock is behind] }. */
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
            ExerciseSessionRecord same = sameWorkout(recorded, start, end, item.getInt("type"),
                    item.getBoolean("byHand"));
            if (same != null) {
                leftOut.put(id, app(same));
                continue;
            }
            Map<String, Double> others = countedBetween(counted, start, end);
            double most = 0;
            String by = "";
            for (Map.Entry<String, Double> other : others.entrySet()) {
                if (other.getValue() <= most) continue;
                most = other.getValue();
                by = other.getKey();
            }
            long rest = Math.round(item.getInt("kcal") - most);
            if (rest < MIN_KCAL) {
                leftOut.put(id, by);
                calories.put(id);
                continue;
            }
            item.put("kcal", rest);
            kcal += (int) rest;
            keep.put(id, item);
            if (item.toString().equals(written.getString(id, null))) continue;
            ZoneOffset zone = OffsetDateTime.parse(item.getString("start")).getOffset();
            records.add(new ExerciseSessionRecord(start, zone, end, zone, about(item, now),
                    HealthTypes.ofLibrary(item.getInt("type")), item.getString("title")));
            records.add(new ActiveCaloriesBurnedRecord(start, zone, end, zone, Energy.kilocalories(rest), about(item, now)));
        }

        takeOut(written, keep, since);
        if (!records.isEmpty()) {
            HealthReader.await(done -> client.insertRecords(records, done)); // the same client id replaces the older version
        }
        SharedPreferences.Editor edit = written.edit().clear();
        for (Map.Entry<String, JSONObject> item : keep.entrySet()) edit.putString(item.getKey(), item.getValue().toString());
        edit.apply();
        return new JSONObject().put("shared", keep.size()).put("kcal", kcal).put("leftOut", leftOut)
                .put("written", new JSONArray(keep.keySet())).put("counted", calories).put("later", later);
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

    /** Another app's recording of this workout: the same sport on the same day, or at the same time for half of it
     * (not asked of one ticked off by hand: its time is made up). */
    private static ExerciseSessionRecord sameWorkout(List<ExerciseSessionRecord> recorded, Instant start, Instant end, int type,
                                                     boolean byHand) {
        ZoneId zone = ZoneId.systemDefault();
        for (ExerciseSessionRecord r : recorded) {
            Instant from = r.getStartTime().isAfter(start) ? r.getStartTime() : start;
            Instant to = r.getEndTime().isBefore(end) ? r.getEndTime() : end;
            if (!byHand && Duration.between(from, to).multipliedBy(2).compareTo(Duration.between(start, end)) >= 0) return r;
            if (sport(HealthTypes.ofAndroid(r.getExerciseType())) == sport(type)
                    && r.getStartTime().atZone(zone).toLocalDate().equals(start.atZone(zone).toLocalDate())) return r;
        }
        return null;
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
            out.merge(app(r), daySum ? Double.MAX_VALUE : kcal * shared / length.toMillis(), Double::sum);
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

    /** Health Connect only ever deletes an app's own records. */
    private void clear(Instant since, Instant now) throws Exception {
        TimeRangeFilter time = TimeRangeFilter.between(since, now);
        for (Class<? extends Record> type : WRITES) {
            HealthReader.await(done -> client.deleteRecords(JvmClassMappingKt.getKotlinClass(type), time, done));
        }
    }
}
