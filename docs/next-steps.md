# Next build steps

## 1. Authentication
- Add a real WebAuthn/passkey server flow
- Add session cookies or short-lived JWT access tokens with refresh rotation
- Add device trust registration and revocation

## 2. Host capabilities
- Windows: Windows Graphics Capture + SendInput
- macOS: ScreenCaptureKit + CGEvent posting
- Add explicit permission prompts and visible session indicator

## 3. Transport
- Add WebRTC with ICE and TURN
- Separate channels for screen, control, clipboard, and file transfer
- Add adaptive bitrate and reconnect logic

## 4. Persistence
- Replace stub data with PostgreSQL and sqlx or diesel
- Add audit logs, device registry, access approvals, and policy tables

## 5. Hardening
- Move local secrets into Keychain / DPAPI / secure enclave-backed APIs where available
- Sign binaries and updates
- Add abuse prevention, rate limiting, and anomaly alerts
