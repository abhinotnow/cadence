# Icon asset provenance

The icons use the hand-authored six-bar Cadence wave mark from the design document. Theme variants are generated from that vector geometry with `rsvg-convert`; no third-party imagery is included. The app selects an icon variant from the saved theme, accent, and style pack for the browser tab, Settings preview, and iOS Add to Home Screen link. iOS caches the icon of an already-installed Home Screen app.

- `icon-192.png`: 192 × 192, PWA manifest.
- `icon-512.png`: 512 × 512, PWA manifest.
- `apple-touch-icon.png`: 180 × 180, iOS Home Screen.
- `themes/`: light/dark accent variants and fixed-palette optional style-pack variants, each as SVG and 180 × 180 PNG.
