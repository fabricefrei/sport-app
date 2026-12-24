package io.github.fabricefrei.sportapp;

import android.annotation.TargetApi;
import android.content.Context;
import android.content.pm.PackageManager;
import android.health.connect.AggregateRecordsRequest;
import android.health.connect.AggregateRecordsResponse;
import android.health.connect.HealthConnectException;
import android.health.connect.HealthConnectManager;
import android.health.connect.HealthPermissions;
import android.health.connect.ReadRecordsRequestUsingFilters;
import android.health.connect.ReadRecordsResponse;
import android.health.connect.TimeInstantRangeFilter;
import android.health.connect.datatypes.AggregationType;
import android.health.connect.datatypes.DataOrigin;
import android.health.connect.datatypes.DistanceRecord;
import android.health.connect.datatypes.ElevationGainedRecord;
import android.health.connect.datatypes.ExerciseSessionRecord;
import android.health.connect.datatypes.HeartRateRecord;
import android.health.connect.datatypes.PowerRecord;
import android.health.connect.datatypes.Record;
import android.health.connect.datatypes.SpeedRecord;
import android.health.connect.datatypes.units.Length;
import android.os.OutcomeReceiver;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

import java.time.Duration;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

/**
 * Reads recorded workouts from Health Connect, the health store built into Android 14 and later (older
 * versions would need Google's library, so they are left out). Never the route: the permission for it is
 * not even asked for. HealthWriter.java writes. All calls block: use a background thread.
 */
@TargetApi(34)
final class HealthReader {

    /** Without the first one there is nothing to read; the others only add numbers. */
    static final String[] PERMISSIONS = {
            HealthPermissions.READ_EXERCISE,
            HealthPermissions.READ_HEART_RATE,
            HealthPermissions.READ_DISTANCE,
            HealthPermissions.READ_SPEED,
            HealthPermissions.READ_POWER,
            HealthPermissions.READ_ELEVATION_GAINED,
    };

    private static final int DAYS = 30; // Health Connect shows an app no more than this
    private static final int TIMEOUT_S = 30;

    private interface Adder<R> {
        void add(R record, JSONArray out) throws JSONException;
    }

    private final Context context;
    private final HealthConnectManager manager;
    private final Map<String, ExerciseSessionRecord> listed = new HashMap<>();

    HealthReader(Context context) {
        this.context = context;
        this.manager = context.getSystemService(HealthConnectManager.class);
    }

    boolean available() {
        return manager != null;
    }

    boolean granted() {
        return has(HealthPermissions.READ_EXERCISE);
    }

    private boolean has(String permission) {
        return context.checkSelfPermission(permission) == PackageManager.PERMISSION_GRANTED;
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
        DataOrigin app = s.getMetadata().getDataOrigin();
        Instant start = s.getStartTime();
        JSONObject out = head(s);
        out.put("title", s.getTitle() == null ? "" : s.getTitle().toString());
        out.put("app", app.getPackageName() == null ? "" : app.getPackageName());
        if (has(HealthPermissions.READ_DISTANCE)) {
            put(out, "distanceM", total(DistanceRecord.DISTANCE_TOTAL, s, app));
        }
        if (has(HealthPermissions.READ_ELEVATION_GAINED)) {
            put(out, "elevationM", total(ElevationGainedRecord.ELEVATION_GAINED_TOTAL, s, app));
        }
        if (has(HealthPermissions.READ_HEART_RATE)) {
            Adder<HeartRateRecord> add = (r, to) -> {
                for (HeartRateRecord.HeartRateSample p : r.getSamples()) {
                    sample(to, s, p.getTime(), p.getBeatsPerMinute());
                }
            };
            JSONArray hr = samples(HeartRateRecord.class, s, app, add);
            // Some watches write the heart rate through another app than the workout.
            out.put("hr", hr.length() > 0 ? hr : samples(HeartRateRecord.class, s, null, add));
        }
        if (has(HealthPermissions.READ_SPEED)) {
            out.put("speed", samples(SpeedRecord.class, s, app, (r, to) -> {
                for (SpeedRecord.SpeedRecordSample p : r.getSamples()) {
                    sample(to, s, p.getTime(), p.getSpeed().getInMetersPerSecond());
                }
            }));
        }
        if (has(HealthPermissions.READ_POWER)) {
            out.put("power", samples(PowerRecord.class, s, app, (r, to) -> {
                for (PowerRecord.PowerRecordSample p : r.getSamples()) {
                    sample(to, s, p.getTime(), p.getPower().getInWatts());
                }
            }));
        }
        return out;
    }

    private static JSONObject head(ExerciseSessionRecord s) throws JSONException {
        return new JSONObject()
                .put("id", s.getMetadata().getId())
                .put("type", s.getExerciseType())
                .put("start", s.getStartTime().toString())
                .put("end", s.getEndTime().toString());
    }

    private static void put(JSONObject out, String key, Length length) throws JSONException {
        if (length != null) out.put(key, length.getInMeters());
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

    <R extends Record> List<R> read(Class<R> type, Instant from, Instant to, DataOrigin app) throws Exception {
        List<R> all = new ArrayList<>();
        long page = -1;
        do {
            ReadRecordsRequestUsingFilters.Builder<R> request = new ReadRecordsRequestUsingFilters.Builder<>(type)
                    .setTimeRangeFilter(new TimeInstantRangeFilter.Builder().setStartTime(from).setEndTime(to).build());
            if (app != null) request.addDataOrigins(app);
            if (page != -1) request.setPageToken(page);
            Answer<ReadRecordsResponse<R>> answer = new Answer<>();
            manager.readRecords(request.build(), Runnable::run, answer);
            ReadRecordsResponse<R> response = answer.get();
            all.addAll(response.getRecords());
            page = response.getNextPageToken();
        } while (page != -1);
        return all;
    }

    private Length total(AggregationType<Length> what, ExerciseSessionRecord s, DataOrigin app) throws Exception {
        AggregateRecordsRequest<Length> request = new AggregateRecordsRequest.Builder<Length>(
                new TimeInstantRangeFilter.Builder().setStartTime(s.getStartTime()).setEndTime(s.getEndTime()).build())
                .addAggregationType(what).addDataOriginsFilter(app).build();
        Answer<AggregateRecordsResponse<Length>> answer = new Answer<>();
        manager.aggregate(request, Runnable::run, answer);
        return answer.get().get(what);
    }

    static final class Answer<T> implements OutcomeReceiver<T, HealthConnectException> {
        private final CompletableFuture<T> future = new CompletableFuture<>();

        @Override
        public void onResult(T result) {
            future.complete(result);
        }

        @Override
        public void onError(HealthConnectException error) {
            future.completeExceptionally(error);
        }

        T get() throws Exception {
            return future.get(TIMEOUT_S, TimeUnit.SECONDS);
        }
    }
}
