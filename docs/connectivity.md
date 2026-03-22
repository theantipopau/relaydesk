# RelayDesk Cross-network Connectivity

RelayDesk can work across different networks without Cloudflare, but reliable production behavior requires TURN relay in addition to STUN.

## Why TURN is required

STUN alone only enables direct peer-to-peer when NAT/firewall rules permit hole punching.
Corporate networks and strict NAT often block this path.
TURN relays encrypted WebRTC traffic through a reachable server so sessions still connect.

## Minimal production topology

1. Public broker endpoint (HTTPS/WSS) reachable by both clients.
2. TURN server reachable on:

- UDP 3478 (preferred)
- TCP/TLS 443 (fallback for restrictive networks)

3. Host and viewer apps configured with same broker and TURN credentials.

## Desktop configuration

In Desktop Settings -> Advanced settings:

1. Enable TURN relay fallback.
2. Enter TURN URLs (comma/newline separated), e.g.

- turn:turn.example.com:3478?transport=udp
- turns:turn.example.com:443?transport=tcp

3. Enter TURN username and TURN credential.

## Web configuration

Set these environment variables for the web app build/deploy:

- VITE_TURN_ENABLED=true
- VITE_TURN_URLS=turn:turn.example.com:3478?transport=udp,turns:turn.example.com:443?transport=tcp
- VITE_TURN_USERNAME=<username>
- VITE_TURN_CREDENTIAL=<credential>

## Runtime diagnostics

RelayDesk emits test markers:

- TURN_CONFIGURED
- TURN_NOT_CONFIGURED
- ICE_STATE

Use these to validate if sessions are attempting relay fallback.

## Cloudflare note

Cloudflare is optional for RelayDesk control-plane hosting (Pages, tunnel, DNS/TLS), but it does not replace TURN.
You can run broker + TURN on any VPS/provider.

## Recommended first deployment

1. Deploy broker on VPS with TLS.
2. Deploy coturn on same or separate VPS.
3. Configure desktop TURN settings.
4. Configure web VITE*TURN*\* variables.
5. Run runtime QA scenarios from docs/testing.md across two different networks.
