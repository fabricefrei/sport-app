package io.github.fabricefrei.sportapp;
import android.app.Activity; import android.os.Bundle; import android.util.Log;
import androidx.health.connect.client.HealthConnectClient;
import androidx.health.connect.client.records.*;
import androidx.health.connect.client.records.metadata.*;
import androidx.health.connect.client.units.*;
import java.time.*; import java.util.*;
/** Test only: another app that recorded a run with all its numbers, a gym session and a walk. */
public class SeedActivity extends Activity {
    @Override protected void onCreate(Bundle b) { super.onCreate(b); requestPermissions(new String[] { "android.permission.health.WRITE_EXERCISE", "android.permission.health.WRITE_HEART_RATE", "android.permission.health.WRITE_DISTANCE", "android.permission.health.WRITE_SPEED", "android.permission.health.WRITE_POWER", "android.permission.health.WRITE_ELEVATION_GAINED", "android.permission.health.WRITE_ACTIVE_CALORIES_BURNED" }, 1); }
    @Override public void onRequestPermissionsResult(int r, String[] p, int[] g) { new Thread(this::seed).start(); }
    Metadata m() { return Metadata.activelyRecorded(new Device(Device.TYPE_WATCH, null, null)); }
    void seed() {
        try {
            HealthConnectClient c = HealthConnectClient.getOrCreate(this);
            ZoneOffset z = ZoneOffset.UTC; List<androidx.health.connect.client.records.Record> all = new ArrayList<>();
            Instant s = Instant.now().minus(Duration.ofDays(3)).truncatedTo(java.time.temporal.ChronoUnit.HOURS), e = s.plusSeconds(2400);
            all.add(new ExerciseSessionRecord(s, z, e, z, m(), ExerciseSessionRecord.EXERCISE_TYPE_RUNNING, "Seeded run"));
            all.add(new DistanceRecord(s, z, e, z, Length.meters(7200), m()));
            all.add(new ElevationGainedRecord(s, z, e, z, Length.meters(85), m()));
            List<HeartRateRecord.Sample> hr = new ArrayList<>(); List<SpeedRecord.Sample> sp = new ArrayList<>(); List<PowerRecord.Sample> pw = new ArrayList<>();
            for (int i = 0; i < 2400; i += 5) { Instant t = s.plusSeconds(i); hr.add(new HeartRateRecord.Sample(t, 140 + i % 20)); sp.add(new SpeedRecord.Sample(t, Velocity.metersPerSecond(3))); pw.add(new PowerRecord.Sample(t, Power.watts(250))); }
            all.add(new HeartRateRecord(s, z, e, z, hr, m())); all.add(new SpeedRecord(s, z, e, z, sp, m())); all.add(new PowerRecord(s, z, e, z, pw, m()));
            Instant g = s.plus(Duration.ofDays(1));
            all.add(new ExerciseSessionRecord(g, z, g.plusSeconds(3000), z, m(), ExerciseSessionRecord.EXERCISE_TYPE_STRENGTH_TRAINING, null));
            all.add(new ExerciseSessionRecord(g.plusSeconds(7200), z, g.plusSeconds(9000), z, m(), ExerciseSessionRecord.EXERCISE_TYPE_ROCK_CLIMBING, "Boulders"));
            all.add(new ExerciseSessionRecord(g.plusSeconds(14400), z, g.plusSeconds(16000), z, m(), ExerciseSessionRecord.EXERCISE_TYPE_OTHER_WORKOUT, "Something"));
            all.add(new ActiveCaloriesBurnedRecord(g, z, g.plusSeconds(3000), z, Energy.kilocalories(180), m()));
            HealthReader.await(d -> c.insertRecords(all, d));
            Log.i("SEED", "seeded " + all.size());
        } catch (Throwable x) { Log.e("SEED", "failed", x); }
    }
}
