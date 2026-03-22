import React from 'react';
import ReactDOM from 'react-dom/client';
import { BrowserRouter, Routes, Route, Link, useLocation } from 'react-router-dom';
import { AppShell, SectionCard, ToastProvider, useToast, LoadingButton, RemoteView, CaptureRegistry, BrowserDisplayCaptureProvider, SyntheticCaptureProvider } from '@relaydesk/ui';
import type { CaptureSourceInfo, CaptureHandle } from '@relaydesk/ui';
import {
  CONTROL_PROTOCOL,
  CONTROL_PROTOCOL_VERSION,
  defaultRtcBootstrap,
  parseControlChannelMessage,
  toWsUrl,
  type ClipboardSyncOrigin,
  type AuthResponse,
  type ControlClipboardStateMessage,
  type ControlClipboardTextMessage,
  type ControlInputEvent,
  type ControlInputMessage,
  type ControlModeMessage,
  type DeviceRecord,
  type SessionDecisionResponse,
  type SessionControlMode,
  type SessionEndResponse,
  type SessionRecord,
  type SessionRequest,
  type SessionRequestResponse,
  type SessionState,
  type SessionTimelineEvent,
  type SessionTimelineResponse,
  type SignalingOutboundMessage,
  type UserRecord
} from '@relaydesk/shared';

declare const __RELAYDESK_APP_VERSION__: string;

const AUTH_STORAGE_KEY = 'relaydesk.web.auth.v1';
const ACTIVE_SESSION_STORAGE_KEY = 'relaydesk.web.activeSession.v1';
const TIMELINE_CURSOR_STORAGE_KEY = 'relaydesk.web.timelineCursor.v1';
const BROKER_URL = import.meta.env.VITE_BROKER_URL || 'http://localhost:8787';
const TURN_ENABLED = String(import.meta.env.VITE_TURN_ENABLED || '').toLowerCase() === 'true';
const TURN_URLS = String(import.meta.env.VITE_TURN_URLS || '')
  .split(/[\n,]/)
  .map((value) => value.trim())
  .filter((value) => value.length > 0);
const TURN_USERNAME = String(import.meta.env.VITE_TURN_USERNAME || '').trim();
const TURN_CREDENTIAL = String(import.meta.env.VITE_TURN_CREDENTIAL || '').trim();
const TERMINAL_SESSION_STATES: SessionState[] = ['rejected', 'failed', 'ended', 'cancelled'];

function toPlainSessionState(state?: SessionState): string {
  if (!state) return 'No session started';
  const labels: Record<SessionState, string> = {
    requested: 'Waiting for approval',
    approved: 'Request approved — connecting',
    rejected: 'Request declined',
    offer_sent: 'Establishing connection',
    answer_received: 'Connecting devices',
    ice_exchanging: 'Finding connection path',
    connected: 'Connected',
    failed: 'Connection failed',
    ended: 'Session ended',
    cancelled: 'Session cancelled'
  };
  return labels[state] ?? state;
}

function toTimelineLabel(type: string): string {
  const labels: Record<string, string> = {
    session_requested: 'Connection requested',
    session_approved: 'Request approved',
    session_rejected: 'Request declined',
    session_decision: 'Decision recorded',
    offer_sent: 'Establishing connection',
    answer_received: 'Connection acknowledged',
    ice_exchanging: 'Finding connection path',
    peer_connected: 'Devices connected',
    peer_failed: 'Connection dropped',
    peer_closed: 'Connection closed',
    session_started: 'Session started',
    session_ended: 'Session ended',
    session_cancelled: 'Session cancelled',
    session_failed: 'Session failed',
    connected: 'Session active',
    ended: 'Session ended',
    cancelled: 'Session cancelled',
    failed: 'Connection failed'
  };
  return labels[type] ?? type.replaceAll('_', ' ');
}

function toneForSessionState(state?: SessionState) {
  if (!state) return { fg: '#1d4ed8', bg: '#dbeafe' };
  if (state === 'connected') return { fg: '#065f46', bg: '#d1fae5' };
  if (['requested', 'approved', 'offer_sent', 'answer_received', 'ice_exchanging'].includes(state)) {
    return { fg: '#92400e', bg: '#fef3c7' };
  }
  if (['failed', 'rejected', 'cancelled'].includes(state)) {
    return { fg: '#991b1b', bg: '#fee2e2' };
  }
  return { fg: '#334155', bg: '#e2e8f0' };
}

// Lightweight structured logger for DevTools filtering (search: "RelayDesk").
function rdLog(tag: string, ...args: unknown[]): void {
  // eslint-disable-next-line no-console
  console.log(`[RelayDesk:${tag}]`, ...args);
}
function rdWarn(tag: string, ...args: unknown[]): void {
  // eslint-disable-next-line no-console
  console.warn(`[RelayDesk:${tag}]`, ...args);
}
function rdError(tag: string, ...args: unknown[]): void {
  // eslint-disable-next-line no-console
  console.error(`[RelayDesk:${tag}]`, ...args);
}

const APP_VERSION = __RELAYDESK_APP_VERSION__;

function rdTest(marker: string, sessionId?: string, detail?: string): void {
  const prefix = sessionId ? `[session:${sessionId}]` : '[session:global]';
  rdLog('test', `${prefix} ${marker}${detail ? ` - ${detail}` : ''}`);
}

type SessionPanel = {
  sessionId: string;
  requester: string;
  target: string;
  viewOnly: boolean;
  status: SessionState;
  peerConnectionState: string;
  dataChannelState: string;
  lastSignalingEvent: string;
  error: string;
  role: 'viewer' | 'host';
  controlMode: SessionControlMode;
  controlStatus: string;
  inputEventsSent: number;
  inputEventsReceived: number;
};

type TimelineSyncState = {
  mode: 'idle' | 'incremental' | 'full' | 'fallback_full';
  detail: string;
  hasMore: boolean;
  lastSeq: number;
};

type ClipboardSyncStatus = {
  enabled: boolean;
  available: boolean;
  reason: string;
  lastEvent?: string;
};

function authHeaders(token: string): HeadersInit {
  return {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${token}`
  };
}

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, init);
  if (!response.ok) {
    throw new Error(await response.text());
  }
  return (await response.json()) as T;
}

function RootLayout({ children }: { children: React.ReactNode }) {
  const location = useLocation();
  return (
    <AppShell
      title="RelayDesk"
      sidebar={
        <nav style={{ display: 'grid', gap: 10 }}>
          <div style={{ fontSize: 12, color: '#64748b', padding: '2px 2px 8px 2px' }}>v{APP_VERSION}</div>
          {([
            ['/', 'Home'],
            ['/devices', 'Devices'],
            ['/session', 'Sessions']
          ] as const).map(([to, label]) => {
            const isActive = location.pathname === to;
            return (
              <Link
                key={to}
                to={to}
                style={{
                  padding: '10px 12px',
                  border: isActive ? '1px solid #0f766e' : '1px solid rgba(15,23,42,0.1)',
                  borderRadius: 10,
                  textDecoration: 'none',
                  color: isActive ? '#0f766e' : '#0f172a',
                  fontWeight: 700,
                  background: isActive ? '#ccfbf1' : '#fff'
                }}
              >
                {label}
              </Link>
            );
          })}
        </nav>
      }
    >
      {children}
    </AppShell>
  );
}

function Home() {
  const [email, setEmail] = React.useState('');
  const [displayName, setDisplayName] = React.useState('RelayDesk Web User');
  const [user, setUser] = React.useState<UserRecord | null>(null);
  const [status, setStatus] = React.useState('Use development sign-in for local testing.');

  React.useEffect(() => {
    const saved = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!saved) {
      return;
    }

    try {
      const parsed = JSON.parse(saved) as { token: string; user: UserRecord };
      setUser(parsed.user);
      setStatus('Signed in.');
    } catch {
      localStorage.removeItem(AUTH_STORAGE_KEY);
    }
  }, []);

  async function signIn() {
    setStatus('Signing in...');
    try {
      const response = await requestJson<AuthResponse>(`${BROKER_URL}/auth/dev-signin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          email: email || undefined,
          displayName
        })
      });
      localStorage.setItem(
        AUTH_STORAGE_KEY,
        JSON.stringify({
          token: response.accessToken,
          user: response.user
        })
      );
      setUser(response.user);
      setStatus('Signed in and ready.');
    } catch (error) {
      setStatus((error as Error).message);
    }
  }

  return (
    <RootLayout>
      <SectionCard title="Welcome">
        <p style={{ marginTop: 0, color: '#475569' }}>
          Sign in to view your computers and start remote sessions.
        </p>
        <div style={{ display: 'grid', gap: 10 }}>
          <input
            value={displayName}
            onChange={(event) => setDisplayName(event.target.value)}
            placeholder="Your name"
            style={{ padding: 10, borderRadius: 10, border: '1px solid rgba(15,23,42,0.14)', background: '#fff', color: '#0f172a' }}
          />
          <input
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            placeholder="Email (development sign in)"
            style={{ padding: 10, borderRadius: 10, border: '1px solid rgba(15,23,42,0.14)', background: '#fff', color: '#0f172a' }}
          />
          <button onClick={signIn} style={{ padding: '10px 14px', width: 220, borderRadius: 10, border: 'none', background: '#0f766e', color: '#fff', fontWeight: 700 }}>
            Sign in
          </button>
        </div>
        <p style={{ marginBottom: 0, marginTop: 12 }}>
          Signed in as: <strong>{user?.displayName || 'not signed in'}</strong>
        </p>
        <p style={{ color: '#475569' }}>{status}</p>
        <div style={{ marginTop: 10, fontSize: 13, color: '#64748b' }}>
          Version {APP_VERSION} · {import.meta.env.DEV ? 'Development build' : 'Production build'}
        </div>
      </SectionCard>
    </RootLayout>
  );
}

function Devices() {
  const [devices, setDevices] = React.useState<DeviceRecord[]>([]);
  const [status, setStatus] = React.useState('Loading devices...');

  React.useEffect(() => {
    const saved = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!saved) {
      setStatus('Sign in first.');
      return;
    }

    const parsed = JSON.parse(saved) as { token: string; user: UserRecord };
    const load = async () => {
      try {
        const next = await requestJson<DeviceRecord[]>(`${BROKER_URL}/devices`, {
          headers: authHeaders(parsed.token)
        });
        setDevices(next);
        setStatus(`Loaded ${next.length} device(s).`);
      } catch (error) {
        setStatus((error as Error).message);
      }
    };

    load().catch(() => undefined);
  }, []);

  return (
    <RootLayout>
      <SectionCard title="Your computers" description="Computers registered to your account.">
        {devices.length === 0 ? (
          <div style={{ border: '1px dashed rgba(15,23,42,0.22)', borderRadius: 12, padding: 20, background: '#fff', textAlign: 'center' }}>
            <div style={{ fontWeight: 600, color: '#0f172a', marginBottom: 6 }}>
              {status.startsWith('Sign') ? 'Sign in to view your computers' : 'No computers found'}
            </div>
            <div style={{ color: '#64748b', fontSize: 14 }}>
              {status.startsWith('Sign') ? 'Go to the Home page to sign in.' : 'Use the desktop app to register a computer, then return here.'}
            </div>
          </div>
        ) : null}
        <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(240px, 1fr))' }}>
          {devices.map((device) => (
            <article
              key={device.id}
              style={{
                border: '1px solid rgba(15,23,42,0.14)',
                borderRadius: 12,
                padding: 12,
                background: '#fff'
              }}
            >
              <h3 style={{ marginTop: 0, marginBottom: 8 }}>{device.name}</h3>
              <p style={{ margin: 0, color: '#475569' }}>{device.platform}</p>
              <p style={{ margin: '6px 0 0 0', color: '#475569' }}>
                Remote access: {device.hostEnabled ? 'Enabled' : 'Disabled'} · {device.online ? 'Online' : 'Offline'}
              </p>
              <p style={{ margin: '6px 0 0 0', color: '#64748b' }}>Last seen: {new Date(device.lastSeenAt).toLocaleString()}</p>
            </article>
          ))}
        </div>
      </SectionCard>
    </RootLayout>
  );
}

function SessionView() {
  const [devices, setDevices] = React.useState<DeviceRecord[]>([]);
  const [targetDeviceId, setTargetDeviceId] = React.useState('');
  const [connectionId, setConnectionId] = React.useState('');
  const [socketState, setSocketState] = React.useState('disconnected');
  const [status, setStatus] = React.useState('Ready');
  const [requestControlOnConnect, setRequestControlOnConnect] = React.useState(false);
  const [signalLog, setSignalLog] = React.useState<string[]>([]);
  const [rtcState, setRtcState] = React.useState('idle');
  const [sessionPanels, setSessionPanels] = React.useState<Record<string, SessionPanel>>({});
  const [activeSessionId, setActiveSessionId] = React.useState<string | null>(null);
  const [sessionTimelines, setSessionTimelines] = React.useState<Record<string, SessionTimelineEvent[]>>({});
  const [timelineSync, setTimelineSync] = React.useState<Record<string, TimelineSyncState>>({});
  const [lastSignalingEvent, setLastSignalingEvent] = React.useState('none');
  const [connecting, setConnecting] = React.useState(false);
  const [endingSession, setEndingSession] = React.useState(false);
  const { addToast } = useToast();
  const [remoteStreams, setRemoteStreams] = React.useState<Record<string, MediaStream>>({});
  const [activeStreamSources, setActiveStreamSources] = React.useState<Record<string, CaptureSourceInfo>>({});
  const [streamUnavailableBySession, setStreamUnavailableBySession] = React.useState<Record<string, boolean>>({});
  const [sessionClipboardStatus, setSessionClipboardStatus] = React.useState<Record<string, ClipboardSyncStatus>>({});
  // Web host: try browser display capture first, fall back to synthetic
  const captureRegistryRef = React.useRef(new CaptureRegistry([
    new BrowserDisplayCaptureProvider(),
    new SyntheticCaptureProvider()
  ]));
  const mediaStreamsRef = React.useRef<Map<string, CaptureHandle>>(new Map());
  const socketRef = React.useRef<WebSocket | null>(null);
  const peerConnectionsRef = React.useRef<Map<string, RTCPeerConnection>>(new Map());
  const dataChannelsRef = React.useRef<Map<string, RTCDataChannel>>(new Map());
  const pendingTargetConnectionsRef = React.useRef<Map<string, string>>(new Map());
  const sessionRemoteConnectionRef = React.useRef<Map<string, string>>(new Map());
  const sessionTimelinesRef = React.useRef<Record<string, SessionTimelineEvent[]>>({});
  const sessionPanelsRef = React.useRef<Record<string, SessionPanel>>({});
  const timelineCursorRef = React.useRef<Record<string, number>>({});
  const timelineEndRef = React.useRef<HTMLDivElement | null>(null);
  const prevSessionStatusRef = React.useRef<SessionState | undefined>(undefined);
  const pendingMouseMoveRef = React.useRef<Map<string, ControlInputEvent>>(new Map());
  const mouseMoveFlushTimersRef = React.useRef<Map<string, number>>(new Map());
  const lastClipboardSentRef = React.useRef<Map<string, string>>(new Map());
  const lastClipboardAppliedRef = React.useRef<Map<string, { text: string; at: number }>>(new Map());
  const lastClipboardMessageIdRef = React.useRef<Map<string, string>>(new Map());
  // Ref tracking the latest activeSessionId so WS/peer callbacks read the current value.
  const activeSessionIdRef = React.useRef<string | null>(activeSessionId);
  activeSessionIdRef.current = activeSessionId;

  const saved = localStorage.getItem(AUTH_STORAGE_KEY);
  const auth = saved ? (JSON.parse(saved) as { token: string; user: UserRecord }) : null;
  const sessionPanel = activeSessionId ? sessionPanels[activeSessionId] : undefined;
  const sessionTimeline = activeSessionId ? sessionTimelines[activeSessionId] ?? [] : [];
  const sessionTimelineSync = activeSessionId ? timelineSync[activeSessionId] : undefined;
  const activeClipboardStatus = activeSessionId ? sessionClipboardStatus[activeSessionId] : undefined;

  React.useEffect(() => {
    timelineCursorRef.current = loadTimelineCursors();
    rdTest('APP_START', undefined, `web version=${APP_VERSION}`);
  }, []);

  React.useEffect(() => {
    sessionTimelinesRef.current = sessionTimelines;
  }, [sessionTimelines]);

  React.useEffect(() => {
    sessionPanelsRef.current = sessionPanels;
  }, [sessionPanels]);

  React.useEffect(() => {
    if (sessionTimeline.length > 0) {
      timelineEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [sessionTimeline.length]);

  React.useEffect(() => {
    const current = sessionPanel?.status;
    const prev = prevSessionStatusRef.current;
    if (current && current !== prev) {
      if (current === 'connected') {
        addToast('success', 'Connected — your session is now active');
      } else if (current === 'failed') {
        addToast('error', 'Connection failed — check the other device is online and try again');
      } else if (current === 'rejected') {
        addToast('error', 'Connection request was declined');
      } else if (current === 'ended') {
        addToast('info', 'Session ended');
      } else if (current === 'cancelled') {
        addToast('info', 'Session cancelled');
      }
    }
    prevSessionStatusRef.current = current;
  }, [sessionPanel?.status]);

  React.useEffect(() => {
    const sessionId = activeSessionId;
    if (!sessionId || sessionPanel?.status !== 'connected') {
      return;
    }
    if (remoteStreams[sessionId]) {
      setStreamUnavailableBySession((current) => ({ ...current, [sessionId]: false }));
      return;
    }
    const timeout = window.setTimeout(() => {
      setStreamUnavailableBySession((current) => ({ ...current, [sessionId]: true }));
    }, 4500);
    return () => window.clearTimeout(timeout);
  }, [activeSessionId, sessionPanel?.status, remoteStreams]);

  React.useEffect(() => {
    const sessionId = activeSessionId;
    if (!sessionId) {
      return;
    }
    const panel = sessionPanelsRef.current[sessionId];
    if (!panel || panel.status !== 'connected' || !isClipboardSyncEnabledForSession(sessionId)) {
      return;
    }
    const onCopy = (event: ClipboardEvent) => {
      const clipboardText = event.clipboardData?.getData('text/plain')
        ?? window.getSelection()?.toString()
        ?? '';
      const text = clipboardText.trim();
      if (!text) {
        return;
      }
      const source: ClipboardSyncOrigin = panel.role === 'host' ? 'host' : 'viewer';
      sendClipboardTextUpdate(sessionId, text, source).catch(() => undefined);
    };
    window.addEventListener('copy', onCopy);
    return () => window.removeEventListener('copy', onCopy);
  }, [activeSessionId, sessionPanel?.status, sessionClipboardStatus]);

  function touchSessionPanel(
    sessionId: string,
    defaults: Partial<SessionPanel> = {},
    patch: Partial<SessionPanel> = {}
  ) {
    setSessionPanels((current) => {
      const existing = current[sessionId] ?? {
        sessionId,
        requester: defaults.requester ?? 'web-viewer',
        target: defaults.target ?? 'unknown',
        viewOnly: defaults.viewOnly ?? true,
        status: defaults.status ?? 'requested',
        peerConnectionState: defaults.peerConnectionState ?? 'new',
        dataChannelState: defaults.dataChannelState ?? 'not-opened',
        lastSignalingEvent: defaults.lastSignalingEvent ?? 'none',
        error: defaults.error ?? '',
        role: defaults.role ?? 'viewer',
        controlMode: defaults.controlMode ?? 'view_only',
        controlStatus: defaults.controlStatus ?? 'View only',
        inputEventsSent: defaults.inputEventsSent ?? 0,
        inputEventsReceived: defaults.inputEventsReceived ?? 0
      };
      return {
        ...current,
        [sessionId]: {
          ...existing,
          ...patch
        }
      };
    });
  }

  function setSessionState(sessionId: string, state: SessionState, event: string, error = '') {
    touchSessionPanel(sessionId, {}, {
      status: state,
      lastSignalingEvent: event,
      error
    });
    setLastSignalingEvent(event);
  }

  function controlModeLabel(mode: SessionControlMode): string {
    const labels: Record<SessionControlMode, string> = {
      view_only: 'View only',
      remote_control_allowed: 'Remote control allowed',
      waiting_for_control_approval: 'Waiting for control approval',
      control_unavailable: 'Control unavailable on this device'
    };
    return labels[mode];
  }

  function sendControlModeUpdate(sessionId: string, mode: SessionControlMode, reason?: string) {
    const channel = dataChannelsRef.current.get(sessionId);
    if (!channel || channel.readyState !== 'open') {
      return;
    }
    const message: ControlModeMessage = {
      protocol: CONTROL_PROTOCOL,
      version: CONTROL_PROTOCOL_VERSION,
      kind: 'mode',
      sessionId,
      mode,
      reason,
      capabilities: {
        mouseMove: false,
        mouseDownUp: false,
        click: false,
        wheel: false,
        keyDownUp: false,
        mouseMoveCoalescing: false
      }
    };
    channel.send(JSON.stringify(message));
  }

  function sendControlInput(sessionId: string, input: ControlInputEvent) {
    const channel = dataChannelsRef.current.get(sessionId);
    if (!channel || channel.readyState !== 'open') {
      return;
    }
    const panel = sessionPanelsRef.current[sessionId];
    if (!panel || panel.controlMode !== 'remote_control_allowed') {
      return;
    }
    if (input.type === 'mouse_move') {
      pendingMouseMoveRef.current.set(sessionId, input);
      if (!mouseMoveFlushTimersRef.current.has(sessionId)) {
        const timer = window.setTimeout(() => {
          const latest = pendingMouseMoveRef.current.get(sessionId);
          pendingMouseMoveRef.current.delete(sessionId);
          mouseMoveFlushTimersRef.current.delete(sessionId);
          if (!latest) return;
          const currentChannel = dataChannelsRef.current.get(sessionId);
          const currentPanel = sessionPanelsRef.current[sessionId];
          if (!currentChannel || currentChannel.readyState !== 'open' || !currentPanel || currentPanel.controlMode !== 'remote_control_allowed') {
            return;
          }
          const coalescedMessage: ControlInputMessage = {
            protocol: CONTROL_PROTOCOL,
            version: CONTROL_PROTOCOL_VERSION,
            kind: 'input',
            sessionId,
            input: latest
          };
          currentChannel.send(JSON.stringify(coalescedMessage));
          touchSessionPanel(sessionId, {}, { inputEventsSent: currentPanel.inputEventsSent + 1 });
        }, 12);
        mouseMoveFlushTimersRef.current.set(sessionId, timer);
      }
      return;
    }

    const message: ControlInputMessage = {
      protocol: CONTROL_PROTOCOL,
      version: CONTROL_PROTOCOL_VERSION,
      kind: 'input',
      sessionId,
      input
    };
    channel.send(JSON.stringify(message));
    touchSessionPanel(sessionId, {}, { inputEventsSent: panel.inputEventsSent + 1 });
  }

  function setClipboardStatus(sessionId: string, patch: Partial<ClipboardSyncStatus>) {
    setSessionClipboardStatus((current) => {
      const existing = current[sessionId] ?? {
        enabled: false,
        available: typeof navigator !== 'undefined' && !!navigator.clipboard,
        reason: 'Clipboard sync is off',
        lastEvent: undefined
      };
      return {
        ...current,
        [sessionId]: {
          ...existing,
          ...patch
        }
      };
    });
  }

  function isClipboardSyncEnabledForSession(sessionId: string): boolean {
    return !!sessionClipboardStatus[sessionId]?.enabled;
  }

  function sendClipboardStateUpdate(sessionId: string, enabled: boolean, reason: string) {
    const channel = dataChannelsRef.current.get(sessionId);
    if (!channel || channel.readyState !== 'open') {
      return;
    }
    const panel = sessionPanelsRef.current[sessionId];
    const message: ControlClipboardStateMessage = {
      protocol: CONTROL_PROTOCOL,
      version: CONTROL_PROTOCOL_VERSION,
      kind: 'clipboard_state',
      sessionId,
      enabled,
      source: panel?.role === 'host' ? 'host' : 'viewer',
      reason
    };
    channel.send(JSON.stringify(message));
  }

  async function sendClipboardTextUpdate(sessionId: string, text: string, source: ClipboardSyncOrigin): Promise<void> {
    const channel = dataChannelsRef.current.get(sessionId);
    if (!channel || channel.readyState !== 'open') {
      return;
    }
    if (!isClipboardSyncEnabledForSession(sessionId)) {
      return;
    }
    const trimmed = text.slice(0, 20000);
    const message: ControlClipboardTextMessage = {
      protocol: CONTROL_PROTOCOL,
      version: CONTROL_PROTOCOL_VERSION,
      kind: 'clipboard_text',
      sessionId,
      text: trimmed,
      source,
      messageId: crypto.randomUUID(),
      sentAt: Date.now()
    };
    channel.send(JSON.stringify(message));
    lastClipboardSentRef.current.set(sessionId, trimmed);
    setClipboardStatus(sessionId, {
      lastEvent: `Sent ${trimmed.length} characters`
    });
  }

  async function applyIncomingClipboardText(sessionId: string, text: string, messageId: string, source: ClipboardSyncOrigin) {
    if (lastClipboardMessageIdRef.current.get(sessionId) === messageId) {
      return;
    }
    lastClipboardMessageIdRef.current.set(sessionId, messageId);
    if (!isClipboardSyncEnabledForSession(sessionId)) {
      setClipboardStatus(sessionId, {
        lastEvent: 'Ignored incoming clipboard update (sync is off)'
      });
      return;
    }
    if (!navigator.clipboard?.writeText) {
      setClipboardStatus(sessionId, {
        available: false,
        lastEvent: 'Browser does not allow writing clipboard text automatically'
      });
      return;
    }
    try {
      await navigator.clipboard.writeText(text);
      lastClipboardAppliedRef.current.set(sessionId, { text, at: Date.now() });
      setClipboardStatus(sessionId, {
        available: true,
        lastEvent: `Applied clipboard text from ${source}`
      });
    } catch (err) {
      rdWarn('clipboard', 'Browser blocked clipboard write:', err);
      setClipboardStatus(sessionId, {
        available: false,
        lastEvent: 'Clipboard write blocked by browser permissions'
      });
    }
  }

  async function syncClipboardNow(sessionId: string) {
    if (!isClipboardSyncEnabledForSession(sessionId)) {
      setClipboardStatus(sessionId, {
        lastEvent: 'Clipboard sync is currently off for this session'
      });
      return;
    }
    if (!navigator.clipboard?.readText) {
      setClipboardStatus(sessionId, {
        available: false,
        lastEvent: 'Browser does not support reading clipboard text here'
      });
      return;
    }
    try {
      const text = await navigator.clipboard.readText();
      if (!text) {
        setClipboardStatus(sessionId, {
          lastEvent: 'No text clipboard content found to send'
        });
        return;
      }
      const panel = sessionPanelsRef.current[sessionId];
      const source: ClipboardSyncOrigin = panel?.role === 'host' ? 'host' : 'viewer';
      await sendClipboardTextUpdate(sessionId, text, source);
    } catch (err) {
      rdWarn('clipboard', 'Browser blocked clipboard read:', err);
      setClipboardStatus(sessionId, {
        available: false,
        lastEvent: 'Clipboard read blocked by browser permissions'
      });
    }
  }

  function setActiveSession(sessionId: string | null) {
    setActiveSessionId(sessionId);
    if (!sessionId) {
      localStorage.removeItem(ACTIVE_SESSION_STORAGE_KEY);
      return;
    }
    localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, sessionId);
  }

  function loadTimelineCursors(): Record<string, number> {
    try {
      const raw = localStorage.getItem(TIMELINE_CURSOR_STORAGE_KEY);
      if (!raw) {
        return {};
      }
      return JSON.parse(raw) as Record<string, number>;
    } catch {
      return {};
    }
  }

  function persistTimelineCursors(next: Record<string, number>) {
    localStorage.setItem(TIMELINE_CURSOR_STORAGE_KEY, JSON.stringify(next));
  }

  function updateTimelineCursor(sessionId: string, seq: number) {
    const current = timelineCursorRef.current[sessionId] ?? 0;
    if (seq <= current) {
      return;
    }

    const next = {
      ...timelineCursorRef.current,
      [sessionId]: seq
    };
    timelineCursorRef.current = next;
    persistTimelineCursors(next);
  }

  function mergeTimelineEvents(sessionId: string, events: SessionTimelineEvent[]) {
    const existing = sessionTimelinesRef.current[sessionId] ?? [];
    const bySeq = new Map<number, SessionTimelineEvent>();
    for (const event of existing) {
      bySeq.set(event.seq, event);
    }
    for (const event of events) {
      bySeq.set(event.seq, event);
    }
    const merged = Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
    const lastSeq = merged.at(-1)?.seq ?? 0;
    if (lastSeq > 0) {
      updateTimelineCursor(sessionId, lastSeq);
    }

    setSessionTimelines((current) => {
      const next = {
        ...current,
        [sessionId]: merged
      };
      sessionTimelinesRef.current = next;
      return next;
    });

    return lastSeq;
  }

  async function fetchTimelineWindow(
    sessionId: string,
    token: string,
    query: { afterSeq?: number; fromSeq?: number; toSeq?: number; limit?: number }
  ) {
    const params = new URLSearchParams();
    if (query.afterSeq !== undefined) {
      params.set('afterSeq', String(query.afterSeq));
    }
    if (query.fromSeq !== undefined) {
      params.set('fromSeq', String(query.fromSeq));
    }
    if (query.toSeq !== undefined) {
      params.set('toSeq', String(query.toSeq));
    }
    if (query.limit !== undefined) {
      params.set('limit', String(query.limit));
    }

    return requestJson<SessionTimelineResponse>(`${BROKER_URL}/sessions/${sessionId}/events?${params.toString()}`, {
      headers: authHeaders(token)
    });
  }

  function setTimelineSyncState(sessionId: string, next: TimelineSyncState) {
    setTimelineSync((current) => ({
      ...current,
      [sessionId]: next
    }));
  }

  async function restoreTimelineIncremental(sessionId: string, token: string) {
    const inMemoryLast = sessionTimelinesRef.current[sessionId]?.at(-1)?.seq ?? 0;
    const persistedLast = timelineCursorRef.current[sessionId] ?? 0;
    const afterSeq = Math.max(inMemoryLast, persistedLast);
    if (afterSeq <= 0) {
      return false;
    }

    const response = await fetchTimelineWindow(sessionId, token, {
      afterSeq,
      limit: 250
    });
    const lastSeq = mergeTimelineEvents(sessionId, response.events);
    setTimelineSyncState(sessionId, {
      mode: 'incremental',
      detail: `Incremental restore from seq ${afterSeq}`,
      hasMore: response.hasMore,
      lastSeq
    });
    return true;
  }

  async function restoreTimelineFull(sessionId: string, token: string, mode: 'full' | 'fallback_full') {
    let afterSeq = 0;
    let hasMore = false;
    const collected: SessionTimelineEvent[] = [];
    for (let i = 0; i < 6; i += 1) {
      const response = await fetchTimelineWindow(sessionId, token, {
        afterSeq,
        limit: 250
      });
      collected.push(...response.events);
      hasMore = response.hasMore;
      const nextAfter = response.nextAfterSeq ?? afterSeq;
      if (!hasMore || nextAfter <= afterSeq) {
        break;
      }
      afterSeq = nextAfter;
    }

    const merged = Array.from(
      new Map(collected.map((event) => [event.seq, event])).values()
    ).sort((a, b) => a.seq - b.seq);
    const lastSeq = merged.at(-1)?.seq ?? 0;
    if (lastSeq > 0) {
      updateTimelineCursor(sessionId, lastSeq);
    }

    setSessionTimelines((current) => {
      const next = {
        ...current,
        [sessionId]: merged
      };
      sessionTimelinesRef.current = next;
      return next;
    });

    setTimelineSyncState(sessionId, {
      mode,
      detail: mode === 'full' ? 'Full history loaded' : 'Fallback full reload completed',
      hasMore,
      lastSeq
    });
  }

  async function loadTimelineEvents(sessionId: string, token: string) {
    try {
      const restoredIncrementally = await restoreTimelineIncremental(sessionId, token);
      if (!restoredIncrementally) {
        await restoreTimelineFull(sessionId, token, 'full');
      }
    } catch (error) {
      setStatus(`Incremental timeline restore failed. Falling back to full reload. ${(error as Error).message}`);
      try {
        await restoreTimelineFull(sessionId, token, 'fallback_full');
      } catch (fullError) {
        setStatus((fullError as Error).message);
      }
    }
  }

  function appendTimelineEvent(event: SessionTimelineEvent) {
    const lastSeq = mergeTimelineEvents(event.sessionId, [event]);
    setTimelineSyncState(event.sessionId, {
      mode: 'incremental',
      detail: `Live event seq ${event.seq}`,
      hasMore: false,
      lastSeq
    });
  }

  function cleanupSession(sessionId: string, finalState: SessionState, event: string, error: string) {
    rdLog('session', `Cleanup ${sessionId}: state=${finalState} event=${event}${error ? ` error=${error}` : ''}`);
    rdTest('SESSION_ENDED', sessionId, `state=${finalState} event=${event}${error ? ` err=${error}` : ''}`);
    const moveTimer = mouseMoveFlushTimersRef.current.get(sessionId);
    if (moveTimer !== undefined) {
      window.clearTimeout(moveTimer);
      mouseMoveFlushTimersRef.current.delete(sessionId);
    }
    pendingMouseMoveRef.current.delete(sessionId);

    pendingTargetConnectionsRef.current.delete(sessionId);
    sessionRemoteConnectionRef.current.delete(sessionId);
    const connection = peerConnectionsRef.current.get(sessionId);
    if (connection) {
      connection.close();
    }
    peerConnectionsRef.current.delete(sessionId);

    const channel = dataChannelsRef.current.get(sessionId);
    if (channel) {
      channel.onopen = null;
      channel.onclose = null;
      channel.onerror = null;
      channel.onmessage = null;
      channel.close();
    }
    dataChannelsRef.current.delete(sessionId);
    lastClipboardSentRef.current.delete(sessionId);
    lastClipboardAppliedRef.current.delete(sessionId);
    lastClipboardMessageIdRef.current.delete(sessionId);

    const mediaHandle = mediaStreamsRef.current.get(sessionId);
    if (mediaHandle) {
      mediaHandle.stop();
      mediaStreamsRef.current.delete(sessionId);
    }

    setRemoteStreams((current) => {
      const next = { ...current };
      delete next[sessionId];
      return next;
    });
    setActiveStreamSources((current) => {
      const next = { ...current };
      delete next[sessionId];
      return next;
    });
    setStreamUnavailableBySession((current) => {
      const next = { ...current };
      delete next[sessionId];
      return next;
    });
    setSessionClipboardStatus((current) => {
      const next = { ...current };
      delete next[sessionId];
      return next;
    });

    setSessionState(sessionId, finalState, event, error);

    if (TERMINAL_SESSION_STATES.includes(finalState) && activeSessionIdRef.current === sessionId) {
      setActiveSession(null);
    }
  }

  React.useEffect(() => {
    if (!auth) {
      setStatus('Sign in first.');
      return;
    }

    const savedSessionId = localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
    if (savedSessionId) {
      setActiveSession(savedSessionId);
    }

    requestJson<DeviceRecord[]>(`${BROKER_URL}/devices`, {
      headers: authHeaders(auth.token)
    })
      .then((next) => setDevices(next.filter((device) => device.hostEnabled)))
      .catch((error: Error) => setStatus(error.message));
  }, []);

  React.useEffect(() => {
    if (!auth || !activeSessionId) {
      return;
    }
    loadTimelineEvents(activeSessionId, auth.token).catch(() => undefined);
  }, [auth?.token, activeSessionId]);

  React.useEffect(() => {
    if (!auth) {
      return;
    }

    setSocketState('connecting');
    rdLog('ws', 'Connecting to signaling server:', `${toWsUrl(BROKER_URL)}?clientType=web`);
    const socket = new WebSocket(`${toWsUrl(BROKER_URL)}?token=${encodeURIComponent(auth.token)}&clientType=web`);
    socketRef.current = socket;

    socket.onopen = () => {
      rdLog('ws', 'Signaling connected');
      setSocketState('connected');
      setLastSignalingEvent('socket_open');
    };

    socket.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data as string) as SignalingOutboundMessage;
        if (message.type === 'connected') {
          setConnectionId(message.connectionId);
          setLastSignalingEvent('connected');
        }

        if (message.type === 'session_status') {
          touchSessionPanel(message.sessionId, {}, { lastSignalingEvent: `session_status:${message.state}` });
          if (message.state === 'approved') {
            setSessionState(message.sessionId, 'approved', 'approved');
            const targetConnection = pendingTargetConnectionsRef.current.get(message.sessionId);
            if (targetConnection) {
              startViewerOffer(message.sessionId, targetConnection).catch((error: Error) => setStatus(error.message));
            }
          }
          if (message.state === 'rejected') {
            cleanupSession(
              message.sessionId,
              'rejected',
              'rejected',
              message.reason ?? 'Rejected by remote host'
            );
            setStatus(`Session ${message.sessionId} rejected${message.reason ? `: ${message.reason}` : ''}.`);
          }
          if (message.state === 'failed') {
            cleanupSession(message.sessionId, 'failed', 'failed', message.reason ?? 'Session failed');
          }
          if (message.state === 'ended' || message.state === 'cancelled') {
            cleanupSession(message.sessionId, message.state, `session_${message.state}`, message.reason ?? '');
          }
        }

        if (message.type === 'session_requested') {
          rdLog('session', `Incoming web request: ${message.session.id} from ${message.session.requestedByDeviceId ?? message.session.requestedByClientType}`);
          rdTest('SESSION_REQUESTED', message.session.id, `incoming from=${message.session.requestedByDeviceId ?? message.session.requestedByClientType}`);
          setActiveSession(message.session.id);
          setClipboardStatus(message.session.id, {
            enabled: false,
            available: !!navigator.clipboard,
            reason: 'Web host keeps clipboard sync off in this phase.'
          });
          touchSessionPanel(
            message.session.id,
            {
              requester: message.session.requestedByDeviceId ?? message.session.requestedByClientType,
              target: message.session.targetDeviceId,
              viewOnly: message.session.viewOnly,
              status: 'requested',
              role: 'host'
            },
            {
              controlMode: 'control_unavailable',
              controlStatus: 'Control unavailable on this device',
              lastSignalingEvent: 'session_requested'
            }
          );
          setStatus(`Incoming session ${message.session.id} waiting for approval.`);
        }

        if (message.type === 'session_timeline') {
          appendTimelineEvent(message.event);
        }

        if (message.type === 'offer') {
          setSessionState(message.sessionId, 'offer_sent', 'offer_received');
          handleIncomingOffer(message.sessionId, message.fromConnectionId, message.sdp).catch((error: Error) =>
            setStatus(error.message)
          );
        }

        if (message.type === 'answer') {
          setSessionState(message.sessionId, 'answer_received', 'answer_received');
          handleIncomingAnswer(message.sessionId, message.sdp).catch((error: Error) => setStatus(error.message));
        }

        if (message.type === 'ice_candidate') {
          setSessionState(message.sessionId, 'ice_exchanging', 'ice_received');
          handleIncomingIce(message.sessionId, message.candidate, message.sdpMid, message.sdpMLineIndex).catch(
            (error: Error) => setStatus(error.message)
          );
        }

        if (message.type === 'error') {
          if (activeSessionIdRef.current) {
            setSessionState(activeSessionIdRef.current, 'failed', 'signaling_error', message.message);
          }
        }

        setSignalLog((current) => [JSON.stringify(message), ...current].slice(0, 10));
      } catch {
        setSignalLog((current) => [`invalid message: ${String(event.data)}`, ...current].slice(0, 10));
      }
    };

    socket.onclose = () => {
      setSocketState('disconnected');
      setLastSignalingEvent('socket_closed');
      setSessionPanels((current) => {
        const next = { ...current };
        for (const [sessionId, panel] of Object.entries(next)) {
          if (!TERMINAL_SESSION_STATES.includes(panel.status)) {
            next[sessionId] = {
              ...panel,
              status: 'failed',
              lastSignalingEvent: 'socket_closed',
              error: 'Signaling connection closed during session attempt'
            };
          }
        }
        return next;
      });
      rdWarn('ws', 'Signaling socket closed');
    };
    socket.onerror = () => {
      rdError('ws', 'Signaling connection error');
      setSocketState('disconnected');
      setLastSignalingEvent('socket_error');
    };

    return () => {
      peerConnectionsRef.current.forEach((connection) => connection.close());
      peerConnectionsRef.current.clear();
      socket.close();
      socketRef.current = null;
    };
  }, []);

  function sendSignal(message: Record<string, unknown>) {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      throw new Error('Signaling socket is not connected');
    }
    socket.send(JSON.stringify(message));
  }

  function getOrCreatePeerConnection(sessionId: string, remoteConnectionId: string) {
    const existing = peerConnectionsRef.current.get(sessionId);
    if (existing) {
      return existing;
    }

    const connection = new RTCPeerConnection(defaultRtcBootstrap({
      turnEnabled: TURN_ENABLED,
      turnUrls: TURN_URLS,
      turnUsername: TURN_USERNAME,
      turnCredential: TURN_CREDENTIAL
    }));
    rdTest(TURN_ENABLED ? 'TURN_CONFIGURED' : 'TURN_NOT_CONFIGURED', sessionId, TURN_ENABLED ? `urls=${TURN_URLS.length}` : 'using_stun_only');
    sessionRemoteConnectionRef.current.set(sessionId, remoteConnectionId);
    connection.onicecandidate = (event) => {
      if (!event.candidate) {
        return;
      }

      setSessionState(sessionId, 'ice_exchanging', 'ice_local_candidate');

      sendSignal({
        type: 'ice_candidate',
        sessionId,
        toConnectionId: remoteConnectionId,
        candidate: event.candidate.candidate,
        sdpMid: event.candidate.sdpMid,
        sdpMLineIndex: event.candidate.sdpMLineIndex
      });
    };
    connection.onconnectionstatechange = () => {
      setRtcState(connection.connectionState);
      touchSessionPanel(sessionId, {}, { peerConnectionState: connection.connectionState });
      if (connection.connectionState === 'connected') {
        setSessionState(sessionId, 'connected', 'peer_connected');
        rdTest('SESSION_STARTED', sessionId, 'peer_connection_connected');
        const panel = sessionPanelsRef.current[sessionId];
        if (panel?.role === 'host') {
          touchSessionPanel(sessionId, {}, {
            controlMode: 'control_unavailable',
            controlStatus: controlModeLabel('control_unavailable')
          });
          sendControlModeUpdate(sessionId, 'control_unavailable', 'Web host does not inject keyboard or mouse input.');
        }
        const remoteConnectionId = sessionRemoteConnectionRef.current.get(sessionId);
        if (remoteConnectionId) {
          sendSignal({ type: 'peer_connected', sessionId, toConnectionId: remoteConnectionId });
        }
      }
      if (connection.connectionState === 'failed' || connection.connectionState === 'disconnected') {
        setSessionState(sessionId, 'failed', 'peer_failed', 'Peer connection failed or disconnected');
        const remoteConnectionId = sessionRemoteConnectionRef.current.get(sessionId);
        if (remoteConnectionId) {
          sendSignal({ type: 'peer_failed', sessionId, toConnectionId: remoteConnectionId });
        }
      }
      if (connection.connectionState === 'closed') {
        if (sessionPanelsRef.current[sessionId]?.status === 'connected') {
          setSessionState(sessionId, 'ended', 'peer_closed');
        } else {
          setSessionState(sessionId, 'failed', 'peer_closed');
        }
      }
    };
    connection.oniceconnectionstatechange = () => {
      rdTest('ICE_STATE', sessionId, connection.iceConnectionState);
    };
    connection.ondatachannel = (event) => {
      dataChannelsRef.current.set(sessionId, event.channel);
      touchSessionPanel(sessionId, {}, { dataChannelState: event.channel.readyState });
      event.channel.onopen = () => {
        touchSessionPanel(sessionId, {}, { dataChannelState: 'open' });
        const panel = sessionPanelsRef.current[sessionId];
        if (panel?.role === 'host') {
          sendControlModeUpdate(sessionId, 'control_unavailable', 'Web host does not inject keyboard or mouse input.');
          sendClipboardStateUpdate(sessionId, false, 'Web host keeps clipboard sync off in this phase.');
          rdTest('CLIPBOARD_SYNC_OFF', sessionId, 'web_host_forced_off');
          setClipboardStatus(sessionId, {
            enabled: false,
            available: !!navigator.clipboard,
            reason: 'Web host keeps clipboard sync off in this phase.'
          });
        }
      };
      event.channel.onclose = () => touchSessionPanel(sessionId, {}, { dataChannelState: 'closed' });
      event.channel.onerror = () => touchSessionPanel(sessionId, {}, { dataChannelState: 'error' });
      event.channel.onmessage = (message) => {
        if (typeof message.data === 'string') {
          const control = parseControlChannelMessage(message.data);
          if (control?.kind === 'mode') {
            touchSessionPanel(control.sessionId, {}, {
              controlMode: control.mode,
              controlStatus: controlModeLabel(control.mode)
            });
            return;
          }
          if (control?.kind === 'input') {
            const panel = sessionPanelsRef.current[control.sessionId];
            if (panel?.role === 'host') {
              touchSessionPanel(control.sessionId, {}, { inputEventsReceived: panel.inputEventsReceived + 1 });
            }
            return;
          }
          if (control?.kind === 'clipboard_state') {
            const panel = sessionPanelsRef.current[control.sessionId];
            if (panel?.role !== 'viewer') {
              return;
            }
            rdTest(control.enabled ? 'CLIPBOARD_SYNC_ON' : 'CLIPBOARD_SYNC_OFF', control.sessionId, control.reason);
            setClipboardStatus(control.sessionId, {
              enabled: control.enabled,
              available: !!navigator.clipboard,
              reason: control.reason ?? (control.enabled ? 'Clipboard sync enabled' : 'Clipboard sync disabled'),
              lastEvent: control.reason
            });
            return;
          }
          if (control?.kind === 'clipboard_text') {
            applyIncomingClipboardText(control.sessionId, control.text, control.messageId, control.source).catch(() => undefined);
            return;
          }
        }
        setSignalLog((current) => [`data:${message.data}`, ...current].slice(0, 10));
      };
    };
    connection.ontrack = (event) => {
      const incomingStream = event.streams[0];
      if (incomingStream) {
        setRemoteStreams((current) => ({ ...current, [sessionId]: incomingStream }));
      }
    };

    peerConnectionsRef.current.set(sessionId, connection);
    return connection;
  }

  async function startViewerOffer(sessionId: string, targetConnectionId: string) {
    const connection = getOrCreatePeerConnection(sessionId, targetConnectionId);
    // Request incoming video from the host device
    connection.addTransceiver('video', { direction: 'recvonly' });
    const channel = connection.createDataChannel('relaydesk-control');
    dataChannelsRef.current.set(sessionId, channel);
    touchSessionPanel(sessionId, {}, { dataChannelState: channel.readyState });
    channel.onopen = () => {
      setStatus(`Session ${sessionId} control channel open.`);
      touchSessionPanel(sessionId, {}, { dataChannelState: 'open' });
    };
    channel.onclose = () => touchSessionPanel(sessionId, {}, { dataChannelState: 'closed' });
    channel.onerror = () => {
      setStatus(`Session ${sessionId} control channel error.`);
      touchSessionPanel(sessionId, {}, { dataChannelState: 'error', error: 'Data channel error' });
    };
    channel.onmessage = (message) => {
      if (typeof message.data === 'string') {
        const control = parseControlChannelMessage(message.data);
        if (control?.kind === 'mode') {
          touchSessionPanel(control.sessionId, {}, {
            controlMode: control.mode,
            controlStatus: controlModeLabel(control.mode)
          });
          return;
        }
        if (control?.kind === 'clipboard_state') {
          const panel = sessionPanelsRef.current[control.sessionId];
          if (panel?.role !== 'viewer') {
            return;
          }
          rdTest(control.enabled ? 'CLIPBOARD_SYNC_ON' : 'CLIPBOARD_SYNC_OFF', control.sessionId, control.reason);
          setClipboardStatus(control.sessionId, {
            enabled: control.enabled,
            available: !!navigator.clipboard,
            reason: control.reason ?? (control.enabled ? 'Clipboard sync enabled' : 'Clipboard sync disabled'),
            lastEvent: control.reason
          });
          return;
        }
        if (control?.kind === 'clipboard_text') {
          applyIncomingClipboardText(control.sessionId, control.text, control.messageId, control.source).catch(() => undefined);
          return;
        }
      }
      setSignalLog((current) => [`data:${message.data}`, ...current].slice(0, 10));
    };

    const offer = await connection.createOffer();
    await connection.setLocalDescription(offer);

    sendSignal({
      type: 'offer',
      sessionId,
      toConnectionId: targetConnectionId,
      sdp: offer.sdp
    });

    setSessionState(sessionId, 'offer_sent', 'offer_sent');
    setStatus(`Session ${sessionId} offer sent.`);
  }

  async function handleIncomingOffer(sessionId: string, fromConnectionId: string, sdp: string) {
    rdLog('capture', `handleIncomingOffer: ${sessionId} from ${fromConnectionId}`);
    let mediaHandle: CaptureHandle | null = null;
    try {
      mediaHandle = await captureRegistryRef.current.startCapture({
        deviceName: 'RelayDesk Web',
        sessionId
      });
      rdLog('capture', `Capture active for ${sessionId}: kind=${mediaHandle.sourceInfo.target?.kind ?? 'unknown'}`);
      mediaStreamsRef.current.set(sessionId, mediaHandle);
      setActiveStreamSources((current) => ({
        ...current,
        [sessionId]: mediaHandle!.sourceInfo
      }));
    } catch (err) {
      rdWarn('capture', `Web capture failed for ${sessionId}:`, err);
      // Non-fatal: keep session alive even if capture cannot start.
    }

    sessionRemoteConnectionRef.current.set(sessionId, fromConnectionId);
    const connection = getOrCreatePeerConnection(sessionId, fromConnectionId);

    if (mediaHandle) {
      for (const track of mediaHandle.stream.getTracks()) {
        connection.addTrack(track, mediaHandle.stream);
      }
    }

    await connection.setRemoteDescription({ type: 'offer', sdp });
    const answer = await connection.createAnswer();
    await connection.setLocalDescription(answer);

    sendSignal({
      type: 'answer',
      sessionId,
      toConnectionId: fromConnectionId,
      sdp: answer.sdp
    });

    setSessionState(sessionId, 'answer_received', 'answer_sent');
    setStatus(`Session ${sessionId} answer sent.`);
  }

  async function handleIncomingAnswer(sessionId: string, sdp: string) {
    const connection = peerConnectionsRef.current.get(sessionId);
    if (!connection) {
      return;
    }
    await connection.setRemoteDescription({ type: 'answer', sdp });
    setSessionState(sessionId, 'answer_received', 'answer_received');
    setStatus(`Session ${sessionId} answer received.`);
  }

  async function handleIncomingIce(
    sessionId: string,
    candidate: string,
    sdpMid?: string,
    sdpMLineIndex?: number
  ) {
    const connection = peerConnectionsRef.current.get(sessionId);
    if (!connection) {
      return;
    }
    await connection.addIceCandidate({
      candidate,
      sdpMid,
      sdpMLineIndex
    });
    setSessionState(sessionId, 'ice_exchanging', 'ice_applied');
  }

  async function requestSession() {
    if (!auth || !targetDeviceId) {
      addToast('info', 'Select a computer and sign in first');
      setStatus('Select a target device and sign in first.');
      return;
    }

    setConnecting(true);
    rdTest('SESSION_REQUESTED_LOCAL', undefined, `target=${targetDeviceId} viewOnly=${!requestControlOnConnect}`);
    const payload: SessionRequest = {
      targetDeviceId,
      requestedByClientType: 'web',
      requestedByConnectionId: connectionId || undefined,
      viewOnly: !requestControlOnConnect,
      clipboard: true,
      fileTransfer: false,
      note: 'Web viewer request'
    };

    try {
      const created = await requestJson<SessionRequestResponse>(`${BROKER_URL}/sessions/request`, {
        method: 'POST',
        headers: authHeaders(auth.token),
        body: JSON.stringify(payload)
      });

      if (created.session.targetConnectionId) {
        pendingTargetConnectionsRef.current.set(created.session.id, created.session.targetConnectionId);
      }

      setActiveSession(created.session.id);
      setClipboardStatus(created.session.id, {
        enabled: false,
        available: !!navigator.clipboard,
        reason: 'Waiting for host clipboard policy.'
      });
      touchSessionPanel(
        created.session.id,
        {
          requester: created.session.requestedByClientType,
          target: created.session.targetDeviceId,
          viewOnly: created.session.viewOnly,
          status: 'requested',
          role: 'viewer'
        },
        {
          controlMode: created.session.viewOnly ? 'view_only' : 'waiting_for_control_approval',
          controlStatus: created.session.viewOnly ? 'View only' : 'Waiting for control approval',
          lastSignalingEvent: 'session_requested'
        }
      );

      setStatus(`Session ${created.session.id} requested. Waiting for host approval.`);
      addToast('info', 'Connection request sent — waiting for approval from the other device');
    } catch (error) {
      setStatus((error as Error).message);
      addToast('error', `Could not connect — ${(error as Error).message}`);
    } finally {
      setConnecting(false);
    }
  }

  async function forceApproveLatestSession() {
    const latest = signalLog
      .map((line) => {
        try {
          return JSON.parse(line) as SignalingOutboundMessage;
        } catch {
          return null;
        }
      })
      .find((entry): entry is Extract<SignalingOutboundMessage, { type: 'session_requested' }> =>
        Boolean(entry && entry.type === 'session_requested')
      );

    if (!latest || !auth) {
      setStatus('No pending incoming session request found in this web client context.');
      return;
    }

    const response = await requestJson<SessionDecisionResponse>(`${BROKER_URL}/sessions/${latest.session.id}/decision`, {
      method: 'POST',
      headers: authHeaders(auth.token),
      body: JSON.stringify({ approved: true })
    });
    rdTest('SESSION_APPROVED_LOCAL', latest.session.id, 'web_dev_helper');
    touchSessionPanel(response.session.id, {}, { status: 'approved', lastSignalingEvent: 'approved_local' });
    setStatus(`Session ${response.session.id} approved.`);
  }

  async function endSession(state: 'ended' | 'cancelled') {
    if (!activeSessionId || !auth) {
      return;
    }

    setEndingSession(true);
    rdTest('SESSION_ENDED_LOCAL', activeSessionId, `requested_state=${state}`);
    try {
      const response = await requestJson<SessionEndResponse>(`${BROKER_URL}/sessions/${activeSessionId}/end`, {
        method: 'POST',
        headers: authHeaders(auth.token),
        body: JSON.stringify({
          state,
          reason: state === 'cancelled' ? 'Cancelled by web operator' : 'Ended by web operator'
        })
      });
      cleanupSession(response.session.id, response.session.state, `session_${state}`, '');
      addToast('info', state === 'ended' ? 'Session ended' : 'Session cancelled');
    } catch (error) {
      setStatus((error as Error).message);
      addToast('error', `Could not end the session — ${(error as Error).message}`);
    } finally {
      setEndingSession(false);
    }
  }

  return (
    <RootLayout>
      <SectionCard title="Start a session">
        <p style={{ marginTop: 0, color: '#475569' }}>
          Choose an available computer and send a connection request.
        </p>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr auto', gap: 10, marginBottom: 12 }}>
          <select
            value={targetDeviceId}
            onChange={(event) => setTargetDeviceId(event.target.value)}
            style={{ padding: 10, borderRadius: 10, border: '1px solid rgba(15,23,42,0.14)', background: '#fff', color: '#0f172a' }}
          >
            <option value="">Select a computer</option>
            {devices.map((device) => (
              <option key={device.id} value={device.id}>
                {device.name} ({device.online ? 'online' : 'offline'})
              </option>
            ))}
          </select>
          <LoadingButton
            loading={connecting}
            disabled={!targetDeviceId || !auth}
            onClick={requestSession}
            style={{ padding: '10px 14px', borderRadius: 10, border: 'none', background: '#0f766e', color: '#fff', fontWeight: 700 }}
          >
            Connect
          </LoadingButton>
        </div>
        <div style={{ marginBottom: 12, padding: '10px 12px', borderRadius: 10, background: '#f8fafc', border: '1px solid rgba(15,23,42,0.1)' }}>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#334155', fontSize: 14 }}>
            <input
              type="checkbox"
              checked={requestControlOnConnect}
              onChange={(event) => setRequestControlOnConnect(event.target.checked)}
            />
            Request keyboard and mouse control
          </label>
          <div style={{ marginTop: 6, color: '#64748b', fontSize: 13 }}>
            Off means View only.
          </div>
        </div>
        <div style={{ marginBottom: 12 }}>
          <button onClick={forceApproveLatestSession} style={{ padding: '10px 14px', borderRadius: 10, border: '1px solid rgba(15,23,42,0.18)', background: '#fff', color: '#0f172a' }}>Approve latest incoming (dev helper)</button>
        </div>
        <div style={{ marginBottom: 12, border: '1px solid rgba(15,23,42,0.12)', borderRadius: 12, padding: 12, background: '#f8fafc' }}>
          <div style={{ fontWeight: 700, marginBottom: 6, color: '#0f172a' }}>Screen sharing source</div>
          {captureRegistryRef.current.listProviders().map((provider) => {
            const isSelected = captureRegistryRef.current.selectProvider().sourceInfo.id === provider.id;
            const readinessLabel: Record<string, string> = {
              ready: 'Ready',
              needs_permission: 'Needs permission when starting',
              unavailable: 'Not available on this device/browser',
              not_implemented: 'Coming soon',
              active: 'Active'
            };
            return (
              <div key={provider.id} style={{ display: 'flex', justifyContent: 'space-between', gap: 8, fontSize: 13, color: '#334155', marginBottom: 4 }}>
                <span>
                  {provider.label}
                  {isSelected ? ' (default)' : ''}
                  {!provider.isRealCapture ? ' · Preview mode' : ''}
                </span>
                <span style={{ color: '#64748b' }}>{readinessLabel[provider.readiness] ?? provider.readiness}</span>
              </div>
            );
          })}
          {activeSessionId && activeStreamSources[activeSessionId] && (
            <div style={{ marginTop: 6, fontSize: 13, color: '#0f766e' }}>
              Active for this session: <strong>{activeStreamSources[activeSessionId].label}</strong>
            </div>
          )}
        </div>
        {sessionPanel?.status === 'connected' ? (
          <RemoteView
            stream={remoteStreams[activeSessionId ?? ''] ?? null}
            deviceName={devices.find((d) => d.id === sessionPanel.target)?.name ?? sessionPanel.target}
            onEnd={() => endSession('ended')}
            endingSession={endingSession}
            sourceInfo={activeStreamSources[activeSessionId ?? ''] ?? null}
            streamError={streamUnavailableBySession[activeSessionId ?? ''] ? 'Connected, but screen sharing is not available on this device.' : null}
            controlMode={sessionPanel.controlMode}
            controlEnabled={sessionPanel.controlMode === 'remote_control_allowed' && sessionPanel.dataChannelState === 'open'}
            onControlInput={(inputEvent) => {
              if (!activeSessionId) return;
              sendControlInput(activeSessionId, inputEvent);
            }}
          />
        ) : (
          <div style={{ height: 320, borderRadius: 12, border: '1px dashed rgba(15,23,42,0.25)', background: '#fff', display: 'grid', placeItems: 'center', color: '#64748b' }}>
            Remote screen preview will appear here
          </div>
        )}
        <p style={{ color: '#475569', marginBottom: 0 }}>{status}</p>
      </SectionCard>

      <SectionCard title="Session status">
        {!sessionPanel ? (
          <p style={{ marginTop: 0, color: '#475569' }}>No active session. Choose a computer above and click Connect to get started.</p>
        ) : (
          <div style={{ display: 'grid', gap: 10 }}>
            <div
              style={{
                display: 'inline-flex',
                width: 'fit-content',
                padding: '6px 12px',
                borderRadius: 999,
                background: toneForSessionState(sessionPanel.status).bg,
                color: toneForSessionState(sessionPanel.status).fg,
                fontWeight: 700
              }}
            >
              {toPlainSessionState(sessionPanel.status)}
            </div>
            <p style={{ margin: 0, color: '#475569', fontSize: 14 }}>Connected to: <strong>{sessionPanel.target}</strong></p>
            <p style={{ margin: 0, color: '#475569', fontSize: 14 }}>Control mode: <strong>{sessionPanel.controlStatus}</strong></p>
            <p style={{ margin: 0, color: '#475569', fontSize: 14 }}>
              Clipboard sync: <strong>{activeClipboardStatus?.enabled ? 'On (text)' : 'Off'}</strong>
            </p>
            {activeClipboardStatus?.reason && (
              <p style={{ margin: 0, color: '#64748b', fontSize: 13 }}>{activeClipboardStatus.reason}</p>
            )}
            {activeClipboardStatus?.lastEvent && (
              <p style={{ margin: 0, color: '#64748b', fontSize: 13 }}>Last clipboard event: {activeClipboardStatus.lastEvent}</p>
            )}
            <p style={{ margin: 0, color: '#64748b', fontSize: 13 }}>Input sent/received: {sessionPanel.inputEventsSent} / {sessionPanel.inputEventsReceived}</p>
            {sessionPanel.error && (
              <p style={{ margin: 0, color: '#b91c1c', fontSize: 14 }}>{sessionPanel.error}</p>
            )}
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
              <LoadingButton
                disabled={!activeSessionId || !activeClipboardStatus?.enabled}
                onClick={() => activeSessionId && syncClipboardNow(activeSessionId)}
                style={{ padding: '10px 14px', borderRadius: 10, border: '1px solid rgba(15,23,42,0.18)', background: '#fff', color: '#0f172a', fontWeight: 600 }}
              >
                Send my clipboard now
              </LoadingButton>
              <LoadingButton
                loading={endingSession}
                disabled={!activeSessionId || TERMINAL_SESSION_STATES.includes(sessionPanel.status)}
                onClick={() => endSession('cancelled')}
                style={{ padding: '10px 14px', borderRadius: 10, border: '1px solid rgba(15,23,42,0.18)', background: '#fff', color: '#0f172a', fontWeight: 600 }}
              >
                Cancel connection
              </LoadingButton>
              <LoadingButton
                loading={endingSession}
                disabled={!activeSessionId || sessionPanel.status !== 'connected'}
                onClick={() => endSession('ended')}
                style={{ padding: '10px 14px', borderRadius: 10, border: '1px solid rgba(185,28,28,0.3)', background: '#fff', color: '#b91c1c', fontWeight: 600 }}
              >
                End this session
              </LoadingButton>
            </div>
          </div>
        )}
        <h3 style={{ marginBottom: 8, marginTop: 16, fontSize: 15 }}>Session timeline</h3>
        {sessionTimeline.length === 0 ? (
          <p style={{ marginTop: 0, color: '#64748b', fontSize: 14 }}>No timeline entries yet.</p>
        ) : (
          <div style={{ display: 'grid', gap: 8, maxHeight: 240, overflow: 'auto' }}>
            {sessionTimeline.map((event) => (
              <div
                key={`${event.sessionId}-${event.seq}`}
                style={{
                  border: '1px solid rgba(15,23,42,0.1)',
                  borderRadius: 10,
                  padding: '8px 12px',
                  background: '#fff',
                  animation: 'relaydesk-fadein 0.2s ease'
                }}
              >
                <div style={{ display: 'flex', justifyContent: 'space-between', gap: 10, fontSize: 13 }}>
                  <strong>{toTimelineLabel(event.type)}</strong>
                  <span style={{ color: '#94a3b8' }}>{new Date(event.timestamp).toLocaleTimeString()}</span>
                </div>
                {event.message && <div style={{ marginTop: 3, color: '#64748b', fontSize: 13 }}>{event.message}</div>}
              </div>
            ))}
            <div ref={timelineEndRef} />
          </div>
        )}
        <details style={{ marginTop: 12 }}>
          <summary style={{ cursor: 'pointer', fontWeight: 600, color: '#64748b', fontSize: 14 }}>Troubleshooting details</summary>
          <div style={{ marginTop: 10, display: 'grid', gap: 6, color: '#475569', fontSize: 13 }}>
            <p style={{ margin: 0 }}><strong>Timeline sync:</strong> {sessionTimelineSync ? `${sessionTimelineSync.mode} — ${sessionTimelineSync.detail}` : 'idle'}{sessionTimelineSync?.hasMore ? ' · more history available' : ''}</p>
            <p style={{ margin: 0 }}><strong>Server address:</strong> {BROKER_URL}</p>
            <p style={{ margin: 0 }}><strong>TURN:</strong> {TURN_ENABLED ? `Enabled (${TURN_URLS.join(', ') || 'configured'})` : 'Disabled (STUN only)'}</p>
            <p style={{ margin: 0 }}><strong>Relay connection:</strong> {socketState}</p>
            <p style={{ margin: 0 }}><strong>Connection ID:</strong> {connectionId || 'not connected'}</p>
            <p style={{ margin: 0 }}><strong>Last internal event:</strong> {lastSignalingEvent}</p>
            <p style={{ margin: 0 }}><strong>Connection state:</strong> {sessionPanel?.peerConnectionState || 'n/a'}</p>
            <p style={{ margin: 0 }}><strong>Data channel:</strong> {sessionPanel?.dataChannelState || 'n/a'}</p>
            <p style={{ margin: 0 }}><strong>Control mode:</strong> {sessionPanel?.controlStatus || 'View only'}</p>
            <p style={{ margin: 0 }}><strong>Clipboard sync:</strong> {activeClipboardStatus?.enabled ? 'On (text)' : 'Off'}{activeClipboardStatus?.reason ? ` — ${activeClipboardStatus.reason}` : ''}</p>
            <p style={{ margin: 0 }}><strong>Input sent/received:</strong> {sessionPanel?.inputEventsSent ?? 0} / {sessionPanel?.inputEventsReceived ?? 0}</p>
            <pre style={{ marginTop: 8, maxHeight: 160, overflow: 'auto', fontSize: 11, color: '#94a3b8' }}>{signalLog.join('\n')}</pre>
          </div>
        </details>
      </SectionCard>
    </RootLayout>
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ToastProvider>
      <BrowserRouter>
        <Routes>
          <Route path="/" element={<Home />} />
          <Route path="/devices" element={<Devices />} />
          <Route path="/session" element={<SessionView />} />
        </Routes>
      </BrowserRouter>
    </ToastProvider>
  </React.StrictMode>
);
