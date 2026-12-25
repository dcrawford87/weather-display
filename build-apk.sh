#!/bin/bash
# Builds build/weather.apk with only the Android 8.1 platform file, which it downloads the first time.
# Needs: apt-get install -y aapt apksigner zipalign dalvik-exchange, and a JDK.
# Signs with signing/weather.keystore. Keep that file: Android only accepts updates signed with the same key.
set -euo pipefail
cd "$(dirname "$0")"
python3 build.py
JAR="${ANDROID_JAR:-sdk/android-27/android.jar}"
if [ ! -f "$JAR" ]; then
  mkdir -p sdk; curl -sf -o sdk/p.zip https://dl.google.com/android/repository/platform-27_r03.zip
  unzip -q sdk/p.zip -d sdk/x; mv sdk/x/* sdk/android-27; rm -r sdk/p.zip sdk/x
fi
O=build/apk; rm -rf $O; mkdir -p $O/{classes,assets}
cp build/app.html $O/assets/
aapt2 compile --dir android/res -o $O/res.zip
aapt2 link -o $O/base.apk -I $JAR --manifest android/AndroidManifest.xml -A $O/assets $O/res.zip
aapt2 link -o $O/r.apk -I $JAR --manifest android/AndroidManifest.xml --java $O/gen $O/res.zip
javac -nowarn -source 8 -target 8 -bootclasspath $JAR -d $O/classes $(find android/java $O/gen -name "*.java")
dalvik-exchange --dex --min-sdk-version=27 --output=$O/classes.dex $O/classes
(cd $O && zip -q base.apk classes.dex)
zipalign -f 4 $O/base.apk $O/aligned.apk
if [ ! -f signing/weather.keystore ]; then
  mkdir -p signing
  keytool -genkeypair -keystore signing/weather.keystore -storepass android -alias weather -keyalg RSA -keysize 2048 -validity 10950 -dname "CN=Weather"
fi
apksigner sign --ks signing/weather.keystore --ks-pass pass:android --min-sdk-version 27 --out build/weather.apk $O/aligned.apk
apksigner verify --verbose --min-sdk-version 27 build/weather.apk
ls -l build/weather.apk
