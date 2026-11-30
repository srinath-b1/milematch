#!/usr/bin/env node
/*
 * Sets up the MileMatch Android project.
 *   node setup-android.js https://your-milematch-domain.com
 * Needs: Node 20+, Android Studio (with an Android SDK), and Java 21 (bundled with Android Studio).
 */
const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');

const url = (process.argv[2] || '').replace(/\/+$/, '');
if (!/^https:\/\/[^/]+/.test(url) && !/^http:\/\/(10\.0\.2\.2|192\.168\.\d+\.\d+|localhost)(:\d+)?$/.test(url)) {
  console.error('\nUsage: node setup-android.js https://your-milematch-domain.com\n' +
    '  (must be https. For emulator testing against your laptop you may use http://10.0.2.2:3000)\n');
  process.exit(1);
}
const run = cmd => { console.log('\n$ ' + cmd); execSync(cmd, { stdio: 'inherit', cwd: __dirname }); };

// 1. Capacitor config: the app loads your live site and adds native background GPS.
const config = {
  appId: 'com.milematch.app',
  appName: 'MileMatch',
  webDir: 'www',
  server: { url, cleartext: url.startsWith('http://'), androidScheme: 'https' },
  android: { useLegacyBridge: true }, // keeps background location updates flowing (plugin requirement)
};
fs.writeFileSync(path.join(__dirname, 'capacitor.config.json'), JSON.stringify(config, null, 2));
console.log('✔ capacitor.config.json → ' + url);

// 2. Install dependencies and create the native Android project.
run('npm install');
if (!fs.existsSync(path.join(__dirname, 'android'))) run('npx cap add android');

// 3. Permissions for foreground-service location tracking.
const manifestPath = path.join(__dirname, 'android/app/src/main/AndroidManifest.xml');
let manifest = fs.readFileSync(manifestPath, 'utf8');
const perms = [
  'android.permission.ACCESS_COARSE_LOCATION',
  'android.permission.ACCESS_FINE_LOCATION',
  'android.permission.FOREGROUND_SERVICE',
  'android.permission.FOREGROUND_SERVICE_LOCATION',
  'android.permission.POST_NOTIFICATIONS',
  'android.permission.WAKE_LOCK',
];
const missing = perms.filter(p => !manifest.includes(`"${p}"`));
if (missing.length) {
  const block = missing.map(p => `    <uses-permission android:name="${p}" />`).join('\n');
  manifest = manifest.replace(/(\s*)<application/, `\n${block}\n$1<application`);
  fs.writeFileSync(manifestPath, manifest);
}
console.log('✔ Android permissions: ' + perms.map(p => p.split('.').pop()).join(', '));

// 4. Notification text shown while tracking.
const stringsPath = path.join(__dirname, 'android/app/src/main/res/values/strings.xml');
let strings = fs.readFileSync(stringsPath, 'utf8');
if (!strings.includes('capacitor_background_geolocation_notification_channel_name')) {
  strings = strings.replace('</resources>',
    '    <string name="capacitor_background_geolocation_notification_channel_name">Trip tracking</string>\n' +
    '    <string name="capacitor_background_geolocation_notification_color">#FF5A1F</string>\n</resources>');
  fs.writeFileSync(stringsPath, strings);
}

// 5. Copy config + plugins into the native project.
run('npx cap sync android');

console.log(`
✔ Android project ready.

Next:
  1. npx cap open android            (opens Android Studio)
  2. Connect a phone with USB debugging on, press ▶ Run   — or —
     Build ▸ Generate Signed App Bundle / APK  to make a release build.
`);
