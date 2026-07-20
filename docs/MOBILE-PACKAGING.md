# Mobile App Packaging (Capacitor)

## Overview

The Coterie PWA can be packaged into native Android and iOS apps using Capacitor. This enables:
- Push notifications (native)
- Biometric login (Face ID / Touch ID / Fingerprint)
- BLE proximity verification (native adapter)
- Background sync
- Camera for identity verification

## Setup

```bash
# Install Capacitor
npm install @capacitor/core @capacitor/cli
npm install @capacitor/android @capacitor/ios

# Initialize
npx cap init Coterie app.coterie.mobile --web-dir=.next/standalone/public

# Build the web app
npm run build

# Add platforms
npx cap add android
npx cap add ios

# Sync web build to native projects
npx cap sync
```

## Native Plugins

Install the plugins needed for production:

```bash
# Push notifications
npm install @capacitor/push-notifications

# Biometric authentication
npm install @capacitor-community/biometric-auth

# Geolocation (for meeting verification)
npm install @capacitor/geolocation

# Camera (for identity verification)
npm install @capacitor/camera

# Local notifications
npm install @capacitor/local-notifications

# Haptics
npm install @capacitor/haptics

# Network status
npm install @capacitor/network

# App update
npm install @capacitor/app-update
```

## BLE Proximity Adapter

The meeting verification system has a `ProximityAdapter` interface with a `NativeProximityAdapterStub` placeholder. For the mobile app, implement a real adapter:

```typescript
// src/lib/domain-engine/native-ble-adapter.ts
import { ProximityAdapter } from './meeting-service'

export class CapacitorBLEAdapter implements ProximityAdapter {
  async startScan(): Promise<void> {
    // Use @capacitor-community/bluetooth-le
    await BleClient.initialize()
    await BleClient.requestLEScan({ services: [MEETING_SERVICE_UUID] }, (result) => {
      this.onDeviceFoundCallback?.({ id: result.device.deviceId, rssi: result.rssi })
    })
  }

  async getGpsPosition(): Promise<{ lat: number; lng: number; accuracy: number; timestamp: number }> {
    const pos = await Geolocation.getCurrentPosition({ enableHighAccuracy: true })
    return {
      lat: pos.coords.latitude,
      lng: pos.coords.longitude,
      accuracy: pos.coords.accuracy,
      timestamp: pos.timestamp,
    }
  }

  async exchangeChallenge(peerDeviceId: string, challenge: string): Promise<{ response: string; signature: string }> {
    // Connect to peer device via BLE
    await BleClient.connect(peerDeviceId)
    // Write challenge to characteristic
    await BleClient.write(peerDeviceId, MEETING_SERVICE_UUID, CHALLENGE_CHAR_UUID, strToBytes(challenge))
    // Read response
    const response = await BleClient.read(peerDeviceId, MEETING_SERVICE_UUID, RESPONSE_CHAR_UUID)
    return { response: bytesToStr(response), signature: bytesToStr(response) }
  }
}
```

## Build & Deploy

### Android
```bash
npx cap sync android
cd android
./gradlew assembleRelease  # generates APK/AAB
# Upload to Google Play Store
```

### iOS
```bash
npx cap sync ios
cd ios
pod install
# Open in Xcode
open Coterie.xcworkspace
# Archive + upload to App Store Connect
```

## Push Notifications

### Android (FCM)
1. Create a Firebase project
2. Add `google-services.json` to `android/app/`
3. Set `VAPID_PUBLIC_KEY` + `VAPID_PRIVATE_KEY` env vars
4. The app registers push subscriptions via `/api/push/subscribe`

### iOS (APNs)
1. Create an Apple Developer account
2. Generate an APNs key
3. Configure in Xcode → Signing & Capabilities → Push Notifications
4. The app registers push subscriptions via `/api/push/subscribe`

## Configuration

The `capacitor.config.json` at the repo root configures:
- App ID: `app.coterie.mobile`
- Web directory: `.next/standalone/public`
- Server URL: `https://app.coterie.app` (or override for staging)
- Plugin permissions (camera, geolocation, biometric, push)

## CI/CD

Add to GitHub Actions:
```yaml
- name: Build mobile apps
  run: |
    npm run build
    npx cap sync android
    npx cap sync ios
    cd android && ./gradlew assembleRelease
```
