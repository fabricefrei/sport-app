package io.github.fabricefrei.sportapp;
import android.app.Activity; import android.os.Bundle; import android.util.Log;
import androidx.health.connect.client.HealthConnectClient;
import androidx.health.connect.client.records.*;
import androidx.health.connect.client.records.metadata.*;
import androidx.health.connect.client.units.*;
import java.time.*; import java.util.*;
/** Test only: another app. Extra "what": S_type_start_end or K_kcal_start_end (ms), joined by "--". */
public class SeedActivity extends Activity {
    @Override protected void onCreate(Bundle b) { super.onCreate(b); String what = getIntent().getStringExtra("what"); if (what != null) new Thread(() -> seed(what)).start(); }
    Metadata m() { return Metadata.activelyRecorded(new Device(Device.TYPE_WATCH, null, null)); }
    void seed(String what) {
        try {
            HealthConnectClient c = HealthConnectClient.getOrCreate(this);
            ZoneOffset z = ZoneOffset.UTC; List<androidx.health.connect.client.records.Record> all = new ArrayList<>();
            for (String w : what.split("--")) {
                String[] p = w.split("_"); Instant s = Instant.ofEpochMilli(Long.parseLong(p[2])), e = Instant.ofEpochMilli(Long.parseLong(p[3])); int n = Integer.parseInt(p[1]);
                all.add(p[0].equals("S") ? new ExerciseSessionRecord(s, z, e, z, m(), HealthTypes.ofLibrary(n), null) : new ActiveCaloriesBurnedRecord(s, z, e, z, Energy.kilocalories(n), m()));
            }
            HealthReader.await(d -> c.insertRecords(all, d));
            Log.i("SEED", "seeded " + all.size());
        } catch (Throwable x) { Log.e("SEED", "failed", x); }
    }
}
