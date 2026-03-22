from pathlib import Path
root = Path('/mnt/data/relaydesk-scaffold')
files = {
'package.json': r'''{
  "name": "relaydesk",
  "private": true,
  "version": "0.1.0",
  "packageManager": "pnpm@10.6.2",
  "scripts": {
    "dev": "pnpm --parallel --filter @relaydesk/shared --filter @relaydesk/ui --filter @relaydesk/web --filter @relaydesk/desktop dev",
    "dev:web": "pnpm --filter @relaydesk/web dev",
    "dev:desktop": "pnpm --filter @relaydesk/desktop tauri dev",
    "build": "pnpm -r build",
    "lint": "pnpm -r lint",
    "typecheck": "pnpm -r typecheck",
    "format": "prettier --write ."
  },
  "devDependencies": {
    "prettier": "^3.5.3",
    "typescript": "^5.8.2"
  }
}
''',
'pnpm-workspace.yaml': r'''packages:
  - apps/*
  - packages/*
  - services/*
''',
'.gitignore': r'''node_modules
pnpm-lock.yaml
.env
.env.*
dist
build
coverage
.DS_Store
.vscode/*.code-workspace
apps/desktop/src-tauri/target
services/broker/target
''',
'README.md': r'''# RelayDesk

RelayDesk is a secure remote access platform scaffold with:
- one **desktop app** that can act as **viewer/client**, **host/server**, or both
- a **web UI client** for browser access
- a **broker service** for auth, device registry, and signaling
- shared TypeScript packages for UI and protocol contracts

## Monorepo layout

```text
apps/
  desktop/     Tauri desktop app (client + host toggle)
  web/         Browser client UI
packages/
  shared/      Shared types and protocol contracts
  ui/          Shared React components
services/
  broker/      Rust Axum broker service
infra/
  docker/      Local broker + postgres compose
```

## Tech choices
- **Desktop**: Tauri 2 + React + TypeScript
- **Native core**: Rust commands inside Tauri
- **Web UI**: Vite + React + TypeScript
- **Broker**: Rust + Axum
- **Data**: PostgreSQL
- **Realtime**: WebSocket signaling now, WebRTC media/data next
- **Auth recommendation**: passkeys/WebAuthn first, recovery code second, optional TOTP fallback

## Why one desktop app?
A single app keeps onboarding simple:
- install once
- sign in once
- toggle **Make this device available for remote access**
- switch between **Viewer** and **Host** modes in settings

## Best sign-in scenario
Recommended:
1. **Primary**: passkeys/WebAuthn
2. **Fallback**: email magic link for initial device bootstrap
3. **Recovery**: one-time recovery codes
4. **Optional for teams**: Google/Microsoft SSO
5. **Per-device trust**: local device keypair stored in OS secure store

That gives strong phishing resistance and works well across desktop, web, and mobile browsers.

## Quick start

### Requirements
- Node 20+
- pnpm 10+
- Rust stable
- Tauri prerequisites for your OS
- Docker Desktop (optional for local Postgres)

### Install
```bash
pnpm install
```

### Start local infra
```bash
docker compose -f infra/docker/docker-compose.yml up -d
```

### Run the web UI
```bash
pnpm dev:web
```

### Run the desktop app
```bash
pnpm dev:desktop
```

### Run the broker API
```bash
cd services/broker
cargo run
```

## What is scaffolded already?
- desktop shell with host/client toggle
- shared settings store and type-safe protocol contracts
- web client pages for login, devices, and session view
- broker endpoints for health, auth challenge start, device list, and signaling placeholder
- Docker compose for Postgres

## What is intentionally still a stub?
This scaffold does **not** yet implement:
- full screen capture pipeline
- input injection
- TURN deployment
- WebRTC session transport
- production auth and passkey verification
- secure OS secret store integration
- code signing or auto update

Those pieces should be added next, with a formal threat model before production use.
''',
'.env.example': r'''VITE_BROKER_URL=http://localhost:8787
VITE_WS_URL=ws://localhost:8787/ws
BROKER_PORT=8787
DATABASE_URL=postgres://postgres:postgres@localhost:5432/relaydesk
''',
'packages/shared/package.json': r'''{
  "name": "@relaydesk/shared",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "main": "src/index.ts",
  "types": "src/index.ts",
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "lint": "tsc -p tsconfig.json --noEmit"
  }
}
''',
'packages/shared/tsconfig.json': r'''{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "strict": true,
    "declaration": true,
    "outDir": "dist",
    "skipLibCheck": true
  },
  "include": ["src/**/*"]
}
''',
'packages/shared/src/index.ts': r'''export type DeviceMode = 'viewer' | 'host' | 'hybrid';
export type Platform = 'windows' | 'macos' | 'linux' | 'web' | 'unknown';

export interface DeviceRecord {
  id: string;
  name: string;
  platform: Platform;
  mode: DeviceMode;
  online: boolean;
  lastSeenAt: string;
  labels?: string[];
}

export interface SessionRequest {
  targetDeviceId: string;
  requestedByDeviceId?: string;
  viewOnly: boolean;
  clipboard: boolean;
  fileTransfer: boolean;
}

export interface SignInStartRequest {
  email?: string;
}

export interface SignInStartResponse {
  challengeId: string;
  methods: Array<'passkey' | 'magic_link' | 'sso_google' | 'sso_microsoft'>;
}

export interface AppSettings {
  mode: DeviceMode;
  makeAvailableForRemoteAccess: boolean;
  requireApprovalForSessions: boolean;
  allowClipboardSync: boolean;
  allowFileTransfer: boolean;
  brokerUrl: string;
}

export const defaultSettings: AppSettings = {
  mode: 'viewer',
  makeAvailableForRemoteAccess: false,
  requireApprovalForSessions: true,
  allowClipboardSync: true,
  allowFileTransfer: false,
  brokerUrl: 'http://localhost:8787'
};
''',
'packages/ui/package.json': r'''{
  "name": "@relaydesk/ui",
  "version": "0.1.0",
  "private": true,
  "type": "module",
  "main": "src/index.ts",
  "types": "src/index.ts",
  "scripts": {
    "build": "tsc -p tsconfig.json",
    "typecheck": "tsc -p tsconfig.json --noEmit",
    "lint": "tsc -p tsconfig.json --noEmit"
  },
  "dependencies": {
    "react": "^19.0.0",
    "react-dom": "^19.0.0"
  },
  "devDependencies": {
    "@types/react": "^19.0.10",
    "@types/react-dom": "^19.0.4",
    "typescript": "^5.8.2"
  }
}
''',
'packages/ui/tsconfig.json': r'''{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "jsx": "react-jsx",
    "moduleResolution": "Bundler",
    "strict": true,
    "declaration": true,
    "outDir": "dist",
    "skipLibCheck": true
  },
  "include": ["src/**/*"]
}
''',
'packages/ui/src/index.ts': r'''export * from './lib/AppShell';
export * from './lib/SectionCard';
export * from './lib/ToggleRow';
''',
'packages/ui/src/lib/AppShell.tsx': r'''import React from 'react';

export function AppShell({
  title,
  children,
  sidebar
}: {
  title: string;
  children: React.ReactNode;
  sidebar?: React.ReactNode;
}) {
  return (
    <div style={{ display: 'grid', gridTemplateColumns: '280px 1fr', minHeight: '100vh', fontFamily: 'Inter, Arial, sans-serif', background: '#0b1020', color: '#ecf2ff' }}>
      <aside style={{ borderRight: '1px solid rgba(255,255,255,0.08)', padding: 24, background: '#0f172a' }}>
        <h1 style={{ marginTop: 0 }}>{title}</h1>
        <p style={{ opacity: 0.75 }}>Secure remote access for desktop and web.</p>
        {sidebar}
      </aside>
      <main style={{ padding: 24 }}>{children}</main>
    </div>
  );
}
''',
'packages/ui/src/lib/SectionCard.tsx': r'''import React from 'react';

export function SectionCard({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section style={{ background: '#111827', border: '1px solid rgba(255,255,255,0.08)', borderRadius: 16, padding: 20, marginBottom: 16 }}>
      <h2 style={{ marginTop: 0 }}>{title}</h2>
      {children}
    </section>
  );
}
''',
'packages/ui/src/lib/ToggleRow.tsx': r'''import React from 'react';

export function ToggleRow({
  label,
  description,
  checked,
  onChange
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, padding: '12px 0', borderBottom: '1px solid rgba(255,255,255,0.06)' }}>
      <div>
        <div style={{ fontWeight: 600 }}>{label}</div>
        <div style={{ opacity: 0.72, fontSize: 14 }}>{description}</div>
      </div>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />
    </label>
  );
}
''',
'apps/web/package.json': r'''{
  "name": "@relaydesk/web",
  "private": true,
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc -b && vite build",
    "preview": "vite preview",
    "typecheck": "tsc --noEmit",
    "lint": "tsc --noEmit"
  },
  "dependencies": {
    "@relaydesk/shared": "workspace:*",
    "@relaydesk/ui": "workspace:*",
    "react": "^19.0.0",
    "react-dom": "^19.0.0",
    "react-router-dom": "^7.3.0"
  },
  "devDependencies": {
    "@types/react": "^19.0.10",
    "@types/react-dom": "^19.0.4",
    "@vitejs/plugin-react": "^4.3.4",
    "typescript": "^5.8.2",
    "vite": "^6.2.1"
  }
}
''',
'apps/web/tsconfig.json': r'''{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "jsx": "react-jsx",
    "strict": true,
    "skipLibCheck": true,
    "baseUrl": "."
  },
  "include": ["src"]
}
''',
'apps/web/vite.config.ts': r'''import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173
  }
});
''',
'apps/web/index.html': r'''<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>RelayDesk Web</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
''',
'apps/web/src/main.tsx': r'''import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route, Link } from 'react-router-dom';
import { AppShell, SectionCard } from '@relaydesk/ui';
import type { DeviceRecord } from '@relaydesk/shared';

const demoDevices: DeviceRecord[] = [
  { id: 'dev_1', name: 'Studio Mac Mini', platform: 'macos', mode: 'host', online: true, lastSeenAt: new Date().toISOString() },
  { id: 'dev_2', name: 'Office Workstation', platform: 'windows', mode: 'hybrid', online: true, lastSeenAt: new Date().toISOString() }
];

function Home() {
  return (
    <AppShell
      title="RelayDesk Web"
      sidebar={
        <nav style={{ display: 'grid', gap: 12 }}>
          <Link to="/">Home</Link>
          <Link to="/devices">Devices</Link>
          <Link to="/session/dev_1">Session</Link>
        </nav>
      }
    >
      <SectionCard title="Sign in">
        <p>Preferred sign-in: passkey. Fallbacks: magic link, Google, Microsoft.</p>
        <button>Continue with passkey</button>
      </SectionCard>
    </AppShell>
  );
}

function Devices() {
  return (
    <AppShell title="RelayDesk Web">
      <SectionCard title="Your devices">
        <ul>
          {demoDevices.map((device) => (
            <li key={device.id}>
              {device.name} · {device.platform} · {device.mode} · {device.online ? 'online' : 'offline'}
            </li>
          ))}
        </ul>
      </SectionCard>
    </AppShell>
  );
}

function SessionView() {
  return (
    <AppShell title="RelayDesk Web">
      <SectionCard title="Remote session">
        <div style={{ height: 420, borderRadius: 12, background: '#020617', display: 'grid', placeItems: 'center' }}>
          WebRTC canvas placeholder
        </div>
      </SectionCard>
    </AppShell>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <BrowserRouter>
      <Routes>
        <Route path="/" element={<Home />} />
        <Route path="/devices" element={<Devices />} />
        <Route path="/session/:id" element={<SessionView />} />
      </Routes>
    </BrowserRouter>
  </React.StrictMode>
);
''',
'apps/desktop/package.json': r'''{
  "name": "@relaydesk/desktop",
  "private": true,
  "version": "0.1.0",
  "type": "module",
  "scripts": {
    "dev": "vite",
    "build": "tsc -b && vite build",
    "preview": "vite preview",
    "tauri": "tauri",
    "typecheck": "tsc --noEmit",
    "lint": "tsc --noEmit"
  },
  "dependencies": {
    "@relaydesk/shared": "workspace:*",
    "@relaydesk/ui": "workspace:*",
    "@tauri-apps/api": "^2.3.0",
    "react": "^19.0.0",
    "react-dom": "^19.0.0"
  },
  "devDependencies": {
    "@tauri-apps/cli": "^2.3.1",
    "@types/react": "^19.0.10",
    "@types/react-dom": "^19.0.4",
    "@vitejs/plugin-react": "^4.3.4",
    "typescript": "^5.8.2",
    "vite": "^6.2.1"
  }
}
''',
'apps/desktop/tsconfig.json': r'''{
  "compilerOptions": {
    "target": "ES2022",
    "module": "ESNext",
    "moduleResolution": "Bundler",
    "jsx": "react-jsx",
    "strict": true,
    "skipLibCheck": true,
    "baseUrl": "."
  },
  "include": ["src"]
}
''',
'apps/desktop/vite.config.ts': r'''import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  plugins: [react()],
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true
  }
});
''',
'apps/desktop/index.html': r'''<!doctype html>
<html lang="en">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0" />
    <title>RelayDesk Desktop</title>
  </head>
  <body>
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
''',
'apps/desktop/src/main.tsx': r'''import React from 'react';
import ReactDOM from 'react-dom/client';
import { invoke } from '@tauri-apps/api/core';
import { AppShell, SectionCard, ToggleRow } from '@relaydesk/ui';
import { defaultSettings, type AppSettings } from '@relaydesk/shared';

function App() {
  const [settings, setSettings] = React.useState<AppSettings>(defaultSettings);
  const [deviceName, setDeviceName] = React.useState('Unknown device');

  React.useEffect(() => {
    invoke<string>('get_device_name').then(setDeviceName).catch(() => undefined);
    invoke<AppSettings>('load_settings').then(setSettings).catch(() => undefined);
  }, []);

  async function save(next: AppSettings) {
    setSettings(next);
    await invoke('save_settings', { settings: next });
  }

  return (
    <AppShell title="RelayDesk">
      <SectionCard title="Device">
        <p><strong>{deviceName}</strong></p>
        <p>Install once. Use as a viewer, a host, or both.</p>
      </SectionCard>

      <SectionCard title="Mode">
        <div style={{ display: 'flex', gap: 12 }}>
          {(['viewer', 'host', 'hybrid'] as const).map((mode) => (
            <button key={mode} onClick={() => save({ ...settings, mode })} style={{ padding: '10px 14px' }}>
              {mode}{settings.mode === mode ? ' ✓' : ''}
            </button>
          ))}
        </div>
      </SectionCard>

      <SectionCard title="Host settings">
        <ToggleRow
          label="Make this device available for remote access"
          description="Registers presence with the broker and prepares the host service."
          checked={settings.makeAvailableForRemoteAccess}
          onChange={(checked) => save({ ...settings, makeAvailableForRemoteAccess: checked })}
        />
        <ToggleRow
          label="Require approval for each session"
          description="Best default for personal devices."
          checked={settings.requireApprovalForSessions}
          onChange={(checked) => save({ ...settings, requireApprovalForSessions: checked })}
        />
        <ToggleRow
          label="Allow clipboard sync"
          description="Enable clipboard data channel during approved sessions."
          checked={settings.allowClipboardSync}
          onChange={(checked) => save({ ...settings, allowClipboardSync: checked })}
        />
        <ToggleRow
          label="Allow file transfer"
          description="Keep off by default until policy controls are added."
          checked={settings.allowFileTransfer}
          onChange={(checked) => save({ ...settings, allowFileTransfer: checked })}
        />
      </SectionCard>

      <SectionCard title="Remote session">
        <div style={{ height: 320, borderRadius: 12, background: '#020617', display: 'grid', placeItems: 'center' }}>
          Screen stream placeholder
        </div>
      </SectionCard>
    </AppShell>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>
);
''',
'apps/desktop/src-tauri/Cargo.toml': r'''[package]
name = "relaydesk_desktop"
version = "0.1.0"
description = "RelayDesk Desktop"
authors = ["OpenAI"]
edition = "2021"

[lib]
name = "relaydesk_desktop_lib"
crate-type = ["staticlib", "cdylib", "rlib"]

[build-dependencies]
tauri-build = { version = "2.0.1", features = [] }

[dependencies]
serde = { version = "1", features = ["derive"] }
serde_json = "1"
tauri = { version = "2.3.1", features = [] }
tauri-plugin-opener = "2"
dirs = "6"
whoami = "1"
''',
'apps/desktop/src-tauri/build.rs': r'''fn main() {
    tauri_build::build()
}
''',
'apps/desktop/src-tauri/tauri.conf.json': r'''{
  "$schema": "https://schema.tauri.app/config/2",
  "productName": "RelayDesk",
  "version": "0.1.0",
  "identifier": "dev.matthurley.relaydesk",
  "build": {
    "beforeDevCommand": "pnpm --dir .. dev",
    "beforeBuildCommand": "pnpm --dir .. build",
    "devUrl": "http://localhost:1420",
    "frontendDist": "../dist"
  },
  "app": {
    "windows": [
      {
        "title": "RelayDesk",
        "width": 1260,
        "height": 860,
        "resizable": true
      }
    ],
    "security": {
      "csp": null
    }
  },
  "bundle": {
    "active": true,
    "targets": "all",
    "icon": []
  }
}
''',
'apps/desktop/src-tauri/src/lib.rs': r'''use dirs::config_dir;
use serde::{Deserialize, Serialize};
use std::fs;
use std::path::PathBuf;

#[derive(Debug, Serialize, Deserialize, Clone)]
#[serde(rename_all = "camelCase")]
pub struct AppSettings {
    pub mode: String,
    pub make_available_for_remote_access: bool,
    pub require_approval_for_sessions: bool,
    pub allow_clipboard_sync: bool,
    pub allow_file_transfer: bool,
    pub broker_url: String,
}

impl Default for AppSettings {
    fn default() -> Self {
        Self {
            mode: "viewer".to_string(),
            make_available_for_remote_access: false,
            require_approval_for_sessions: true,
            allow_clipboard_sync: true,
            allow_file_transfer: false,
            broker_url: "http://localhost:8787".to_string(),
        }
    }
}

fn settings_path() -> PathBuf {
    let base = config_dir().unwrap_or_else(|| PathBuf::from("."));
    let dir = base.join("relaydesk");
    let _ = fs::create_dir_all(&dir);
    dir.join("settings.json")
}

#[tauri::command]
pub fn get_device_name() -> String {
    whoami::fallible::devicename().unwrap_or_else(|_| "Unknown device".to_string())
}

#[tauri::command]
pub fn load_settings() -> AppSettings {
    let path = settings_path();
    if !path.exists() {
        return AppSettings::default();
    }

    let content = fs::read_to_string(path).unwrap_or_default();
    serde_json::from_str(&content).unwrap_or_default()
}

#[tauri::command]
pub fn save_settings(settings: AppSettings) -> Result<(), String> {
    let path = settings_path();
    let body = serde_json::to_string_pretty(&settings).map_err(|e| e.to_string())?;
    fs::write(path, body).map_err(|e| e.to_string())
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    tauri::Builder::default()
        .plugin(tauri_plugin_opener::init())
        .invoke_handler(tauri::generate_handler![get_device_name, load_settings, save_settings])
        .run(tauri::generate_context!())
        .expect("error while running tauri application");
}
''',
'apps/desktop/src-tauri/src/main.rs': r'''fn main() {
    relaydesk_desktop_lib::run();
}
''',
'services/broker/Cargo.toml': r'''[package]
name = "relaydesk-broker"
version = "0.1.0"
edition = "2021"

[dependencies]
axum = { version = "0.8", features = ["ws", "macros"] }
serde = { version = "1", features = ["derive"] }
serde_json = "1"
tokio = { version = "1", features = ["full"] }
tower-http = { version = "0.6", features = ["cors", "trace"] }
uuid = { version = "1", features = ["v4", "serde"] }
chrono = { version = "0.4", features = ["serde"] }
''',
'services/broker/src/main.rs': r'''use axum::{
    extract::ws::{Message, WebSocket, WebSocketUpgrade},
    http::StatusCode,
    response::IntoResponse,
    routing::{get, post},
    Json, Router,
};
use chrono::Utc;
use serde::{Deserialize, Serialize};
use tower_http::{cors::CorsLayer, trace::TraceLayer};
use uuid::Uuid;

#[derive(Debug, Serialize)]
struct HealthResponse {
    status: &'static str,
    service: &'static str,
    now: String,
}

#[derive(Debug, Deserialize)]
struct SignInStartRequest {
    email: Option<String>,
}

#[derive(Debug, Serialize)]
struct SignInStartResponse {
    challenge_id: String,
    methods: Vec<&'static str>,
}

#[derive(Debug, Serialize)]
struct DeviceRecord {
    id: &'static str,
    name: &'static str,
    platform: &'static str,
    mode: &'static str,
    online: bool,
    last_seen_at: String,
}

#[tokio::main]
async fn main() {
    let app = Router::new()
        .route("/health", get(health))
        .route("/auth/start", post(sign_in_start))
        .route("/devices", get(devices))
        .route("/ws", get(ws_handler))
        .layer(CorsLayer::permissive())
        .layer(TraceLayer::new_for_http());

    let listener = tokio::net::TcpListener::bind("0.0.0.0:8787")
        .await
        .expect("bind failed");

    println!("relaydesk-broker listening on http://0.0.0.0:8787");
    axum::serve(listener, app).await.expect("server failed");
}

async fn health() -> Json<HealthResponse> {
    Json(HealthResponse {
        status: "ok",
        service: "relaydesk-broker",
        now: Utc::now().to_rfc3339(),
    })
}

async fn sign_in_start(Json(_payload): Json<SignInStartRequest>) -> Json<SignInStartResponse> {
    Json(SignInStartResponse {
        challenge_id: Uuid::new_v4().to_string(),
        methods: vec!["passkey", "magic_link", "sso_google", "sso_microsoft"],
    })
}

async fn devices() -> Json<Vec<DeviceRecord>> {
    Json(vec![
        DeviceRecord {
            id: "dev_1",
            name: "Studio Mac Mini",
            platform: "macos",
            mode: "host",
            online: true,
            last_seen_at: Utc::now().to_rfc3339(),
        },
        DeviceRecord {
            id: "dev_2",
            name: "Office Workstation",
            platform: "windows",
            mode: "hybrid",
            online: true,
            last_seen_at: Utc::now().to_rfc3339(),
        },
    ])
}

async fn ws_handler(ws: WebSocketUpgrade) -> impl IntoResponse {
    ws.on_upgrade(handle_socket)
}

async fn handle_socket(mut socket: WebSocket) {
    let hello = serde_json::json!({
        "type": "hello",
        "message": "signaling placeholder connected"
    });

    if socket.send(Message::Text(hello.to_string().into())).await.is_err() {
        return;
    }

    while let Some(Ok(message)) = socket.recv().await {
        match message {
            Message::Text(text) => {
                let echoed = serde_json::json!({
                    "type": "echo",
                    "payload": text,
                });
                let _ = socket.send(Message::Text(echoed.to_string().into())).await;
            }
            Message::Close(_) => break,
            _ => {
                let _ = socket
                    .send(Message::Text(
                        serde_json::json!({ "type": "info", "message": "binary not implemented" })
                            .to_string()
                            .into(),
                    ))
                    .await;
            }
        }
    }
}
''',
'infra/docker/docker-compose.yml': r'''services:
  postgres:
    image: postgres:16
    container_name: relaydesk-postgres
    ports:
      - "5432:5432"
    environment:
      POSTGRES_DB: relaydesk
      POSTGRES_USER: postgres
      POSTGRES_PASSWORD: postgres
    volumes:
      - relaydesk_postgres:/var/lib/postgresql/data

volumes:
  relaydesk_postgres:
''',
'.vscode/extensions.json': r'''{
  "recommendations": [
    "rust-lang.rust-analyzer",
    "tauri-apps.tauri-vscode",
    "dbaeumer.vscode-eslint",
    "esbenp.prettier-vscode"
  ]
}
''',
'.vscode/settings.json': r'''{
  "editor.formatOnSave": true,
  "typescript.tsdk": "node_modules/typescript/lib"
}
''',
'.vscode/tasks.json': r'''{
  "version": "2.0.0",
  "tasks": [
    {
      "label": "RelayDesk: web dev",
      "type": "shell",
      "command": "pnpm dev:web"
    },
    {
      "label": "RelayDesk: desktop dev",
      "type": "shell",
      "command": "pnpm dev:desktop"
    },
    {
      "label": "RelayDesk: broker",
      "type": "shell",
      "command": "cargo run",
      "options": {
        "cwd": "${workspaceFolder}/services/broker"
      }
    }
  ]
}
''',
'docs/next-steps.md': r'''# Next build steps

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
'''
}

for path, content in files.items():
    full = root / path
    full.parent.mkdir(parents=True, exist_ok=True)
    full.write_text(content, encoding='utf-8')
print(f'Wrote {len(files)} files')
