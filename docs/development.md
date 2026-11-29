# Development

## Web

1. Install Node.js and dependencies with `npm install`.
2. Start the PWA using `npm run dev`.
3. Open the local URL Vite prints. Use Chrome DevTools Device Toolbar with an iPhone preset or a 390 px viewport to inspect phone layout on a laptop. This is a debugging view only.
4. Run `npm run build` to type-check and build the static web app.

The development server binds to the local network (`0.0.0.0`), so Safari on the same Wi-Fi can also open the laptop's LAN address and Vite port. Real device checks are still needed for installed PWA behavior, safe areas, offline use, haptics and notification permissions.

## Native iOS

Requirements: macOS, Xcode 26 or newer, and an Apple account available to Xcode for device signing. Capacitor 8 targets iOS 15 or newer and uses Swift Package Manager. See the [current Capacitor iOS guide](https://capacitorjs.com/docs/ios) for platform changes.

```sh
npm install
npm run ios:sync
npm run ios:open
```

In Xcode, select the `App` target, choose a signing team, connect an iPhone or select an available simulator, then Run. `npm run ios:run` is a CLI alternative when a destination is already configured. After changing web source, rerun `npm run ios:sync` before launching the native app. Keep `ios/App/App/public` generated; edit the shared React app in `src/`.

To compile the iOS device target without signing or a connected phone, run:

```sh
xcodebuild -project ios/App/App.xcodeproj -scheme App -destination 'generic/platform=iOS' -configuration Debug CODE_SIGNING_ALLOWED=NO build
```

## Manual verification guide

- Create a blank vault, skip habits, then add areas, habits, plain tasks and linked tasks.
- Reload and check offline edits; confirm plain tasks remain out of Metrics.
- Export a `.cadence` file, restore to the same vault, test wrong-vault rejection, conflict review and explicit replacement.
- Check Motion Off and Calm, day boundary behavior, and iPhone-sized and desktop layouts.
- At 390 px and narrower, verify safe areas, horizontal Cards scrolling, Deck controls, and that editing/complete actions remain reachable by touch.
- On a real iPhone, allow and deny notification access, schedule/edit/disable/cancel a reminder, restore an enabled reminder with permission already granted, and verify haptics. Confirm app launch does not prompt. Browser behavior is not evidence for native APIs.

No automated test script is currently defined. This guide describes manual acceptance checks; run them when preparing a release.
