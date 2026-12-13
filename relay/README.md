# Cadence peer signaling relay

This Cloudflare Worker provides temporary WebSocket signaling for Cadence's direct WebRTC peer sync. It routes offers, answers, and ICE connection details between two clients in a room named by a random 256-bit pairing token. Vault records are never sent to this Worker.

## Deploy

1. Create a Cloudflare account and install Node.js/npm on the computer you use to deploy.
2. From `relay/`, run `npx wrangler@latest login` and then `npx wrangler@latest deploy`.
3. Copy the deployed `https://…workers.dev` URL.
4. Build Cadence with `VITE_SYNC_RELAY_URL=https://…workers.dev npm run build` and publish that build.

The Durable Object has at most two live sockets for a random room and keeps early signaling messages briefly while the second device opens. It does not retain vault records. Remove the Worker binding/deployment to disable relay pairing; existing local vaults remain usable.

## Current limits

- The app requires both paired devices to be open and online.
- Data uses WebRTC with a public STUN server and no TURN relay. Some restrictive networks will prevent a direct connection; this implementation reports a connection error and leaves local data untouched.
- Pairing currently uses a copy/paste code. The agreed QR display/scanning fallback needs a QR library, which could not be installed in this environment because npm registry access is unavailable.
- Cloudflare Free plan quotas and terms can change. At the published limit, new relay requests may be refused; local tracking remains independent.

See Cloudflare's Durable Object WebSocket and pricing documentation before deployment.
