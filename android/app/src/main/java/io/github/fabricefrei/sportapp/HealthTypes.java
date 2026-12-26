package io.github.fabricefrei.sportapp;

import android.health.connect.datatypes.ExerciseSessionType;

import androidx.health.connect.client.records.ExerciseSessionRecord;

/**
 * Google's library numbers the kinds of sport differently from Android itself. The server knows Android's numbers only
 * (services/health_connect.py, health_export.py), so they are changed here, on the way in and out. The numbers are
 * constants that the compiler writes in: nothing of Android 14 is needed on an older phone.
 */
final class HealthTypes {

    /** Library, Android. */
    private static final int[][] TYPES = {
            {ExerciseSessionRecord.EXERCISE_TYPE_OTHER_WORKOUT,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_OTHER_WORKOUT},
            {ExerciseSessionRecord.EXERCISE_TYPE_BADMINTON,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_BADMINTON},
            {ExerciseSessionRecord.EXERCISE_TYPE_BASEBALL,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_BASEBALL},
            {ExerciseSessionRecord.EXERCISE_TYPE_BASKETBALL,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_BASKETBALL},
            {ExerciseSessionRecord.EXERCISE_TYPE_BIKING,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_BIKING},
            {ExerciseSessionRecord.EXERCISE_TYPE_BIKING_STATIONARY,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_BIKING_STATIONARY},
            {ExerciseSessionRecord.EXERCISE_TYPE_BOOT_CAMP,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_BOOT_CAMP},
            {ExerciseSessionRecord.EXERCISE_TYPE_BOXING,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_BOXING},
            {ExerciseSessionRecord.EXERCISE_TYPE_CALISTHENICS,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_CALISTHENICS},
            {ExerciseSessionRecord.EXERCISE_TYPE_CRICKET,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_CRICKET},
            {ExerciseSessionRecord.EXERCISE_TYPE_DANCING,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_DANCING},
            {ExerciseSessionRecord.EXERCISE_TYPE_ELLIPTICAL,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_ELLIPTICAL},
            {ExerciseSessionRecord.EXERCISE_TYPE_EXERCISE_CLASS,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_EXERCISE_CLASS},
            {ExerciseSessionRecord.EXERCISE_TYPE_FENCING,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_FENCING},
            {ExerciseSessionRecord.EXERCISE_TYPE_FOOTBALL_AMERICAN,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_FOOTBALL_AMERICAN},
            {ExerciseSessionRecord.EXERCISE_TYPE_FOOTBALL_AUSTRALIAN,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_FOOTBALL_AUSTRALIAN},
            {ExerciseSessionRecord.EXERCISE_TYPE_FRISBEE_DISC,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_FRISBEE_DISC},
            {ExerciseSessionRecord.EXERCISE_TYPE_GOLF,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_GOLF},
            {ExerciseSessionRecord.EXERCISE_TYPE_GUIDED_BREATHING,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_GUIDED_BREATHING},
            {ExerciseSessionRecord.EXERCISE_TYPE_GYMNASTICS,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_GYMNASTICS},
            {ExerciseSessionRecord.EXERCISE_TYPE_HANDBALL,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_HANDBALL},
            {ExerciseSessionRecord.EXERCISE_TYPE_HIGH_INTENSITY_INTERVAL_TRAINING,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_HIGH_INTENSITY_INTERVAL_TRAINING},
            {ExerciseSessionRecord.EXERCISE_TYPE_HIKING,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_HIKING},
            {ExerciseSessionRecord.EXERCISE_TYPE_ICE_HOCKEY,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_ICE_HOCKEY},
            {ExerciseSessionRecord.EXERCISE_TYPE_ICE_SKATING,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_ICE_SKATING},
            {ExerciseSessionRecord.EXERCISE_TYPE_MARTIAL_ARTS,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_MARTIAL_ARTS},
            {ExerciseSessionRecord.EXERCISE_TYPE_PADDLING,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_PADDLING},
            {ExerciseSessionRecord.EXERCISE_TYPE_PARAGLIDING,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_PARAGLIDING},
            {ExerciseSessionRecord.EXERCISE_TYPE_PILATES,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_PILATES},
            {ExerciseSessionRecord.EXERCISE_TYPE_RACQUETBALL,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_RACQUETBALL},
            {ExerciseSessionRecord.EXERCISE_TYPE_ROCK_CLIMBING,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_ROCK_CLIMBING},
            {ExerciseSessionRecord.EXERCISE_TYPE_ROLLER_HOCKEY,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_ROLLER_HOCKEY},
            {ExerciseSessionRecord.EXERCISE_TYPE_ROWING,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_ROWING},
            {ExerciseSessionRecord.EXERCISE_TYPE_ROWING_MACHINE,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_ROWING_MACHINE},
            {ExerciseSessionRecord.EXERCISE_TYPE_RUGBY,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_RUGBY},
            {ExerciseSessionRecord.EXERCISE_TYPE_RUNNING,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_RUNNING},
            {ExerciseSessionRecord.EXERCISE_TYPE_RUNNING_TREADMILL,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_RUNNING_TREADMILL},
            {ExerciseSessionRecord.EXERCISE_TYPE_SAILING,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_SAILING},
            {ExerciseSessionRecord.EXERCISE_TYPE_SCUBA_DIVING,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_SCUBA_DIVING},
            {ExerciseSessionRecord.EXERCISE_TYPE_SKATING,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_SKATING},
            {ExerciseSessionRecord.EXERCISE_TYPE_SKIING,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_SKIING},
            {ExerciseSessionRecord.EXERCISE_TYPE_SNOWBOARDING,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_SNOWBOARDING},
            {ExerciseSessionRecord.EXERCISE_TYPE_SNOWSHOEING,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_SNOWSHOEING},
            {ExerciseSessionRecord.EXERCISE_TYPE_SOCCER,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_SOCCER},
            {ExerciseSessionRecord.EXERCISE_TYPE_SOFTBALL,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_SOFTBALL},
            {ExerciseSessionRecord.EXERCISE_TYPE_SQUASH,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_SQUASH},
            {ExerciseSessionRecord.EXERCISE_TYPE_STAIR_CLIMBING,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_STAIR_CLIMBING},
            {ExerciseSessionRecord.EXERCISE_TYPE_STAIR_CLIMBING_MACHINE,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_STAIR_CLIMBING_MACHINE},
            {ExerciseSessionRecord.EXERCISE_TYPE_STRENGTH_TRAINING,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_STRENGTH_TRAINING},
            {ExerciseSessionRecord.EXERCISE_TYPE_STRETCHING,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_STRETCHING},
            {ExerciseSessionRecord.EXERCISE_TYPE_SURFING,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_SURFING},
            {ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_OPEN_WATER,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_SWIMMING_OPEN_WATER},
            {ExerciseSessionRecord.EXERCISE_TYPE_SWIMMING_POOL,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_SWIMMING_POOL},
            {ExerciseSessionRecord.EXERCISE_TYPE_TABLE_TENNIS,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_TABLE_TENNIS},
            {ExerciseSessionRecord.EXERCISE_TYPE_TENNIS,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_TENNIS},
            {ExerciseSessionRecord.EXERCISE_TYPE_VOLLEYBALL,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_VOLLEYBALL},
            {ExerciseSessionRecord.EXERCISE_TYPE_WALKING,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_WALKING},
            {ExerciseSessionRecord.EXERCISE_TYPE_WATER_POLO,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_WATER_POLO},
            {ExerciseSessionRecord.EXERCISE_TYPE_WEIGHTLIFTING,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_WEIGHTLIFTING},
            {ExerciseSessionRecord.EXERCISE_TYPE_WHEELCHAIR,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_WHEELCHAIR},
            {ExerciseSessionRecord.EXERCISE_TYPE_YOGA,
                    ExerciseSessionType.EXERCISE_SESSION_TYPE_YOGA},
    };

    private HealthTypes() {
    }

    static int ofAndroid(int library) {
        for (int[] type : TYPES) if (type[0] == library) return type[1];
        return ExerciseSessionType.EXERCISE_SESSION_TYPE_OTHER_WORKOUT;
    }

    static int ofLibrary(int android) {
        for (int[] type : TYPES) if (type[1] == android) return type[0];
        return ExerciseSessionRecord.EXERCISE_TYPE_OTHER_WORKOUT;
    }
}
