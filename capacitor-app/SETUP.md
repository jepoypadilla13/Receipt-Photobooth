# Capacitor USB Spike — Setup

## Prerequisites
- Node 18+
- Android Studio installed
- Android SDK 34
- Java 17

## Steps

```bash
cd capacitor-app

# 1. Install Capacitor
npm install

# 2. Add the Android platform (generates the android/ folder)
npx cap add android

# 3. Copy the USB plugin + device filter into the Android project
cp -r android-plugin/src/main/java/com/sulyap/photobooth/plugins \
      android/app/src/main/java/com/sulyap/photobooth/
mkdir -p android/app/src/main/res/xml
cp android-plugin/src/main/res/xml/device_filter.xml \
   android/app/src/main/res/xml/device_filter.xml

# 4. Register the plugin in MainActivity.kt
#    Open android/app/src/main/java/com/sulyap/photobooth/MainActivity.kt
#    Add inside the class:
#
#    override fun onCreate(savedInstanceState: Bundle?) {
#        registerPlugin(UsbPrinterPlugin::class.java)
#        super.onCreate(savedInstanceState)
#    }
#
#    Import: import com.sulyap.photobooth.plugins.UsbPrinterPlugin

# 5. Edit AndroidManifest.xml (android/app/src/main/AndroidManifest.xml)
#
#    Inside <manifest>, above <application>:
#      <uses-feature android:name="android.hardware.usb.host" />
#
#    Inside the MainActivity <activity> tag (grants persistent USB permission
#    across replugs + enables cold-launch when printer is attached):
#
#      <intent-filter>
#        <action android:name="android.hardware.usb.action.USB_DEVICE_ATTACHED" />
#      </intent-filter>
#      <meta-data
#        android:name="android.hardware.usb.action.USB_DEVICE_ATTACHED"
#        android:resource="@xml/device_filter" />

# 6. Sync and open Android Studio
npx cap sync android
npx cap open android

# 7. Run on the tablet (USB debugging enabled)
#    Android Studio → Run → select your tablet
```

## Test
1. Plug the RP30A printer into the tablet via OTG cable
2. Open the app → tap "List USB Devices"
3. Tap "Connect Printer" → approve the USB permission dialog
4. Tap "Test Print" → should print "SULYAP / USB Spike Test"
