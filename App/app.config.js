// Extends app.json. The Android Google Maps key comes from the EAS environment
// (GOOGLE_MAPS_ANDROID_API_KEY), never from the repo. Without it Android shows a
// blank map; iOS uses Apple Maps and needs no key.
// The key ends up inside the APK (Google's design), so in Google Cloud it must be
// restricted to "Android apps" app.otoch + the EAS keystore SHA-1, and to
// "Maps SDK for Android" only.
module.exports = ({ config }) => {
  const androidGoogleMapsApiKey = process.env.GOOGLE_MAPS_ANDROID_API_KEY || undefined;
  if (!androidGoogleMapsApiKey && process.env.EAS_BUILD_PLATFORM === 'android') {
    console.warn('GOOGLE_MAPS_ANDROID_API_KEY is not set: the Android map will be blank.');
  }
  return {
    ...config,
    plugins: [...(config.plugins ?? []), ['react-native-maps', { androidGoogleMapsApiKey }]],
  };
};
