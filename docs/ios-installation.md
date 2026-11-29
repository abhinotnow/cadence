# Private iPhone installation

Cadence's iOS wrapper is a private, owner-built app. It is not published to the App Store. You need a Mac with Xcode and an Apple account that can sign the app. Signing is tied to the signing team and provisioning profile; it is not a permanent installation.

## Install directly from Xcode

1. Follow [the native iOS build steps](./development.md#native-ios).
2. Connect and trust the iPhone, select it as Xcode's run destination, set a signing team for the `App` target, and Run.
3. If the app stops opening after its provisioning profile expires, reconnect the phone and rebuild/reinstall from Xcode.

## AltStore Classic option

AltStore Classic can sideload an owner-signed build. Install AltStore using its official [AltServer instructions](https://faq.altstore.io/altstore-classic/altserver), then use AltServer to sideload the exported `.ipa`. Keep AltServer running on the Mac; AltStore can refresh over the same Wi-Fi network or a USB connection. Refresh is periodic and must succeed before the app expires. AltStore documents a 7-day expiry for sideloaded apps and says automatic refresh depends on AltServer being available. This requires occasional maintenance and should not be treated as a permanent install.

Signing rules and AltStore behavior can change. Check the current [Apple Developer account overview](https://developer.apple.com/help/account/basics/about-your-developer-account/) and [AltStore Classic FAQ](https://faq.altstore.io/altstore-classic/your-altstore) before distributing a build to another person. Never share signing credentials or provisioning profiles through the repository.

## Data and backups

The iOS app stores its working vault locally. App uninstall or device loss can remove local data. Create an encrypted backup in **Manage → Vault backup and transfer** and save it to Files or another location you control. Restore it after installing Cadence again.

For development, Chrome's Device Toolbar is a laptop preview only; it does not exercise native signing, haptics, notification permission, or iOS background behavior.
