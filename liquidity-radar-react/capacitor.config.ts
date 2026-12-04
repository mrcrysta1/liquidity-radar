// The Android app: the built web app (dist/) packaged inside the APK and run
// by Capacitor's native shell, not a browser tab. Market data, websockets and
// /api/* calls go to the network as on the website (see src/native.ts).
import type { CapacitorConfig } from '@capacitor/cli'

const config: CapacitorConfig = {
  appId: 'com.liquidityradar.app',
  appName: 'Liquidity Radar',
  webDir: 'dist',
  backgroundColor: '#060E1C',
  android: {
    // Chrome's remote inspector only in debug builds.
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    SplashScreen: {
      launchShowDuration: 600,
      launchAutoHide: true,
      backgroundColor: '#060E1C',
      showSpinner: false,
    },
    StatusBar: {
      backgroundColor: '#060E1C',
      style: 'DARK',
      overlaysWebView: false,
    },
  },
}

export default config
