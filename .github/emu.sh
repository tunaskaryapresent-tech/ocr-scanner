set -x
P=com.klikdo.scanner
adb root; sleep 5; adb wait-for-device
adb install old/KlikDo.apk
echo "--- new over old debug (expected: rejected)"; adb install -r n1.apk
adb uninstall $P
echo "--- new"; adb install n1.apk
adb logcat -c; adb shell monkey -p $P -c android.intent.category.LAUNCHER 1; sleep 20
adb shell "echo ok > /data/data/$P/files/marker"
echo "--- update over new (expected: Success)"; adb install -r n2.apk
echo "marker: $(adb shell cat /data/data/$P/files/marker)"
adb shell pm grant $P android.permission.CAMERA; adb shell pm grant $P android.permission.POST_NOTIFICATIONS
adb shell monkey -p $P -c android.intent.category.LAUNCHER 1; sleep 25
echo "pid: $(adb shell pidof $P)"; adb exec-out screencap -p > shot.png
adb logcat -d | grep -E 'FATAL|AndroidRuntime: |Capacitor/Console.*(E|rror)' | head -30
true
