mkdir -p /tmp/lib && cd /tmp/lib
B=https://dl.google.com/dl/android/maven2/androidx/health/connect/connect-client
for v in 1.1.0 1.2.0-alpha06; do
  mkdir -p $v; (cd $v; curl -fsSLO $B/$v/connect-client-$v.aar; curl -fsSLO $B/$v/connect-client-$v.pom; unzip -qo *.aar; mkdir -p c; cd c; unzip -qo ../classes.jar)
  echo "=== $v"; cat $v/META-INF/com/android/build/gradle/aar-metadata.properties; cat $v/AndroidManifest.xml; grep -E "artifactId|<version|scope" $v/*.pom | paste -sd' '
  P=androidx.health.connect.client
  javap -cp $v/c -public $P.HealthConnectClient $P.PermissionController $P.records.ExerciseSessionRecord $P.records.ActiveCaloriesBurnedRecord $P.request.ReadRecordsRequest $P.request.AggregateRequest $P.records.metadata.Metadata $P.records.metadata.Device $P.records.metadata.DataOrigin $P.permission.HealthPermission $P.time.TimeRangeFilter $P.units.Energy | grep -vE "EXERCISE_TYPE_|get[A-Z].*\(\);"
  echo "--- client companion $v"; javap -cp $v/c -p -c "$P.HealthConnectClient\$Companion" | grep -E "^  [a-z]|String |invoke|const|if_" | cut -c1-190
  (cd $v/c; grep -rlE "ignature" . | head)
done
