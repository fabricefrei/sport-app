package io.github.fabricefrei.sportapp;

import android.annotation.TargetApi;
import android.content.Context;
import android.os.Build;

import androidx.health.connect.client.HealthConnectClient;
import androidx.health.connect.client.aggregate.AggregateMetric;
import androidx.health.connect.client.aggregate.AggregationResult;
import androidx.health.connect.client.permission.HealthPermission;
import androidx.health.connect.client.records.DistanceRecord;
import androidx.health.connect.client.records.ElevationGainedRecord;
import androidx.health.connect.client.records.ExerciseSessionRecord;
import androidx.health.connect.client.records.HeartRateRecord;
import androidx.health.connect.client.records.PowerRecord;
import androidx.health.connect.client.records.Record;
import androidx.health.connect.client.records.SpeedRecord;
import androidx.health.connect.client.records.metadata.DataOrigin;
import androidx.health.connect.client.request.AggregateRequest;
import androidx.health.connect.client.request.ReadRecordsRequest;
import androidx.health.connect.client.response.ReadRecordsResponse;
import androidx.health.connect.client.time.TimeRangeFilter;
import androidx.health.connect.client.units.Length;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

import kotlin.coroutines.Continuation;
import kotlin.coroutines.EmptyCoroutineContext;
import kotlin.jvm.JvmClassMappingKt;
import kotlinx.coroutines.BuildersKt;
import kotlinx.coroutines.TimeoutKt;

/**
 * Reads recorded workouts from Health Connect: part of Android from version 14 on, an app from the Play Store on
 * Android 9 to 13. Google's library speaks to both. Never the route: the permission for it is not even asked for.
 * HealthWriter.java writes. All calls block: use a background thread.
 */
@TargetApi(Build.VERSION_CODES.P)
final class HealthReader {

    private static final String READ_EXERCISE = HealthPermission.PERMISSION_PREFIX + "READ_EXERCISE";
    private static final String READ_HEART_RATE = HealthPermission.PERMISSION_PREFIX + "READ_HEART_RATE";
    private static final String READ_DISTANCE = HealthPermission.PERMISSION_PREFIX + "READ_DISTANCE";
    private static final String READ_SPEED = HealthPermission.PERMISSION_PREFIX + "READ_SPEED";
    private static final String READ_POWER = HealthPermission.PERMISSION_PREFIX + "READ_POWER";
    private static final String READ_ELEVATION = HealthPermission.PERMISSION_PREFIX + "READ_ELEVATION_GAINED";

    /** Without the first one there is nothing to read; the others only add numbers. */
    static final String[] PERMISSIONS = {
            READ_EXERCISE, READ_HEART_RATE, READ_DISTANCE, READ_SPEED, READ_POWER, READ_ELEVATION,
    };

    private static final int DAYS = 30; // Health Connect shows an app no more than this
    private static final long TIMEOUT_MS = 30_000;
    private static final int PAGE = 1000;

    private interface Adder<R> {
        void add(R record, JSONArray out) throws JSONException;
    }

    /** A call into the library, which is written for Kotlin's coroutines. */
    interface Call<T> {
        Object start(Continuation<? super T> done);
    }

    private final Context context;
    final HealthConnectClient client;
    private final Map<String, ExerciseSessionRecord> listed = new HashMap<>();

    HealthReader(Context context) {
        this.context = context;
        this.client = HealthConnectClient.getOrCreate(context);
    }

    /** Waits for the answer; what went wrong in the library is thrown here. */
    static <T> T await(Call<T> call) throws Exception {
        return BuildersKt.<T>runBlocking(EmptyCoroutineContext.INSTANCE, (scope, done) ->
                TimeoutKt.<T>withTimeout(TIMEOUT_MS, (inner, answered) -> call.start(answered), done));
    }

    Set<String> granted() throws Exception {
        return await(client.getPermissionController()::getGrantedPermissions);
    }

    boolean mayRead() throws Exception {
        return granted().contains(READ_EXERCISE);
    }

    /** The workouts of the last 30 days: id, type, start and end of each. */
    JSONArray list() throws Exception {
        Instant now = Instant.now();
        listed.clear();
        JSONArray out = new JSONArray();
        for (ExerciseSessionRecord s : read(ExerciseSessionRecord.class, now.minus(Duration.ofDays(DAYS)), now, null)) {
            if (context.getPackageName().equals(s.getMetadata().getDataOrigin().getPackageName())) continue; // HealthWriter
            listed.put(s.getMetadata().getId(), s);
            out.put(head(s));
        }
        return out;
    }

    /** One listed workout with its numbers, as the server takes it (schemas/health.py). */
    JSONObject details(String id) throws Exception {
        ExerciseSessionRecord s = listed.get(id);
        if (s == null) throw new IllegalArgumentException("Not listed: " + id);
        Set<String> granted = granted();
        DataOrigin app = s.getMetadata().getDataOrigin();
        JSONObject out = head(s);
        out.put("title", s.getTitle() == null ? "" : s.getTitle());
        out.put("app", app.getPackageName());
        if (granted.contains(READ_DISTANCE)) put(out, "distanceM", total(DistanceRecord.DISTANCE_TOTAL, s, app));
        if (granted.contains(READ_ELEVATION)) {
            put(out, "elevationM", total(ElevationGainedRecord.ELEVATION_GAINED_TOTAL, s, app));
        }
        if (granted.contains(READ_HEART_RATE)) {
            Adder<HeartRateRecord> add = (r, to) -> {
                for (HeartRateRecord.Sample p : r.getSamples()) sample(to, s, p.getTime(), p.getBeatsPerMinute());
            };
            JSONArray hr = samples(HeartRateRecord.class, s, app, add);
            // Some watches write the heart rate through another app than the workout.
            out.put("hr", hr.length() > 0 ? hr : samples(HeartRateRecord.class, s, null, add));
        }
        if (granted.contains(READ_SPEED)) {
            out.put("speed", samples(SpeedRecord.class, s, app, (r, to) -> {
                for (SpeedRecord.Sample p : r.getSamples()) sample(to, s, p.getTime(), p.getSpeed().getMetersPerSecond());
            }));
        }
        if (granted.contains(READ_POWER)) {
            out.put("power", samples(PowerRecord.class, s, app, (r, to) -> {
                for (PowerRecord.Sample p : r.getSamples()) sample(to, s, p.getTime(), p.getPower().getWatts());
            }));
        }
        return out;
    }

    private static JSONObject head(ExerciseSessionRecord s) throws JSONException {
        return new JSONObject()
                .put("id", s.getMetadata().getId())
                .put("type", HealthTypes.ofAndroid(s.getExerciseType()))
                .put("start", s.getStartTime().toString())
                .put("end", s.getEndTime().toString());
    }

    private static void put(JSONObject out, String key, Length length) throws JSONException {
        if (length != null) out.put(key, length.getMeters());
    }

    /** [seconds since the start, value], only inside the workout. */
    private static void sample(JSONArray out, ExerciseSessionRecord s, Instant at, double value) throws JSONException {
        if (at.isBefore(s.getStartTime()) || !at.isBefore(s.getEndTime())) return;
        long seconds = Duration.between(s.getStartTime(), at).getSeconds();
        out.put(new JSONArray().put(seconds).put(Math.round(value * 100) / 100.0));
    }

    private <R extends Record> JSONArray samples(Class<R> type, ExerciseSessionRecord s, DataOrigin app, Adder<R> add)
            throws Exception {
        JSONArray out = new JSONArray();
        // A record of many samples can begin before the workout does.
        Instant from = s.getStartTime().minus(Duration.ofHours(1));
        for (R record : read(type, from, s.getEndTime(), app)) add.add(record, out);
        return out;
    }

    private static Set<DataOrigin> only(DataOrigin app) {
        return app == null ? Collections.emptySet() : Collections.singleton(app);
    }

    <R extends Record> List<R> read(Class<R> type, Instant from, Instant to, DataOrigin app) throws Exception {
        List<R> all = new ArrayList<>();
        String page = null;
        do {
            ReadRecordsRequest<R> request = new ReadRecordsRequest<>(JvmClassMappingKt.getKotlinClass(type),
                    TimeRangeFilter.between(from, to), only(app), true, PAGE, page);
            ReadRecordsResponse<R> response = await(done -> client.readRecords(request, done));
            all.addAll(response.getRecords());
            page = response.getPageToken();
        } while (page != null && !page.isEmpty());
        return all;
    }

    private Length total(AggregateMetric<Length> what, ExerciseSessionRecord s, DataOrigin app) throws Exception {
        AggregateRequest request = new AggregateRequest(Collections.singleton(what),
                TimeRangeFilter.between(s.getStartTime(), s.getEndTime()), only(app));
        AggregationResult result = await(done -> client.aggregate(request, done));
        return result.get(what);
    }

    static Set<String> setOf(String[] permissions) {
        return new HashSet<>(Arrays.asList(permissions));
    }
}
