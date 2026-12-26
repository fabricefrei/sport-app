package io.github.fabricefrei.sportapp;
import android.app.Activity; import android.os.Bundle; import android.util.Log;
import androidx.health.connect.client.records.*;
import java.time.*;
/** Test only: what another app sees of the shared workouts. */
public class LookActivity extends Activity {
    @Override protected void onCreate(Bundle b) { super.onCreate(b); new Thread(this::look).start(); }
    void look() {
        try {
            HealthReader r = new HealthReader(this); Instant now = Instant.now(), from = now.minus(Duration.ofDays(29));
            for (ExerciseSessionRecord s : r.read(ExerciseSessionRecord.class, from, now, null)) Log.i("SEED", "session " + s.getMetadata().getDataOrigin().getPackageName() + " type " + HealthTypes.ofAndroid(s.getExerciseType()) + " " + s.getTitle() + " method " + s.getMetadata().getRecordingMethod() + " " + s.getStartTime());
            for (ActiveCaloriesBurnedRecord s : r.read(ActiveCaloriesBurnedRecord.class, from, now, null)) Log.i("SEED", "kcal " + s.getMetadata().getDataOrigin().getPackageName() + " " + s.getEnergy().getKilocalories() + " " + s.getMetadata().getClientRecordId());
        } catch (Throwable x) { Log.e("SEED", "failed", x); }
    }
}
