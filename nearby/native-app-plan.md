# Nearby — native app build plan

Goal: an app that scans automatically in the background and names everything around you: phones, watches, laptops, earbuds, cars, trackers. The web app (Web Bluetooth) is the stop-gap. A native app removes its limits: no tapping a picker, no foreground-only scan, and richer radio data.

## 1. What native can and can't do

| Capability | iOS (CoreBluetooth, NetworkExtension) | Android (BLE, Wi-Fi, NSD) |
|---|---|---|
| Continuous BLE scan (foreground) | Yes: `CBCentralManager.scanForPeripherals(withServices: nil, options: [AllowDuplicatesKey: true])` | Yes: `BluetoothLeScanner.startScan` with `SCAN_MODE_LOW_LATENCY` |
| BLE scan in background | Limited: only for named service UUIDs, no duplicates, throttled; local name and manufacturer data are often stripped | Yes, via a foreground service (notification required); Android 12+ needs `BLUETOOTH_SCAN` |
| Manufacturer data (company ID + payload) | Yes (`CBAdvertisementDataManufacturerDataKey`), including Apple Continuity frames | Yes (`ScanRecord.getManufacturerSpecificData`) |
| Device hardware address (MAC) | **No.** iOS exposes only a per-app random UUID, so there is no stable identity | Yes, but most phones, watches and laptops rotate a **random private address** every ~15 min |
| Wi-Fi: list nearby access points | **No public API.** `NEHotspotNetwork.fetchCurrent` gives only the connected network, with Location permission and entitlement | Yes: `WifiManager.startScan`, throttled to 4 per 2 min in foreground and 1 per 30 min in background; needs `NEARBY_WIFI_DEVICES` or `ACCESS_FINE_LOCATION` |
| Wi-Fi: devices on the same LAN | Yes: Bonjour/mDNS browse (`NWBrowser`), SSDP, ARP-free ping sweep. Needs Local Network permission and the multicast entitlement for some APIs | Yes: `NsdManager` (mDNS), SSDP, ICMP/ARP sweep from `/proc/net/arp` (restricted on Android 10+) |
| Classic Bluetooth (BR/EDR) inquiry | **No** (BLE only) | Yes: `BluetoothAdapter.startDiscovery` shows classic devices such as car kits and old headsets |
| Name of other people's devices | Only if they advertise it; many phones don't | Same |

**Hard truths to design around**
- iOS never shows Wi-Fi scan results from other devices and never gives a real MAC. Treat each sighting as an ephemeral ID and cluster by **advertisement fingerprint** (company ID + payload shape + name + service UUIDs).
- Randomized addresses mean "first seen / last seen" per device is approximate. Rotating addresses will split one device into several records unless clustered.
- Wi-Fi device discovery means **same network only** (mDNS/SSDP). Passively listing every phone in range needs monitor-mode hardware, which is not available on phones.
- Apple Continuity payloads are undocumented and change between iOS versions. Treat them as hints, never ground truth.
- Cars usually show up only while their head unit is discoverable or paired. Name patterns and the hands-free service (UUID `0x111E`) are the best clues.

## 2. Architecture

```
Scanner layer (platform)            Core (shared logic)               UI
-------------------------           ---------------------------       --------------------
iOS: CoreBluetooth + Bonjour  ->    Ingest -> Normalize ->            Live radar list
Android: BLE + classic + NSD  ->    Fingerprint/cluster ->            Device detail + why
         + Wi-Fi scan               Classifier -> Store (SQLite)      Filters, search, history
                                    Alerts (new device, AirTag follow)  Widgets / Live Activity
```

- **Shared core** in Kotlin Multiplatform, or port the existing `classifier.js` rules (already unit-tested) to Swift and Kotlin from one JSON rules file.
- **Storage:** SQLite (GRDB on iOS, Room on Android): `device`, `sighting(device_id, ts, rssi)`, `cluster`.
- **Classifier inputs:** name, company ID, Apple Continuity TLVs, Microsoft CDP, GAP appearance, service UUIDs, mDNS service types (`_airplay._tcp` → Apple TV/Mac, `_googlecast._tcp` → Chromecast/TV, `_homekit._tcp`, `_ipp._tcp` → printer), SSDP device type, DHCP hostname patterns (`DESKTOP-*`, `*-iPhone`).
- **Distance:** RSSI with a log-distance model smoothed by Kalman filter; show bands (very close / nearby / far), not metres.

## 3. Milestones

1. **Week 1: spike.** iOS scanner (foreground, log raw ads) and Android scanner. Verify you can see AirPods, an Apple Watch, a MacBook and a car in the real world. Capture a corpus of ~200 labelled advertisements.
2. **Week 2: core.** Port the classifier, add clustering by fingerprint, SQLite store, unit tests from the corpus. Target: ≥85% correct type on named devices, ≥60% on unnamed.
3. **Week 3: UI.** Radar/list, filters, detail "why", Dubai-time formatting (`TimeZone(identifier: "Asia/Dubai")`), dark theme, notifications.
4. **Week 4: network layer.** Local-network discovery (mDNS/SSDP) on both platforms, Android Wi-Fi AP scan, classic BT discovery on Android.
5. **Week 5: background + polish.** Android foreground service, iOS background-safe mode, battery tuning, "unknown tracker following you" alerts, privacy screen, TestFlight and Play internal testing.

## 4. Permissions and review

- iOS `Info.plist`: `NSBluetoothAlwaysUsageDescription`, `NSLocalNetworkUsageDescription`, `NSBonjourServices`, optional background mode `bluetooth-central`.
- Android manifest: `BLUETOOTH_SCAN` (`neverForLocation` if you don't derive location), `BLUETOOTH_CONNECT`, `ACCESS_FINE_LOCATION` (API ≤ 30 or for Wi-Fi), `NEARBY_WIFI_DEVICES`, `FOREGROUND_SERVICE_CONNECTED_DEVICE`.
- App Store review: explain that the app only reads public advertisements, stores data on-device and does no tracking of individuals. Never upload device lists without opt-in.

## 5. Privacy and ethics

- Keep all data on-device by default. No cloud, analytics or cross-user matching.
- Don't try to de-anonymise other people's private (randomized) addresses, and don't connect to devices you don't own.
- Offer one-tap "wipe history" and an export you control.

## 6. Tech choices

- Fastest route: **Flutter** or **React Native** with a native BLE module (`flutter_blue_plus` / `react-native-ble-plx`), plus small native plugins for mDNS and Wi-Fi scan.
- Best quality: **SwiftUI + Kotlin/Compose**, sharing the rules JSON and test corpus. Recommended given background BLE and Wi-Fi are platform-specific.
