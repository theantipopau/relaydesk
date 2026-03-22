import React from 'react';
import ReactDOM from 'react-dom/client';
import { invoke } from '@tauri-apps/api/core';
import {
  AppShell,
  SectionCard,
  ToggleRow,
  LoadingButton,
  ToastProvider,
  useToast,
  RemoteView,
  CaptureRegistry,
  DesktopNativeCaptureProvider,
  SyntheticCaptureProvider,
  InputControlRegistry,
  WindowsInputControlProvider
} from '@relaydesk/ui';
import type { CaptureSourceInfo, CaptureHandle, InputControlHandle } from '@relaydesk/ui';
import {
  CONTROL_PROTOCOL,
  CONTROL_PROTOCOL_VERSION,
  defaultRtcBootstrap,
  defaultSettings,
  parseControlChannelMessage,
  toWsUrl,
  type AppSettings,
  type AuthResponse,
  type ClipboardSyncOrigin,
  type ControlCapabilities,
  type ControlClipboardStateMessage,
  type ControlClipboardTextMessage,
  type ControlInputEvent,
  type ControlInputMessage,
  type ControlModeMessage,
  type DeviceHeartbeatRequest,
  type DeviceRecord,
  type DeviceRegistrationRequest,
  type DeviceRegistrationResponse,
  type LocalDeviceIdentity,
  type SessionDecisionResponse,
  type SessionEndResponse,
  type SessionRecord,
  type SessionRequest,
  type SessionRequestResponse,
  type SessionControlMode,
  type SessionState,
  type SessionTimelineEvent,
  type SessionTimelineResponse,
  type SignalingInboundMessage,
  type SignalingOutboundMessage,
  type UserRecord
} from '@relaydesk/shared';

declare const __RELAYDESK_APP_VERSION__: string;

const AUTH_STORAGE_KEY = 'relaydesk.dev.auth.v1';
const IDENTITY_STORAGE_KEY = 'relaydesk.device.identity.v1';
const ACTIVE_SESSION_STORAGE_KEY = 'relaydesk.desktop.activeSession.v1';
const TIMELINE_CURSOR_STORAGE_KEY = 'relaydesk.desktop.timelineCursor.v1';
const TERMINAL_SESSION_STATES: SessionState[] = ['rejected', 'failed', 'ended', 'cancelled'];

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

type WindowsDisplayInfo = {
  id: string;
  label: string;
  left: number;
  top: number;
  width: number;
  height: number;
  isPrimary: boolean;
};

type ClipboardSyncStatus = {
  enabled: boolean;
  available: boolean;
  reason: string;
  lastEvent?: string;
};

type QaSessionEvent = {
  ts: string;
  sessionId?: string;
  marker: string;
  detail?: string;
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
    const detail = await response.text();
    throw new Error(`Request failed (${response.status}): ${detail}`);
  }
  return (await response.json()) as T;
}

async function ensureLocalIdentity(): Promise<LocalDeviceIdentity> {
  const existing = localStorage.getItem(IDENTITY_STORAGE_KEY);
  if (existing) {
    return JSON.parse(existing) as LocalDeviceIdentity;
  }

  const cryptoApi = globalThis.crypto?.subtle;
  if (!cryptoApi) {
    throw new Error('WebCrypto is unavailable, cannot create local device identity.');
  }

  const generated = await cryptoApi.generateKey(
    {
      name: 'ECDSA',
      namedCurve: 'P-256'
    },
    true,
    ['sign', 'verify']
  );

  const publicJwk = (await cryptoApi.exportKey('jwk', generated.publicKey)) as JsonWebKey;
  const privateJwk = (await cryptoApi.exportKey('jwk', generated.privateKey)) as JsonWebKey;

  const identity: LocalDeviceIdentity = {
    keyId: crypto.randomUUID(),
    publicJwk,
    privateJwk,
    createdAt: new Date().toISOString()
  };

  // Development-only storage until OS keychain integration is implemented in Phase 3.
  localStorage.setItem(IDENTITY_STORAGE_KEY, JSON.stringify(identity));
  return identity;
}

function detectPlatform(): 'windows' | 'macos' | 'linux' | 'unknown' {
  const agent = navigator.userAgent.toLowerCase();
  if (agent.includes('win')) {
    return 'windows';
  }
  if (agent.includes('mac')) {
    return 'macos';
  }
  if (agent.includes('linux')) {
    return 'linux';
  }
  return 'unknown';
}

// Lightweight structured logger. All messages share a [RelayDesk:tag] prefix
// for easy filtering in DevTools (Filter box: "RelayDesk").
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

function App() {
  const [settings, setSettings] = React.useState<AppSettings>(defaultSettings);
  const [deviceName, setDeviceName] = React.useState('Unknown device');
  const [identity, setIdentity] = React.useState<LocalDeviceIdentity | null>(null);
  const [user, setUser] = React.useState<UserRecord | null>(null);
  const [accessToken, setAccessToken] = React.useState<string | null>(null);
  const [authEmail, setAuthEmail] = React.useState('');
  const [devices, setDevices] = React.useState<DeviceRecord[]>([]);
  const [windowsDisplays, setWindowsDisplays] = React.useState<WindowsDisplayInfo[]>([]);
  const [status, setStatus] = React.useState('Ready');
  const [connectionId, setConnectionId] = React.useState<string | null>(null);
  const [socketState, setSocketState] = React.useState<'disconnected' | 'connecting' | 'connected'>('disconnected');
  const [activeSection, setActiveSection] = React.useState<'home' | 'devices' | 'sessions' | 'settings'>('home');
  const [signalLog, setSignalLog] = React.useState<string[]>([]);
  const [incomingSessions, setIncomingSessions] = React.useState<SessionRecord[]>([]);
  const [rtcState, setRtcState] = React.useState('idle');
  const [sessionPanels, setSessionPanels] = React.useState<Record<string, SessionPanel>>({});
  const [activeSessionId, setActiveSessionId] = React.useState<string | null>(null);
  const [sessionTimelines, setSessionTimelines] = React.useState<Record<string, SessionTimelineEvent[]>>({});
  const [timelineSync, setTimelineSync] = React.useState<Record<string, TimelineSyncState>>({});
  const [lastHeartbeatAt, setLastHeartbeatAt] = React.useState<string>('never');
  const [lastSignalingEvent, setLastSignalingEvent] = React.useState<string>('none');

  // Loading states for async actions
  const [signingIn, setSigningIn] = React.useState(false);
  const [registering, setRegistering] = React.useState(false);
  const [connectingTo, setConnectingTo] = React.useState<string | null>(null);
  const [decidingSessionId, setDecidingSessionId] = React.useState<string | null>(null);
  const [endingActiveSession, setEndingActiveSession] = React.useState(false);
  const [qaOverlayEnabled, setQaOverlayEnabled] = React.useState(false);
  const [qaSessionEvents, setQaSessionEvents] = React.useState<QaSessionEvent[]>([]);

  const { addToast } = useToast();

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
  const [remoteStreams, setRemoteStreams] = React.useState<Record<string, MediaStream>>({});
  const mediaStreamsRef = React.useRef<Map<string, CaptureHandle>>(new Map());
  const [activeStreamSources, setActiveStreamSources] = React.useState<Record<string, CaptureSourceInfo>>({});
  const controlHandlesRef = React.useRef<Map<string, InputControlHandle>>(new Map());
  const [sessionControlApprovals, setSessionControlApprovals] = React.useState<Record<string, boolean>>({});
  const [sessionClipboardApprovals, setSessionClipboardApprovals] = React.useState<Record<string, boolean>>({});
  const [sessionClipboardStatus, setSessionClipboardStatus] = React.useState<Record<string, ClipboardSyncStatus>>({});
  const [requestControlByDefault, setRequestControlByDefault] = React.useState(false);
  // Ref tracking the latest activeSessionId so closures set up in effects (WS onmessage,
  // peer connection handlers) always read the current value even after re-renders.
  const activeSessionIdRef = React.useRef<string | null>(activeSessionId);
  activeSessionIdRef.current = activeSessionId;
  // Placeholder ref — assigned after reconcileHostControlMode is defined (below).
  // Lets peer connection event handlers always call the freshest closure.
  const reconcileHostControlModeRef = React.useRef<(sessionId: string) => Promise<void>>(
    async () => undefined
  );
  const reconcileHostClipboardSyncRef = React.useRef<(sessionId: string) => Promise<void>>(
    async () => undefined
  );
  // Provider priority: DesktopNative first (real Windows capture via WebView2 getDisplayMedia),
  // Synthetic is the always-available fallback.
  const captureRegistryRef = React.useRef(new CaptureRegistry([
    new DesktopNativeCaptureProvider(),
    new SyntheticCaptureProvider()
  ]));
  const inputControlRegistryRef = React.useRef(new InputControlRegistry([
    new WindowsInputControlProvider()
  ]));
  // Pre-acquired capture handles: set at session-acceptance time (user gesture),
  // consumed in handleIncomingOffer so getDisplayMedia() is always gesture-bound.
  const pendingCaptureRef = React.useRef<Map<string, CaptureHandle>>(new Map());
  const clipboardPollTimersRef = React.useRef<Map<string, number>>(new Map());
  const lastClipboardSentRef = React.useRef<Map<string, string>>(new Map());
  const lastClipboardAppliedRef = React.useRef<Map<string, { text: string; at: number }>>(new Map());
  const lastClipboardMessageIdRef = React.useRef<Map<string, string>>(new Map());
  const inputMarkerSentRef = React.useRef<Map<string, boolean>>(new Map());
  const brokerUrl = settings.brokerUrl || import.meta.env.VITE_BROKER_URL || defaultSettings.brokerUrl;

  const sessionPanel = activeSessionId ? sessionPanels[activeSessionId] : undefined;
  const sessionTimeline = activeSessionId ? sessionTimelines[activeSessionId] ?? [] : [];
  const sessionTimelineSync = activeSessionId ? timelineSync[activeSessionId] : undefined;
  const activeClipboardStatus = activeSessionId ? sessionClipboardStatus[activeSessionId] : undefined;

  function recordQaEvent(marker: string, sessionId?: string, detail?: string) {
    const prefix = sessionId ? `[session:${sessionId}]` : '[session:global]';
    rdLog('test', `${prefix} ${marker}${detail ? ` - ${detail}` : ''}`);
    setQaSessionEvents((current) => {
      const next: QaSessionEvent = {
        ts: new Date().toISOString(),
        sessionId,
        marker,
        detail
      };
      return [next, ...current].slice(0, 250);
    });
  }

  function dumpQaSessionEvents(sessionId: string, limit = 20): string {
    return qaSessionEvents
      .filter((event) => event.sessionId === sessionId)
      .slice(0, limit)
      .map((event) => `${event.ts} ${event.marker}${event.detail ? ` - ${event.detail}` : ''}`)
      .join('\n');
  }

  function applyDisplayBindingToSource(
    source: CaptureSourceInfo,
    display: WindowsDisplayInfo | null
  ): CaptureSourceInfo {
    if (!source.target) {
      return source;
    }
    if (!display) {
      return {
        ...source,
        target: {
          ...source.target,
          displayId: undefined,
          displayLabel: undefined
        },
        coordinateMapping:
          source.target.kind === 'display' ? 'display_matched_by_resolution' : source.coordinateMapping,
        controlHint:
          source.target.kind === 'display'
            ? 'RelayDesk will try to map control to the shared display. If multiple displays match, it falls back to the primary display.'
            : source.controlHint
      };
    }

    return {
      ...source,
      target: {
        ...source.target,
        displayId: display.id,
        displayLabel: display.label,
        width: display.width,
        height: display.height
      },
      coordinateMapping: 'exact_display',
      controlHint: `Control matched to ${display.label}.`
    };
  }

  function toPlainSessionState(state?: SessionState) {
    if (!state) {
      return 'No session started';
    }

    const labels: Record<SessionState, string> = {
      requested: 'Waiting for approval',
      approved: 'Approved, preparing connection',
      rejected: 'Request declined',
      offer_sent: 'Starting connection',
      answer_received: 'Connecting devices',
      ice_exchanging: 'Finalizing secure link',
      connected: 'Connected',
      failed: 'Connection failed',
      ended: 'Session ended',
      cancelled: 'Session cancelled'
    };

    return labels[state] ?? state;
  }

  function toneForSessionState(state?: SessionState) {
    if (!state) {
      return { fg: '#1d4ed8', bg: '#dbeafe' };
    }
    if (state === 'connected') {
      return { fg: '#065f46', bg: '#d1fae5' };
    }
    if (state === 'requested' || state === 'approved' || state === 'offer_sent' || state === 'answer_received' || state === 'ice_exchanging') {
      return { fg: '#92400e', bg: '#fef3c7' };
    }
    if (state === 'failed' || state === 'rejected' || state === 'cancelled') {
      return { fg: '#991b1b', bg: '#fee2e2' };
    }
    return { fg: '#334155', bg: '#e2e8f0' };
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

  function sessionStateGuidance(state?: SessionState): string {
    if (!state) return '';
    const guidance: Partial<Record<SessionState, string>> = {
      requested: 'Waiting for the other device to approve the connection. This may take a few seconds.',
      approved: 'Request approved — setting up your secure connection.',
      offer_sent: 'Negotiating the connection. Hang tight.',
      answer_received: 'Almost there — finalising the connection.',
      ice_exchanging: 'Finding the best route between devices.',
      connected: 'The session is active.',
      failed: 'The connection could not be completed. Check that the other device is online and try again.',
      rejected: 'The request was declined by the other device.',
      cancelled: 'This session was cancelled.',
      ended: 'This session has ended.'
    };
    return guidance[state] ?? '';
  }

  const UNAVAILABLE_CONTROL_CAPABILITIES: ControlCapabilities = {
    mouseMove: false,
    mouseDownUp: false,
    click: false,
    wheel: false,
    keyDownUp: false,
    mouseMoveCoalescing: false
  };

  function controlModeLabel(mode: SessionControlMode): string {
    const labels: Record<SessionControlMode, string> = {
      view_only: 'View only',
      remote_control_allowed: 'Remote control allowed',
      waiting_for_control_approval: 'Waiting for control approval',
      control_unavailable: 'Control unavailable on this device'
    };
    return labels[mode];
  }

  function desiredHostControlMode(sessionId: string): SessionControlMode {
    const panel = sessionPanelsRef.current[sessionId];
    if (!panel) return 'view_only';
    if (panel.viewOnly) return 'view_only';
    if (!settings.allowRemoteControl) return 'view_only';
    if (!sessionControlApprovals[sessionId]) return 'waiting_for_control_approval';

    const readiness = inputControlRegistryRef.current.getPreferredReadiness();
    if (readiness === 'control_available') return 'remote_control_allowed';
    return 'control_unavailable';
  }

  function controlCapabilitiesForSession(sessionId: string): ControlCapabilities {
    const handle = controlHandlesRef.current.get(sessionId);
    return handle ? handle.capabilities : UNAVAILABLE_CONTROL_CAPABILITIES;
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
      capabilities: controlCapabilitiesForSession(sessionId)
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
        available: true,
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

  async function readDesktopClipboardText(): Promise<string | null> {
    try {
      const result = await invoke<string | null>('read_clipboard_text');
      return typeof result === 'string' ? result : null;
    } catch (err) {
      rdWarn('clipboard', 'read_clipboard_text failed:', err);
      return null;
    }
  }

  async function writeDesktopClipboardText(text: string): Promise<boolean> {
    try {
      await invoke('write_clipboard_text', { text });
      return true;
    } catch (err) {
      rdWarn('clipboard', 'write_clipboard_text failed:', err);
      return false;
    }
  }

  function isClipboardSyncEnabledForSession(sessionId: string): boolean {
    const panel = sessionPanelsRef.current[sessionId];
    if (!panel || panel.status !== 'connected') {
      return false;
    }
    if (panel.role === 'host') {
      return settings.allowClipboardSync && !!sessionClipboardApprovals[sessionId];
    }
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

  function stopClipboardPolling(sessionId: string) {
    const timer = clipboardPollTimersRef.current.get(sessionId);
    if (timer !== undefined) {
      window.clearInterval(timer);
      clipboardPollTimersRef.current.delete(sessionId);
    }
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

  function startClipboardPolling(sessionId: string) {
    if (clipboardPollTimersRef.current.has(sessionId)) {
      return;
    }
    const interval = window.setInterval(async () => {
      if (!isClipboardSyncEnabledForSession(sessionId)) {
        return;
      }
      const text = await readDesktopClipboardText();
      if (typeof text !== 'string') {
        return;
      }
      const applied = lastClipboardAppliedRef.current.get(sessionId);
      if (applied && applied.text === text && Date.now() - applied.at < 4000) {
        return;
      }
      if (lastClipboardSentRef.current.get(sessionId) === text) {
        return;
      }
      const panel = sessionPanelsRef.current[sessionId];
      const source: ClipboardSyncOrigin = panel?.role === 'host' ? 'host' : 'viewer';
      await sendClipboardTextUpdate(sessionId, text, source);
    }, 750);
    clipboardPollTimersRef.current.set(sessionId, interval);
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
    const ok = await writeDesktopClipboardText(text);
    if (!ok) {
      setClipboardStatus(sessionId, {
        available: false,
        lastEvent: 'Clipboard write was blocked on this device'
      });
      setStatus('Clipboard update failed on this device. Check OS clipboard permissions or retry.');
      recordQaEvent('CLIPBOARD_APPLY_FAILED', sessionId, 'desktop_clipboard_write_blocked');
      return;
    }
    lastClipboardAppliedRef.current.set(sessionId, { text, at: Date.now() });
    setClipboardStatus(sessionId, {
      available: true,
      lastEvent: `Applied clipboard text from ${source}`
    });
    recordQaEvent('CLIPBOARD_TEXT_APPLIED', sessionId, `source=${source} len=${text.length}`);
  }

  async function syncClipboardNow(sessionId: string) {
    if (!isClipboardSyncEnabledForSession(sessionId)) {
      setClipboardStatus(sessionId, {
        lastEvent: 'Clipboard sync is currently off for this session'
      });
      return;
    }
    const text = await readDesktopClipboardText();
    if (typeof text !== 'string') {
      setClipboardStatus(sessionId, {
        lastEvent: 'No text clipboard content found to send'
      });
      return;
    }
    const panel = sessionPanelsRef.current[sessionId];
    const source: ClipboardSyncOrigin = panel?.role === 'host' ? 'host' : 'viewer';
    await sendClipboardTextUpdate(sessionId, text, source);
  }

  async function reconcileHostClipboardSync(sessionId: string) {
    const panel = sessionPanelsRef.current[sessionId];
    if (!panel || panel.role !== 'host') {
      return;
    }
    const enabled = panel.status === 'connected' && settings.allowClipboardSync && !!sessionClipboardApprovals[sessionId];
    const reason = !settings.allowClipboardSync
      ? 'Host disabled clipboard sync in Settings.'
      : !sessionClipboardApprovals[sessionId]
        ? 'Host has not enabled clipboard sync for this session.'
        : 'Clipboard sync is enabled (text only).';

    setClipboardStatus(sessionId, {
      enabled,
      available: true,
      reason
    });
    recordQaEvent(enabled ? 'CLIPBOARD_SYNC_ON' : 'CLIPBOARD_SYNC_OFF', sessionId, reason);
    sendClipboardStateUpdate(sessionId, enabled, reason);

    if (enabled) {
      startClipboardPolling(sessionId);
    } else {
      stopClipboardPolling(sessionId);
    }
  }

  function bindSessionToDisplay(sessionId: string, displayId: string) {
    const selectedDisplay = displayId
      ? windowsDisplays.find((display) => display.id === displayId) ?? null
      : null;

    setActiveStreamSources((current) => {
      const source = current[sessionId];
      if (!source) return current;
      return {
        ...current,
        [sessionId]: applyDisplayBindingToSource(source, selectedDisplay)
      };
    });

    const handle = controlHandlesRef.current.get(sessionId);
    if (handle) {
      handle.stop();
      controlHandlesRef.current.delete(sessionId);
    }
    window.setTimeout(() => {
      reconcileHostControlMode(sessionId).catch(() => undefined);
    }, 0);
  }

  async function reconcileHostControlMode(sessionId: string) {
    const panel = sessionPanelsRef.current[sessionId];
    if (!panel || panel.role !== 'host') {
      return;
    }
    let nextMode = desiredHostControlMode(sessionId);
    if (nextMode === 'remote_control_allowed' && !controlHandlesRef.current.get(sessionId)) {
      const handle = await inputControlRegistryRef.current.tryStartControl({
        sessionId,
        captureSource: activeStreamSources[sessionId] ?? null
      });
      if (handle) {
        controlHandlesRef.current.set(sessionId, handle);
      } else {
        nextMode = 'control_unavailable';
      }
    }
    if (nextMode !== 'remote_control_allowed') {
      const existingHandle = controlHandlesRef.current.get(sessionId);
      if (existingHandle) {
        existingHandle.stop();
        controlHandlesRef.current.delete(sessionId);
      }
    }
    const status = controlModeLabel(nextMode);
    if (panel.controlMode !== nextMode || panel.controlStatus !== status) {
      touchSessionPanel(sessionId, {}, {
        controlMode: nextMode,
        controlStatus: status
      });
    }
    const sourceHint = activeStreamSources[sessionId]?.controlHint;
    const reason = nextMode === 'control_unavailable'
      ? 'Native keyboard and mouse control is not available on this host.'
      : nextMode === 'waiting_for_control_approval'
        ? 'Host approval is required before keyboard and mouse input is accepted.'
        : sourceHint;
    if (nextMode === 'remote_control_allowed') {
      recordQaEvent('CONTROL_ENABLED', sessionId, reason);
    }
    if (nextMode === 'view_only' || nextMode === 'waiting_for_control_approval' || nextMode === 'control_unavailable') {
      recordQaEvent('CONTROL_DISABLED', sessionId, reason);
    }
    rdLog('control', `Session ${sessionId}: reconciled → ${nextMode}${sourceHint ? ` (${sourceHint})` : ''}`);
    sendControlModeUpdate(sessionId, nextMode, reason);
  }
  // Keep reconcileHostControlModeRef pointing to the freshest closure so peer
  // connection event handlers always dispatch control correctly.
  reconcileHostControlModeRef.current = reconcileHostControlMode;
  reconcileHostClipboardSyncRef.current = reconcileHostClipboardSync;

  function touchSessionPanel(
    sessionId: string,
    defaults: Partial<SessionPanel> = {},
    patch: Partial<SessionPanel> = {}
  ) {
    setSessionPanels((current) => {
      const existing = current[sessionId] ?? {
        sessionId,
        requester: defaults.requester ?? 'unknown',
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
      const parsed = JSON.parse(raw) as Record<string, number>;
      return parsed;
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

    return requestJson<SessionTimelineResponse>(`${brokerUrl}/sessions/${sessionId}/events?${params.toString()}`, {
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

  async function endSession(sessionId: string, state: 'ended' | 'cancelled') {
    if (!accessToken) {
      return;
    }

    setEndingActiveSession(true);
    recordQaEvent('SESSION_ENDED_LOCAL', sessionId, `requested_state=${state}`);
    try {
      const response = await requestJson<SessionEndResponse>(`${brokerUrl}/sessions/${sessionId}/end`, {
        method: 'POST',
        headers: authHeaders(accessToken),
        body: JSON.stringify({
          state,
          reason: state === 'cancelled' ? 'Cancelled by local operator' : 'Ended by local operator'
        })
      });
      cleanupSession(response.session.id, response.session.state, `session_${state}`, '');
      addToast('info', state === 'ended' ? 'Session ended' : 'Session cancelled');
    } catch (error) {
      setStatus((error as Error).message);
      addToast('error', `Could not end the session — ${(error as Error).message}`);
    } finally {
      setEndingActiveSession(false);
    }
  }

  function cleanupSession(sessionId: string, finalState: SessionState, event: string, error: string) {
    rdLog('session', `Cleanup ${sessionId}: state=${finalState} event=${event}${error ? ` error=${error}` : ''}`);
    recordQaEvent('SESSION_ENDED', sessionId, `state=${finalState} event=${event}${error ? ` err=${error}` : ''}`);
    const moveTimer = mouseMoveFlushTimersRef.current.get(sessionId);
    if (moveTimer !== undefined) {
      window.clearTimeout(moveTimer);
      mouseMoveFlushTimersRef.current.delete(sessionId);
    }
    pendingMouseMoveRef.current.delete(sessionId);

    // Release any pre-acquired capture stream that was never consumed.
    const staleCapture = pendingCaptureRef.current.get(sessionId);
    if (staleCapture) {
      staleCapture.stop();
      pendingCaptureRef.current.delete(sessionId);
    }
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
    stopClipboardPolling(sessionId);
    lastClipboardSentRef.current.delete(sessionId);
    lastClipboardAppliedRef.current.delete(sessionId);
    lastClipboardMessageIdRef.current.delete(sessionId);
    inputMarkerSentRef.current.delete(sessionId);

    const controlHandle = controlHandlesRef.current.get(sessionId);
    if (controlHandle) {
      controlHandle.stop();
      controlHandlesRef.current.delete(sessionId);
    }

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
    setSessionControlApprovals((current) => {
      const next = { ...current };
      delete next[sessionId];
      return next;
    });
    setSessionClipboardApprovals((current) => {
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
    timelineCursorRef.current = loadTimelineCursors();

    const saved = localStorage.getItem(AUTH_STORAGE_KEY);
    if (!saved) {
      return;
    }

    try {
      const parsed = JSON.parse(saved) as { token: string; user: UserRecord };
      setAccessToken(parsed.token);
      setUser(parsed.user);

      const savedSessionId = localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
      if (savedSessionId) {
        setActiveSession(savedSessionId);
      }
    } catch {
      localStorage.removeItem(AUTH_STORAGE_KEY);
    }
  }, []);

  React.useEffect(() => {
    sessionTimelinesRef.current = sessionTimelines;
  }, [sessionTimelines]);

  React.useEffect(() => {
    sessionPanelsRef.current = sessionPanels;
  }, [sessionPanels]);

  // Auto-scroll timeline to newest event
  React.useEffect(() => {
    if (sessionTimeline.length > 0) {
      timelineEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
  }, [sessionTimeline.length]);

  // Toast on meaningful session state transitions
  React.useEffect(() => {
    const current = sessionPanel?.status;
    const prev = prevSessionStatusRef.current;
    if (current && current !== prev) {
      if (current === 'connected') {
        addToast('success', 'Connected — your session is now active');
      } else if (current === 'failed') {
        addToast('error', 'Connection failed — check the other device is online and try again');
      } else if (current === 'rejected') {
        addToast('error', 'Connection request was declined by the other device');
      } else if (current === 'ended') {
        addToast('info', 'Session ended');
      } else if (current === 'cancelled') {
        addToast('info', 'Session cancelled');
      }
    }
    prevSessionStatusRef.current = current;
  }, [sessionPanel?.status]);

  React.useEffect(() => {
    Object.values(sessionPanels)
      .filter((panel) => panel.role === 'host' && panel.status === 'connected')
      .forEach((panel) => {
        reconcileHostControlMode(panel.sessionId).catch(() => undefined);
        reconcileHostClipboardSync(panel.sessionId).catch(() => undefined);
      });
  }, [sessionPanels, settings.allowRemoteControl, sessionControlApprovals, settings.allowClipboardSync, sessionClipboardApprovals]);

  React.useEffect(() => {
    Object.keys(activeStreamSources).forEach((sessionId) => {
      const panel = sessionPanelsRef.current[sessionId];
      if (panel?.role === 'host' && panel.status === 'connected') {
        reconcileHostControlMode(sessionId).catch(() => undefined);
      }
    });
  }, [activeStreamSources]);

  React.useEffect(() => {
    rdLog('startup', `RelayDesk desktop initializing (v${APP_VERSION})`);
    recordQaEvent('APP_START', undefined, `desktop version=${APP_VERSION}`);

    invoke<string>('get_device_name')
      .then((name) => {
        rdLog('startup', 'Device name:', name);
        setDeviceName(name);
        setSettings((current) => ({ ...current, deviceName: current.deviceName ?? name }));
      })
      .catch((err: unknown) => rdWarn('startup', 'get_device_name failed:', err));

    invoke<WindowsDisplayInfo[]>('list_windows_displays')
      .then((displays) => {
        if (Array.isArray(displays)) {
          rdLog('startup', `${displays.length} display(s) found:`, displays.map((d) => `${d.label} (${d.width}×${d.height}${d.isPrimary ? ' primary' : ''})`).join(', '));
          setWindowsDisplays(displays);
        }
      })
      .catch((err: unknown) => rdWarn('startup', 'list_windows_displays failed:', err));

    invoke<AppSettings>('load_settings')
      .then((loaded) => {
        const merged = { ...defaultSettings, ...loaded };
        if (!merged.brokerUrl) {
          merged.brokerUrl = import.meta.env.VITE_BROKER_URL || defaultSettings.brokerUrl;
        }
        rdLog('startup', 'Settings loaded. Broker:', merged.brokerUrl, 'Mode:', merged.mode);
        setSettings(merged);
      })
      .catch((err: unknown) => rdWarn('startup', 'load_settings failed:', err));

    ensureLocalIdentity().then(setIdentity).catch((error: Error) => setStatus(error.message));
  }, []);

  async function save(next: AppSettings) {
    setSettings(next);
    await invoke('save_settings', { settings: next });
  }

  async function signInDev() {
    setSigningIn(true);
    setStatus('Signing in...');
    try {
      const body = {
        email: authEmail || undefined,
        displayName: settings.displayName
      };
      const auth = await requestJson<AuthResponse>(`${brokerUrl}/auth/dev-signin`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body)
      });
      setAccessToken(auth.accessToken);
      setUser(auth.user);
      localStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify({ token: auth.accessToken, user: auth.user }));
      setStatus('Signed in.');
      addToast('success', `Signed in as ${auth.user.displayName}`);
    } catch (error) {
      setStatus((error as Error).message);
      addToast('error', 'Could not sign in — check your network and try again');
    } finally {
      setSigningIn(false);
    }
  }

  async function fetchDevices(token: string) {
    try {
      const next = await requestJson<DeviceRecord[]>(`${brokerUrl}/devices`, {
        headers: authHeaders(token)
      });
      setDevices(next);
    } catch (error) {
      setStatus((error as Error).message);
    }
  }

  async function registerDevice() {
    if (!accessToken || !identity) {
      addToast('info', 'Sign in first, then register this computer');
      setStatus('Sign in and generate identity first.');
      return;
    }

    setRegistering(true);
    const registration: DeviceRegistrationRequest = {
      name: settings.deviceName || deviceName,
      platform: detectPlatform(),
      mode: settings.mode,
      hostEnabled: settings.makeAvailableForRemoteAccess,
      publicKey: JSON.stringify(identity.publicJwk)
    };

    try {
      const created = await requestJson<DeviceRegistrationResponse>(`${brokerUrl}/devices/register`, {
        method: 'POST',
        headers: authHeaders(accessToken),
        body: JSON.stringify(registration)
      });

      const nextSettings = { ...settings, deviceId: created.device.id, deviceName: created.device.name };
      await save(nextSettings);
      setStatus(`Device registered (${created.device.id}).`);
      addToast('success', 'This computer is registered and ready');
      await fetchDevices(accessToken);
    } catch (error) {
      setStatus((error as Error).message);
      addToast('error', `Registration failed — ${(error as Error).message}`);
    } finally {
      setRegistering(false);
    }
  }

  React.useEffect(() => {
    if (!accessToken) {
      return;
    }

    fetchDevices(accessToken).catch(() => undefined);
    const id = window.setInterval(() => {
      fetchDevices(accessToken).catch(() => undefined);
    }, 15000);
    return () => window.clearInterval(id);
  }, [accessToken, brokerUrl]);

  React.useEffect(() => {
    if (!accessToken || !activeSessionId) {
      return;
    }
    loadTimelineEvents(activeSessionId, accessToken).catch(() => undefined);
  }, [accessToken, activeSessionId, brokerUrl]);

  React.useEffect(() => {
    if (!accessToken || !settings.deviceId) {
      return;
    }

    const shouldHeartbeat = settings.makeAvailableForRemoteAccess && (settings.mode === 'host' || settings.mode === 'hybrid');
    if (!shouldHeartbeat) {
      return;
    }

    const payload: DeviceHeartbeatRequest = {
      mode: settings.mode,
      hostEnabled: settings.makeAvailableForRemoteAccess
    };

    const sendHeartbeat = async () => {
      await requestJson<DeviceRecord>(`${brokerUrl}/devices/${settings.deviceId}/heartbeat`, {
        method: 'POST',
        headers: authHeaders(accessToken),
        body: JSON.stringify(payload)
      });
      setLastHeartbeatAt(new Date().toISOString());
    };

    sendHeartbeat().catch((error: Error) => setStatus(error.message));
    const id = window.setInterval(() => {
      sendHeartbeat().catch((error: Error) => setStatus(error.message));
    }, 30000);

    return () => window.clearInterval(id);
  }, [accessToken, settings.deviceId, settings.mode, settings.makeAvailableForRemoteAccess, brokerUrl]);

  React.useEffect(() => {
    if (!accessToken || !settings.deviceId) {
      setSocketState('disconnected');
      setConnectionId(null);
      return;
    }

    setSocketState('connecting');
    const wsUrl = `${toWsUrl(brokerUrl)}?token=${encodeURIComponent(accessToken)}&deviceId=${encodeURIComponent(
      settings.deviceId
    )}&clientType=desktop`;
    rdLog('ws', 'Connecting to signaling server:', wsUrl.replace(/token=[^&]+/, 'token=***'));
    const socket = new WebSocket(wsUrl);
    socketRef.current = socket;

    socket.onopen = () => {
      rdLog('ws', 'Signaling connected');
      setSocketState('connected');
      setStatus('Signaling connected.');
      setLastSignalingEvent('socket_open');
    };

    socket.onmessage = (event) => {
      try {
        const message = JSON.parse(event.data as string) as SignalingOutboundMessage;
        if (message.type === 'connected') {
          setConnectionId(message.connectionId);
          setLastSignalingEvent('connected');
        }

        if (message.type === 'session_requested') {
          rdLog('session', `Incoming request: ${message.session.id} from ${message.session.requestedByDeviceId ?? message.session.requestedByClientType} viewOnly=${message.session.viewOnly}`);
          recordQaEvent('SESSION_REQUESTED', message.session.id, `incoming from=${message.session.requestedByDeviceId ?? message.session.requestedByClientType}`);
          setActiveSession(message.session.id);
          setClipboardStatus(message.session.id, {
            enabled: false,
            available: true,
            reason: 'Clipboard sync is off until this host approves and enables it for the session.'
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
              controlMode: message.session.viewOnly ? 'view_only' : 'waiting_for_control_approval',
              controlStatus: message.session.viewOnly ? 'View only' : 'Waiting for control approval',
              lastSignalingEvent: 'session_requested'
            }
          );
          if (settings.requireApprovalForSessions) {
            setIncomingSessions((current) => {
              const already = current.some((item) => item.id === message.session.id);
              return already ? current : [message.session, ...current];
            });
            setStatus(`Incoming session ${message.session.id} awaiting approval.`);
          } else {
            decideSession(message.session.id, true).catch((error: Error) => setStatus(error.message));
          }
        }

        if (message.type === 'session_timeline') {
          appendTimelineEvent(message.event);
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
            cleanupSession(
              message.sessionId,
              'failed',
              'failed',
              message.reason ?? 'Session failed'
            );
          }
          if (message.state === 'ended' || message.state === 'cancelled') {
            cleanupSession(message.sessionId, message.state, `session_${message.state}`, message.reason ?? '');
          }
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

        setSignalLog((current) => [JSON.stringify(message), ...current].slice(0, 12));
      } catch {
        setSignalLog((current) => [`invalid message: ${String(event.data)}`, ...current].slice(0, 12));
      }
    };

    socket.onclose = () => {
      rdWarn('ws', 'Signaling socket closed');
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
    };

    socket.onerror = () => {
      rdError('ws', 'Signaling connection error');
      setSocketState('disconnected');
      setStatus('Signaling connection failed.');
      setLastSignalingEvent('socket_error');
    };

    return () => {
      peerConnectionsRef.current.forEach((connection) => connection.close());
      peerConnectionsRef.current.clear();
      socket.close();
      socketRef.current = null;
    };
  }, [accessToken, settings.deviceId, brokerUrl, settings.requireApprovalForSessions]);

  function sendSignal(message: SignalingInboundMessage | Record<string, unknown>) {
    const socket = socketRef.current;
    if (!socket || socket.readyState !== WebSocket.OPEN) {
      throw new Error('Signaling socket is not connected.');
    }
    socket.send(JSON.stringify(message));
  }

  function turnUrlsFromSettings(): string[] {
    return settings.turnUrls
      .split(/[\n,]/)
      .map((value) => value.trim())
      .filter((value) => value.length > 0);
  }

  function getOrCreatePeerConnection(sessionId: string, remoteConnectionId: string) {
    const existing = peerConnectionsRef.current.get(sessionId);
    if (existing) {
      return existing;
    }

    const turnUrls = turnUrlsFromSettings();
    const connection = new RTCPeerConnection(defaultRtcBootstrap({
      turnEnabled: settings.turnEnabled,
      turnUrls,
      turnUsername: settings.turnUsername,
      turnCredential: settings.turnCredential
    }));
    if (settings.turnEnabled) {
      recordQaEvent('TURN_CONFIGURED', sessionId, `urls=${turnUrls.length}`);
    } else {
      recordQaEvent('TURN_NOT_CONFIGURED', sessionId, 'using_stun_only');
    }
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
        recordQaEvent('SESSION_STARTED', sessionId, 'peer_connection_connected');
        reconcileHostControlModeRef.current(sessionId).catch(() => undefined);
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
      const state = connection.iceConnectionState;
      recordQaEvent('ICE_STATE', sessionId, state);
    };
    connection.ondatachannel = (event) => {
      dataChannelsRef.current.set(sessionId, event.channel);
      touchSessionPanel(sessionId, {}, { dataChannelState: event.channel.readyState });
      event.channel.onopen = () => {
        touchSessionPanel(sessionId, {}, { dataChannelState: 'open' });
        reconcileHostControlModeRef.current(sessionId).catch(() => undefined);
        reconcileHostClipboardSyncRef.current(sessionId).catch(() => undefined);
      };
      event.channel.onclose = () => {
        stopClipboardPolling(sessionId);
        touchSessionPanel(sessionId, {}, { dataChannelState: 'closed' });
      };
      event.channel.onerror = () => {
        stopClipboardPolling(sessionId);
        touchSessionPanel(sessionId, {}, { dataChannelState: 'error' });
      };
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
              if (!inputMarkerSentRef.current.get(control.sessionId)) {
                recordQaEvent('INPUT_INJECTED', control.sessionId, `first_input=${control.input.type}`);
                inputMarkerSentRef.current.set(control.sessionId, true);
              }
              if (panel.controlMode === 'remote_control_allowed') {
                const handle = controlHandlesRef.current.get(control.sessionId);
                if (handle && inputControlRegistryRef.current.canDispatchEvent(handle, control.input)) {
                  Promise.resolve(handle.dispatchEvent(control.input)).catch(() => undefined);
                }
              }
            }
            return;
          }
          if (control?.kind === 'clipboard_state') {
            const panel = sessionPanelsRef.current[control.sessionId];
            if (panel?.role !== 'viewer') {
              return;
            }
            setClipboardStatus(control.sessionId, {
              enabled: control.enabled,
              available: true,
              reason: control.reason ?? (control.enabled ? 'Clipboard sync enabled' : 'Clipboard sync disabled'),
              lastEvent: control.reason
            });
            if (control.enabled) {
              startClipboardPolling(control.sessionId);
            } else {
              stopClipboardPolling(control.sessionId);
            }
            return;
          }
          if (control?.kind === 'clipboard_text') {
            applyIncomingClipboardText(control.sessionId, control.text, control.messageId, control.source).catch(() => undefined);
            return;
          }
        }
        setSignalLog((current) => [`data:${message.data}`, ...current].slice(0, 12));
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
      reconcileHostClipboardSyncRef.current(sessionId).catch(() => undefined);
    };
    channel.onclose = () => {
      stopClipboardPolling(sessionId);
      touchSessionPanel(sessionId, {}, { dataChannelState: 'closed' });
    };
    channel.onerror = () => {
      stopClipboardPolling(sessionId);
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
          setClipboardStatus(control.sessionId, {
            enabled: control.enabled,
            available: true,
            reason: control.reason ?? (control.enabled ? 'Clipboard sync enabled' : 'Clipboard sync disabled'),
            lastEvent: control.reason
          });
          if (control.enabled) {
            startClipboardPolling(control.sessionId);
          } else {
            stopClipboardPolling(control.sessionId);
          }
          return;
        }
        if (control?.kind === 'clipboard_text') {
          applyIncomingClipboardText(control.sessionId, control.text, control.messageId, control.source).catch(() => undefined);
          return;
        }
      }
      setSignalLog((current) => [`data:${message.data}`, ...current].slice(0, 12));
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
    // Use the capture stream pre-acquired at session-acceptance time (gesture-bound).
    // If none exists (e.g. auto-accept flow), try to acquire now — synthetic
    // will be used if native capture cannot proceed without a user gesture.
    let mediaHandle: CaptureHandle | null = pendingCaptureRef.current.get(sessionId) ?? null;
    pendingCaptureRef.current.delete(sessionId);
    if (!mediaHandle) {
      try {
        mediaHandle = await captureRegistryRef.current.startCapture({
          deviceName,
          sessionId
        });
      } catch (err) {
        rdWarn('capture', `startCapture failed for ${sessionId}:`, err);
        setStatus(`Capture could not start for session ${sessionId}. Continuing without live video.`);
        recordQaEvent('CAPTURE_FAILED', sessionId, 'startCapture_exception_offer_path');
        // Non-fatal: session continues without video
      }
    }
    if (mediaHandle) {
      rdLog('capture', `Capture active for ${sessionId}: kind=${mediaHandle.sourceInfo.target?.kind ?? 'unknown'} mapping=${mediaHandle.sourceInfo.coordinateMapping ?? 'n/a'}`);
      if (!mediaHandle.sourceInfo.isRealCapture) {
        recordQaEvent('SYNTHETIC_FALLBACK', sessionId, 'offer_path_non_real_capture');
      }
      mediaStreamsRef.current.set(sessionId, mediaHandle);
      setActiveStreamSources((current) => ({
        ...current,
        [sessionId]: mediaHandle!.sourceInfo
      }));
      // If the user clicks "Stop sharing" in the Windows system tray, the track
      // ends externally. Treat it as a host-initiated session end.
      for (const track of mediaHandle.stream.getTracks()) {
        track.addEventListener('ended', () => {
          cleanupSession(sessionId, 'ended', 'capture_track_ended', 'Screen sharing stopped');
        }, { once: true });
      }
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

  async function decideSession(sessionId: string, approved: boolean) {
    rdLog('session', `Decision for ${sessionId}: ${approved ? 'approve' : 'reject'}`);
    recordQaEvent(approved ? 'SESSION_APPROVED_LOCAL' : 'SESSION_REJECTED_LOCAL', sessionId);
    if (!accessToken) {
      setStatus('Sign in first.');
      return;
    }

    setDecidingSessionId(sessionId);
    // Pre-acquire the capture stream while still in the user-gesture context
    // so getDisplayMedia() can show the OS screen picker before posting the
    // approval. handleIncomingOffer will consume this pre-acquired handle.
    if (approved) {
      try {
        const handle = await captureRegistryRef.current.startCapture({ deviceName, sessionId });
        rdLog('capture', `Pre-acquired capture for session ${sessionId}: kind=${handle.sourceInfo.target?.kind ?? 'unknown'} real=${handle.sourceInfo.isRealCapture}`);
        pendingCaptureRef.current.set(sessionId, handle);
        setActiveStreamSources((current) => ({ ...current, [sessionId]: handle.sourceInfo }));
        if (!handle.sourceInfo.isRealCapture) {
          addToast('info', 'Screen sharing is not available — sharing a test stream instead');
          rdWarn('capture', `Capture fell back to synthetic for session ${sessionId}`);
          recordQaEvent('SYNTHETIC_FALLBACK', sessionId, 'pre_acquire_non_real_capture');
        }
      } catch (err) {
        rdWarn('capture', `Pre-acquire capture failed for ${sessionId}:`, err);
        // Non-fatal — handleIncomingOffer will retry or fall back to synthetic
      }
    }
    try {
      const response = await requestJson<SessionDecisionResponse>(`${brokerUrl}/sessions/${sessionId}/decision`, {
        method: 'POST',
        headers: authHeaders(accessToken),
        body: JSON.stringify({
          approved,
          reason: approved ? undefined : 'Rejected by host operator'
        })
      });

      setIncomingSessions((current) => current.filter((item) => item.id !== sessionId));
      touchSessionPanel(sessionId, {}, { lastSignalingEvent: approved ? 'approved_local' : 'rejected_local' });
      if (approved) {
        setSessionControlApprovals((current) => ({ ...current, [sessionId]: false }));
        setSessionClipboardApprovals((current) => ({ ...current, [sessionId]: false }));
        setClipboardStatus(sessionId, {
          enabled: false,
          available: true,
          reason: 'Clipboard sync is off until the host enables it for this session.',
          lastEvent: undefined
        });
      }
      if (!approved) {
        cleanupSession(sessionId, 'rejected', 'rejected_local', 'Rejected by host operator');
      }
      setStatus(`Session ${response.session.id} ${approved ? 'approved' : 'rejected'}.`);
      addToast(approved ? 'success' : 'info', approved ? 'Access approved' : 'Access denied');
    } catch (error) {
      addToast('error', `Could not process request — ${(error as Error).message}`);
    } finally {
      setDecidingSessionId(null);
    }
  }

  async function requestSession(targetDeviceId: string) {
    if (!accessToken || !settings.deviceId) {
      addToast('info', 'Sign in and register this computer before connecting');
      setStatus('Sign in and register your device first.');
      return;
    }
    rdLog('session', `Requesting session to device: ${targetDeviceId} viewOnly=${!requestControlByDefault}`);
    recordQaEvent('SESSION_REQUESTED_LOCAL', undefined, `target=${targetDeviceId} viewOnly=${!requestControlByDefault}`);
    setConnectingTo(targetDeviceId);
    const payload: SessionRequest = {
      targetDeviceId,
      requestedByDeviceId: settings.deviceId,
      requestedByConnectionId: connectionId ?? undefined,
      requestedByClientType: 'desktop',
      viewOnly: !requestControlByDefault,
      clipboard: settings.allowClipboardSync,
      fileTransfer: settings.allowFileTransfer,
      note: 'Desktop viewer request'
    };

    try {
      const response = await requestJson<SessionRequestResponse>(`${brokerUrl}/sessions/request`, {
        method: 'POST',
        headers: authHeaders(accessToken),
        body: JSON.stringify(payload)
      });
      if (response.session.targetConnectionId) {
        pendingTargetConnectionsRef.current.set(response.session.id, response.session.targetConnectionId);
      }
      setActiveSession(response.session.id);
      setClipboardStatus(response.session.id, {
        enabled: false,
        available: true,
        reason: 'Waiting for host clipboard policy.'
      });
      touchSessionPanel(
        response.session.id,
        {
          requester: response.session.requestedByDeviceId ?? 'desktop-viewer',
          target: response.session.targetDeviceId,
          viewOnly: response.session.viewOnly,
          status: 'requested',
          role: 'viewer'
        },
        {
          controlMode: response.session.viewOnly ? 'view_only' : 'waiting_for_control_approval',
          controlStatus: response.session.viewOnly ? 'View only' : 'Waiting for control approval',
          lastSignalingEvent: 'session_requested'
        }
      );
      setStatus(`Session ${response.session.id} requested. Waiting for host approval.`);
      addToast('info', 'Connection request sent — waiting for approval from the other device');
      setActiveSection('sessions');
    } catch (error) {
      setStatus((error as Error).message);
      addToast('error', `Could not connect — ${(error as Error).message}`);
    } finally {
      setConnectingTo(null);
    }
  }

  const knownSessionIds = Object.keys(sessionPanels);
  const localDevice = devices.find((device) => device.id === settings.deviceId);
  const sessionTone = toneForSessionState(sessionPanel?.status);

  // Steps for the connection progress indicator
  const CONNECTION_STEPS = [
    { key: 'requested', label: 'Requested' },
    { key: 'connecting', label: 'Connecting' },
    { key: 'connected', label: 'Connected' }
  ] as const;

  function sessionStepIndex(state?: SessionState): number {
    if (!state) return -1;
    if (state === 'requested') return 0;
    if (['approved', 'offer_sent', 'answer_received', 'ice_exchanging'].includes(state)) return 1;
    if (state === 'connected') return 2;
    return -1; // terminal non-connected states
  }

  const activeStepIndex = sessionStepIndex(sessionPanel?.status);
  const isTerminalState = sessionPanel && TERMINAL_SESSION_STATES.includes(sessionPanel.status);

  const inputStyle: React.CSSProperties = {
    padding: 11,
    borderRadius: 10,
    border: '1px solid rgba(15,23,42,0.14)',
    background: '#ffffff',
    color: '#0f172a'
  };

  const primaryButton: React.CSSProperties = {
    padding: '11px 16px',
    borderRadius: 10,
    border: 'none',
    background: '#0f766e',
    color: '#ffffff',
    fontWeight: 600,
    cursor: 'pointer'
  };

  const secondaryButton: React.CSSProperties = {
    padding: '11px 16px',
    borderRadius: 10,
    border: '1px solid rgba(15,23,42,0.18)',
    background: '#ffffff',
    color: '#0f172a',
    fontWeight: 600,
    cursor: 'pointer'
  };

  return (
    <AppShell
      title="RelayDesk"
      sidebar={
        <div style={{ display: 'grid', gap: 14 }}>
          <div
            style={{
              borderRadius: 12,
              padding: 12,
              border: '1px solid rgba(15,23,42,0.1)',
              background: '#ffffff'
            }}
          >
            <div style={{ fontSize: 13, color: '#64748b' }}>Signed in as</div>
            <div style={{ fontWeight: 700 }}>{user?.displayName || 'Not signed in'}</div>
            <div style={{ marginTop: 4, fontSize: 12, color: '#64748b' }}>v{APP_VERSION}</div>
          </div>
          {([
            ['home', 'Home'],
            ['devices', 'Devices'],
            ['sessions', 'Sessions'],
            ['settings', 'Settings']
          ] as const).map(([value, label]) => (
            <button
              key={value}
              onClick={() => setActiveSection(value)}
              style={{
                textAlign: 'left',
                borderRadius: 10,
                border: activeSection === value ? '1px solid #0f766e' : '1px solid rgba(15,23,42,0.1)',
                background: activeSection === value ? '#ccfbf1' : '#ffffff',
                padding: '10px 12px',
                fontWeight: 700,
                color: '#0f172a',
                cursor: 'pointer'
              }}
            >
              {label}
            </button>
          ))}
          <div style={{ marginTop: 8, display: 'flex', alignItems: 'center', gap: 7 }}>
            <span
              style={{
                width: 8,
                height: 8,
                borderRadius: '50%',
                flexShrink: 0,
                background:
                  socketState === 'connected' ? '#16a34a'
                    : socketState === 'connecting' ? '#f59e0b'
                      : '#94a3b8',
                display: 'inline-block'
              }}
            />
            <span style={{ fontSize: 13, color: '#475569' }}>
              {socketState === 'connected'
                ? 'Connected to relay'
                : socketState === 'connecting'
                  ? 'Connecting...'
                  : 'Not connected'}
            </span>
          </div>
          <button
            onClick={() => setQaOverlayEnabled((current) => !current)}
            style={{
              textAlign: 'left',
              borderRadius: 10,
              border: qaOverlayEnabled ? '1px solid #0f766e' : '1px solid rgba(15,23,42,0.1)',
              background: qaOverlayEnabled ? '#ccfbf1' : '#ffffff',
              padding: '10px 12px',
              fontWeight: 700,
              color: '#0f172a',
              cursor: 'pointer'
            }}
          >
            QA overlay {qaOverlayEnabled ? 'on' : 'off'}
          </button>
        </div>
      }
    >
      {activeSection === 'home' && (
        <>
          <SectionCard title="This computer" description="An overview of this device and its current status.">
            <div style={{ display: 'grid', gridTemplateColumns: '1.2fr 1fr 1fr', gap: 12 }}>
              <div style={{ borderRadius: 12, background: '#ffffff', padding: 12, border: '1px solid rgba(15,23,42,0.1)' }}>
                <div style={{ fontSize: 13, color: '#64748b' }}>Computer name</div>
                <div style={{ fontSize: 22, fontWeight: 800 }}>{settings.deviceName || deviceName}</div>
                <div style={{ marginTop: 8, color: '#475569', fontSize: 14 }}>
                  {settings.deviceId ? 'Ready to send and receive connections.' : 'Not set up yet — register this computer below to get started.'}
                </div>
              </div>
              <div style={{ borderRadius: 12, background: '#ffffff', padding: 12, border: '1px solid rgba(15,23,42,0.1)' }}>
                <div style={{ fontSize: 13, color: '#64748b' }}>Remote access</div>
                <div style={{ fontSize: 22, fontWeight: 800 }}>{settings.makeAvailableForRemoteAccess ? 'On' : 'Off'}</div>
                <LoadingButton
                  onClick={() => {
                    const next = !settings.makeAvailableForRemoteAccess;
                    save({ ...settings, makeAvailableForRemoteAccess: next });
                    addToast(next ? 'success' : 'info', next ? 'Remote access is now on — others can request to connect' : 'Remote access turned off');
                  }}
                  style={{ ...primaryButton, marginTop: 10, width: '100%', background: settings.makeAvailableForRemoteAccess ? '#b91c1c' : '#0f766e' }}
                >
                  {settings.makeAvailableForRemoteAccess
                    ? 'Turn off remote access'
                    : 'Allow others to connect'}
                </LoadingButton>
              </div>
              <div style={{ borderRadius: 12, background: '#ffffff', padding: 12, border: '1px solid rgba(15,23,42,0.1)' }}>
                <div style={{ fontSize: 13, color: '#64748b' }}>Relay connection</div>
                <div style={{ fontSize: 22, fontWeight: 800 }}>
                  {localDevice?.online ? 'Online' : settings.deviceId ? 'Offline' : 'Not set up'}
                </div>
                <div style={{ marginTop: 8, color: '#475569', fontSize: 14 }}>
                  {connectionId ? 'Connected to relay' : 'Not connected to relay'}
                </div>
              </div>
            </div>
            <div style={{ marginTop: 14, display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              <LoadingButton loading={registering} onClick={registerDevice} style={primaryButton}>Register this computer</LoadingButton>
              <LoadingButton onClick={() => fetchDevices(accessToken || '')} disabled={!accessToken} style={secondaryButton}>Refresh</LoadingButton>
              <LoadingButton onClick={() => setActiveSection('sessions')} style={secondaryButton}>View sessions</LoadingButton>
            </div>
          </SectionCard>

          <SectionCard title="Current session" description="Manage any active or pending connection to this computer.">
            {!sessionPanel ? (
              <p style={{ marginTop: 0, color: '#475569' }}>No active session. Go to <strong>Devices</strong> to connect to another computer.</p>
            ) : (
              <div style={{ display: 'grid', gap: 10 }}>
                <div
                  style={{
                    display: 'inline-flex',
                    width: 'fit-content',
                    padding: '6px 12px',
                    borderRadius: 999,
                    background: sessionTone.bg,
                    color: sessionTone.fg,
                    fontWeight: 700
                  }}
                >
                  {toPlainSessionState(sessionPanel.status)}
                </div>
                {sessionStateGuidance(sessionPanel.status) && (
                  <div style={{ color: '#475569', fontSize: 14 }}>{sessionStateGuidance(sessionPanel.status)}</div>
                )}
                {sessionPanel.error && (
                  <div style={{ color: '#b91c1c', fontSize: 14 }}>{sessionPanel.error}</div>
                )}
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  <LoadingButton
                    loading={endingActiveSession}
                    onClick={() => activeSessionId && endSession(activeSessionId, 'cancelled')}
                    disabled={!activeSessionId || (sessionPanel ? TERMINAL_SESSION_STATES.includes(sessionPanel.status) : true)}
                    style={secondaryButton}
                  >
                    Cancel connection
                  </LoadingButton>
                  <LoadingButton
                    loading={endingActiveSession}
                    onClick={() => activeSessionId && endSession(activeSessionId, 'ended')}
                    disabled={!activeSessionId || sessionPanel.status !== 'connected'}
                    style={{ ...secondaryButton, color: '#b91c1c', borderColor: 'rgba(185,28,28,0.3)' }}
                  >
                    End this session
                  </LoadingButton>
                </div>
              </div>
            )}
          </SectionCard>
        </>
      )}

      {activeSection === 'devices' && (
        <>
          <SectionCard title="Available computers" description="Computers registered to your account. Click Connect to request access to another device.">
            <div style={{ marginBottom: 12, padding: '10px 12px', borderRadius: 10, background: '#f8fafc', border: '1px solid rgba(15,23,42,0.1)' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#334155', fontSize: 14 }}>
                <input
                  type="checkbox"
                  checked={requestControlByDefault}
                  onChange={(event) => setRequestControlByDefault(event.target.checked)}
                />
                Request keyboard and mouse control when connecting
              </label>
              <div style={{ marginTop: 6, color: '#64748b', fontSize: 13 }}>
                Leave this off for safer View only sessions.
              </div>
            </div>
            {devices.length === 0 ? (
              <div style={{ border: '1px dashed rgba(15,23,42,0.22)', borderRadius: 12, padding: 20, background: '#ffffff', textAlign: 'center' }}>
                <div style={{ fontWeight: 600, color: '#0f172a', marginBottom: 6 }}>No computers found</div>
                <div style={{ color: '#64748b', fontSize: 14 }}>Make sure this computer is registered, then click Refresh on the Home page.</div>
              </div>
            ) : (
              <div style={{ display: 'grid', gap: 10, gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))' }}>
                {devices.map((device) => {
                  const isThisDevice = device.id === settings.deviceId;
                  const canConnect = !isThisDevice && device.hostEnabled;
                  return (
                    <article
                      key={device.id}
                      style={{
                        border: '1px solid rgba(15,23,42,0.14)',
                        borderRadius: 14,
                        padding: 14,
                        background: '#ffffff',
                        display: 'grid',
                        gap: 8
                      }}
                    >
                      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}>
                        <strong>{device.name}{isThisDevice ? ' (this computer)' : ''}</strong>
                        <span
                          style={{
                            borderRadius: 999,
                            padding: '2px 8px',
                            fontSize: 12,
                            background: device.online ? '#dcfce7' : '#e2e8f0',
                            color: device.online ? '#166534' : '#475569'
                          }}
                        >
                          {device.online ? 'Online' : 'Offline'}
                        </span>
                      </div>
                      <div style={{ color: '#475569', fontSize: 13 }}>
                        Remote access is {device.hostEnabled ? 'on' : 'off'}
                      </div>
                      <div style={{ color: '#94a3b8', fontSize: 13 }}>
                        Last active {new Date(device.lastSeenAt).toLocaleString()}
                      </div>
                      <LoadingButton
                        loading={connectingTo === device.id}
                        onClick={() => requestSession(device.id)}
                        disabled={!canConnect || connectingTo !== null}
                        style={{ ...primaryButton, opacity: canConnect ? 1 : 0.5 }}
                      >
                        {canConnect ? 'Connect to this computer' : isThisDevice ? 'This is your computer' : 'Remote access is off'}
                      </LoadingButton>
                    </article>
                  );
                })}
              </div>
            )}
          </SectionCard>
        </>
      )}

      {activeSection === 'sessions' && (
        <>
          <SectionCard title="Pending approvals" description="Devices waiting for you to allow or deny access to this computer.">
            {incomingSessions.length === 0 ? (
              <div style={{ border: '1px dashed rgba(15,23,42,0.22)', borderRadius: 12, padding: 16, background: '#ffffff', color: '#64748b', textAlign: 'center' }}>
                No pending requests right now. Incoming requests will appear here.
              </div>
            ) : (
              <div style={{ display: 'grid', gap: 10 }}>
                {incomingSessions.map((session) => (
                  <div
                    key={session.id}
                    style={{
                      border: '2px solid #0f766e',
                      borderRadius: 12,
                      padding: 14,
                      background: '#f0fdfa',
                      animation: 'relaydesk-fadein 0.25s ease'
                    }}
                  >
                    <div style={{ fontWeight: 700 }}>Access request</div>
                    <div style={{ color: '#475569', marginTop: 4 }}>
                      A {session.requestedByClientType} is requesting access to this computer{session.requestedByDeviceId ? ` from device …${session.requestedByDeviceId.slice(-6)}` : ''}.
                    </div>
                    <div style={{ marginTop: 6, display: 'inline-flex', padding: '3px 10px', borderRadius: 999, background: session.viewOnly ? '#e2e8f0' : '#dbeafe', color: session.viewOnly ? '#334155' : '#1e3a8a', fontSize: 12, fontWeight: 700 }}>
                      {session.viewOnly ? 'View only request' : 'Keyboard and mouse control requested'}
                    </div>
                    <div style={{ marginTop: 10, display: 'flex', gap: 8 }}>
                      <LoadingButton
                        loading={decidingSessionId === session.id}
                        disabled={decidingSessionId !== null}
                        onClick={() => decideSession(session.id, true)}
                        style={primaryButton}
                      >
                        Allow access
                      </LoadingButton>
                      <LoadingButton
                        disabled={decidingSessionId !== null}
                        onClick={() => decideSession(session.id, false)}
                        style={secondaryButton}
                      >
                        Deny
                      </LoadingButton>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </SectionCard>

          <SectionCard title="Session activity" description="A record of your recent connection sessions.">
            {knownSessionIds.length === 0 ? (
              <p style={{ marginTop: 0, color: '#475569' }}>No sessions yet. Sessions will appear here once you connect to or receive connections from other computers.</p>
            ) : (
              <>
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
                  {knownSessionIds.map((sessionId, index) => {
                    const panel = sessionPanels[sessionId];
                    const tone = toneForSessionState(panel?.status);
                    return (
                      <button
                        key={sessionId}
                        onClick={() => setActiveSession(sessionId)}
                        style={{
                          ...secondaryButton,
                          borderRadius: 999,
                          background: activeSessionId === sessionId ? tone.bg : '#ffffff',
                          color: activeSessionId === sessionId ? tone.fg : '#0f172a'
                        }}
                      >
                        Session {index + 1} · {toPlainSessionState(panel?.status)}
                      </button>
                    );
                  })}
                </div>
                {!sessionPanel ? (
                  <p style={{ marginTop: 0, color: '#475569' }}>Select a session above to view its details.</p>
                ) : sessionPanel.status === 'connected' && sessionPanel.role === 'viewer' ? (
                  <>
                    <RemoteView
                      stream={remoteStreams[sessionPanel.sessionId] ?? null}
                      deviceName={devices.find((d) => d.id === sessionPanel.target)?.name ?? sessionPanel.target}
                      onEnd={() => endSession(sessionPanel.sessionId, 'ended')}
                      endingSession={endingActiveSession}
                      sourceInfo={activeStreamSources[sessionPanel.sessionId] ?? null}
                      controlMode={sessionPanel.controlMode}
                      controlEnabled={sessionPanel.controlMode === 'remote_control_allowed' && sessionPanel.dataChannelState === 'open'}
                      onControlInput={(inputEvent) => sendControlInput(sessionPanel.sessionId, inputEvent)}
                    />
                    <details style={{ marginTop: 12 }}>
                      <summary style={{ cursor: 'pointer', fontWeight: 600, color: '#64748b', fontSize: 14 }}>Session details</summary>
                      <div style={{ marginTop: 10, display: 'grid', gap: 6, color: '#475569', fontSize: 13 }}>
                        {sessionTimeline.length > 0 && (
                          <div style={{ display: 'grid', gap: 4 }}>
                            {sessionTimeline.slice(-5).map((event) => (
                              <div key={`${event.sessionId}-${event.seq}`} style={{ fontSize: 12, color: '#64748b' }}>
                                <strong>{toTimelineLabel(event.type)}</strong> · {new Date(event.timestamp).toLocaleTimeString()}
                              </div>
                            ))}
                          </div>
                        )}
                        <p style={{ margin: 0 }}><strong>Connection state:</strong> {sessionPanel.peerConnectionState}</p>
                        <p style={{ margin: 0 }}><strong>Control mode:</strong> {sessionPanel.controlStatus}</p>
                        <p style={{ margin: 0 }}><strong>Clipboard sync:</strong> {activeClipboardStatus?.enabled ? 'On (text)' : 'Off'}</p>
                        {activeClipboardStatus?.reason && <p style={{ margin: 0 }}><strong>Clipboard note:</strong> {activeClipboardStatus.reason}</p>}
                        {activeClipboardStatus?.lastEvent && <p style={{ margin: 0 }}><strong>Last clipboard event:</strong> {activeClipboardStatus.lastEvent}</p>}
                        <div>
                          <LoadingButton
                            onClick={() => syncClipboardNow(sessionPanel.sessionId)}
                            disabled={!activeClipboardStatus?.enabled}
                            style={{ padding: '6px 10px', borderRadius: 8, border: '1px solid rgba(15,23,42,0.18)', background: '#fff', color: '#0f172a', fontWeight: 600 }}
                          >
                            Send my clipboard now
                          </LoadingButton>
                        </div>
                        <p style={{ margin: 0 }}><strong>Input sent:</strong> {sessionPanel.inputEventsSent}</p>
                        <p style={{ margin: 0 }}><strong>Session ID:</strong> {sessionPanel.sessionId}</p>
                      </div>
                    </details>
                  </>
                ) : sessionPanel.status === 'connected' && sessionPanel.role === 'host' ? (
                  <div style={{ border: '1px solid rgba(15,118,110,0.25)', borderRadius: 12, padding: 18, background: '#f0fdfa', animation: 'relaydesk-fadein 0.3s ease' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                      <span style={{ width: 10, height: 10, borderRadius: '50%', background: '#16a34a', boxShadow: '0 0 0 3px rgba(22,163,74,0.2)', flexShrink: 0 }} />
                      <strong style={{ color: '#065f46' }}>Your screen is being shared</strong>
                    </div>
                    <p style={{ margin: '0 0 8px', color: '#047857', fontSize: 14 }}>
                      {devices.find((d) => d.id === sessionPanel.requester)?.name ?? sessionPanel.requester} is viewing this computer.
                    </p>
                    {activeStreamSources[sessionPanel.sessionId] && (
                      <div style={{ display: 'grid', gap: 6, marginBottom: 12 }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                          <span style={{
                            padding: '2px 10px', borderRadius: 999, fontSize: 12, fontWeight: 700,
                            background: activeStreamSources[sessionPanel.sessionId].isRealCapture ? '#d1fae5' : '#fef9c3',
                            color: activeStreamSources[sessionPanel.sessionId].isRealCapture ? '#065f46' : '#713f12'
                          }}>
                            {activeStreamSources[sessionPanel.sessionId].isRealCapture ? '● Live capture' : '⚠ Test stream'}
                          </span>
                          <span style={{ fontSize: 13, color: '#64748b' }}>{activeStreamSources[sessionPanel.sessionId].description}</span>
                        </div>
                        {activeStreamSources[sessionPanel.sessionId].coordinateMapping === 'primary_fallback' && (
                          <div style={{ fontSize: 12, color: '#64748b' }}>Control is limited to primary-display mapping for this session.</div>
                        )}
                        {activeStreamSources[sessionPanel.sessionId].coordinateMapping === 'display_matched_by_resolution' && (
                          <div style={{ fontSize: 12, color: '#64748b' }}>Controlling shared display using monitor resolution matching.</div>
                        )}
                        {activeStreamSources[sessionPanel.sessionId].coordinateMapping === 'exact_display' && (
                          <div style={{ fontSize: 12, color: '#166534' }}>Control matched to shared display.</div>
                        )}
                        {activeStreamSources[sessionPanel.sessionId].target?.kind === 'display' && windowsDisplays.length > 0 && (
                          <div style={{ display: 'grid', gap: 4, marginTop: 2 }}>
                            <label style={{ fontSize: 12, color: '#475569' }}>
                              Shared display mapping
                            </label>
                            <select
                              value={activeStreamSources[sessionPanel.sessionId].target?.displayId ?? ''}
                              onChange={(event) => bindSessionToDisplay(sessionPanel.sessionId, event.target.value)}
                              style={{
                                padding: '6px 10px',
                                borderRadius: 8,
                                border: '1px solid rgba(15,23,42,0.14)',
                                background: '#fff',
                                color: '#0f172a',
                                maxWidth: 260
                              }}
                            >
                              <option value="">Auto detect shared display</option>
                              {windowsDisplays.map((display) => (
                                <option key={display.id} value={display.id}>
                                  {display.label} ({display.width}x{display.height}){display.isPrimary ? ' · Primary' : ''}
                                </option>
                              ))}
                            </select>
                            <div style={{ fontSize: 12, color: '#64748b' }}>
                              {activeStreamSources[sessionPanel.sessionId].target?.displayLabel
                                ? `Sharing ${activeStreamSources[sessionPanel.sessionId].target?.displayLabel}`
                                : 'Sharing display (auto-detected)'}
                            </div>
                          </div>
                        )}
                      </div>
                    )}
                    <div style={{ display: 'grid', gap: 8, marginBottom: 12 }}>
                      <div style={{ display: 'inline-flex', width: 'fit-content', padding: '3px 10px', borderRadius: 999, background: sessionPanel.controlMode === 'remote_control_allowed' ? '#dbeafe' : '#e2e8f0', color: sessionPanel.controlMode === 'remote_control_allowed' ? '#1e3a8a' : '#334155', fontSize: 12, fontWeight: 700 }}>
                        {sessionPanel.controlStatus}
                      </div>
                      <div style={{ display: 'inline-flex', width: 'fit-content', padding: '3px 10px', borderRadius: 999, background: activeClipboardStatus?.enabled ? '#dcfce7' : '#e2e8f0', color: activeClipboardStatus?.enabled ? '#166534' : '#334155', fontSize: 12, fontWeight: 700 }}>
                        {activeClipboardStatus?.enabled ? 'Clipboard sync on (text)' : 'Clipboard sync off'}
                      </div>
                      {!sessionPanel.viewOnly ? (
                        <label style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#334155', fontSize: 14 }}>
                          <input
                            type="checkbox"
                            checked={!!sessionControlApprovals[sessionPanel.sessionId]}
                            disabled={!settings.allowRemoteControl}
                            onChange={(event) => {
                              const approved = event.target.checked;
                              setSessionControlApprovals((current) => ({
                                ...current,
                                [sessionPanel.sessionId]: approved
                              }));
                              window.setTimeout(() => {
                                reconcileHostControlMode(sessionPanel.sessionId).catch(() => undefined);
                              }, 0);
                            }}
                          />
                          Allow remote keyboard and mouse for this session
                        </label>
                      ) : (
                        <div style={{ fontSize: 13, color: '#64748b' }}>This viewer requested View only access.</div>
                      )}
                      <label style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#334155', fontSize: 14 }}>
                        <input
                          type="checkbox"
                          checked={!!sessionClipboardApprovals[sessionPanel.sessionId]}
                          disabled={!settings.allowClipboardSync}
                          onChange={(event) => {
                            const approved = event.target.checked;
                            setSessionClipboardApprovals((current) => ({
                              ...current,
                              [sessionPanel.sessionId]: approved
                            }));
                            window.setTimeout(() => {
                              reconcileHostClipboardSyncRef.current(sessionPanel.sessionId).catch(() => undefined);
                            }, 0);
                          }}
                        />
                        Allow clipboard sync for this session (text only)
                      </label>
                      {!settings.allowClipboardSync && (
                        <div style={{ fontSize: 12, color: '#b45309' }}>
                          Turn on "Share clipboard during sessions" in Settings before enabling clipboard sync here.
                        </div>
                      )}
                      {activeClipboardStatus?.reason && (
                        <div style={{ fontSize: 12, color: '#64748b' }}>
                          {activeClipboardStatus.reason}
                        </div>
                      )}
                      {activeClipboardStatus?.lastEvent && (
                        <div style={{ fontSize: 12, color: '#64748b' }}>
                          Last clipboard event: {activeClipboardStatus.lastEvent}
                        </div>
                      )}
                      {!settings.allowRemoteControl && !sessionPanel.viewOnly && (
                        <div style={{ fontSize: 12, color: '#b45309' }}>
                          Turn on "Allow remote control" in Settings before enabling control for this session.
                        </div>
                      )}
                    </div>
                    <LoadingButton
                      loading={endingActiveSession}
                      onClick={() => endSession(sessionPanel.sessionId, 'ended')}
                      style={{ padding: '8px 14px', borderRadius: 8, border: '1px solid rgba(185,28,28,0.3)', background: '#fff', color: '#b91c1c', fontWeight: 600 }}
                    >
                      End sharing
                    </LoadingButton>
                  </div>
                ) : (
                  <div style={{ display: 'grid', gap: 12 }}>
                    {/* Connection progress steps */}
                    {!isTerminalState && activeStepIndex >= 0 && (
                      <div style={{ display: 'flex', alignItems: 'center', gap: 0, marginBottom: 4 }}>
                        {CONNECTION_STEPS.map((step, index) => {
                          const isActive = index === activeStepIndex;
                          const isDone = index < activeStepIndex;
                          return (
                            <React.Fragment key={step.key}>
                              <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                                <div style={{
                                  width: 28, height: 28, borderRadius: '50%',
                                  background: isDone ? '#0f766e' : isActive ? '#ccfbf1' : '#e2e8f0',
                                  border: isActive ? '2px solid #0f766e' : isDone ? '2px solid #0f766e' : '2px solid #cbd5e1',
                                  display: 'grid', placeItems: 'center', fontSize: 13,
                                  color: isDone ? '#fff' : isActive ? '#0f766e' : '#94a3b8',
                                  transition: 'all 0.2s'
                                }}>
                                  {isDone ? '✓' : index + 1}
                                </div>
                                <div style={{ fontSize: 11, color: isActive ? '#0f766e' : isDone ? '#475569' : '#94a3b8', fontWeight: isActive ? 700 : 400, whiteSpace: 'nowrap' }}>
                                  {step.label}
                                </div>
                              </div>
                              {index < CONNECTION_STEPS.length - 1 && (
                                <div style={{ flex: 1, height: 2, background: index < activeStepIndex ? '#0f766e' : '#e2e8f0', marginBottom: 20, transition: 'background 0.2s' }} />
                              )}
                            </React.Fragment>
                          );
                        })}
                      </div>
                    )}
                    <div
                      style={{
                        display: 'inline-flex',
                        width: 'fit-content',
                        padding: '6px 12px',
                        borderRadius: 999,
                        background: sessionTone.bg,
                        color: sessionTone.fg,
                        fontWeight: 700
                      }}
                    >
                      {toPlainSessionState(sessionPanel.status)}
                    </div>
                    {sessionStateGuidance(sessionPanel.status) && (
                      <div style={{ color: '#475569', fontSize: 14 }}>{sessionStateGuidance(sessionPanel.status)}</div>
                    )}
                    {sessionPanel.error && <div style={{ color: '#b91c1c', fontSize: 14 }}>{sessionPanel.error}</div>}
                    {sessionTimeline.length === 0 ? (
                      <p style={{ marginTop: 0, color: '#64748b', fontSize: 14 }}>No timeline entries yet.</p>
                    ) : (
                      <div style={{ display: 'grid', gap: 6, maxHeight: 280, overflow: 'auto' }}>
                        {sessionTimeline.map((event) => (
                          <div
                            key={`${event.sessionId}-${event.seq}`}
                            style={{ border: '1px solid rgba(15,23,42,0.1)', borderRadius: 10, padding: '8px 12px', background: '#ffffff', animation: 'relaydesk-fadein 0.2s ease' }}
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
                    <details style={{ marginTop: 4 }}>
                      <summary style={{ cursor: 'pointer', fontWeight: 600, color: '#64748b', fontSize: 14 }}>Troubleshooting details</summary>
                      <div style={{ marginTop: 10, display: 'grid', gap: 6, color: '#475569', fontSize: 13 }}>
                        <p style={{ margin: 0 }}><strong>Timeline sync:</strong> {sessionTimelineSync ? `${sessionTimelineSync.mode} — ${sessionTimelineSync.detail}` : 'idle'}</p>
                        <p style={{ margin: 0 }}><strong>Connection state:</strong> {sessionPanel.peerConnectionState}</p>
                        <p style={{ margin: 0 }}><strong>Data channel:</strong> {sessionPanel.dataChannelState}</p>
                        <p style={{ margin: 0 }}><strong>Control mode:</strong> {sessionPanel.controlStatus}</p>
                        <p style={{ margin: 0 }}><strong>Clipboard sync:</strong> {activeClipboardStatus?.enabled ? 'On (text)' : 'Off'}{activeClipboardStatus?.reason ? ` — ${activeClipboardStatus.reason}` : ''}</p>
                        <p style={{ margin: 0 }}><strong>Input sent/received:</strong> {sessionPanel.inputEventsSent} / {sessionPanel.inputEventsReceived}</p>
                        <p style={{ margin: 0 }}><strong>Last internal event:</strong> {sessionPanel.lastSignalingEvent}</p>
                        <p style={{ margin: 0 }}><strong>Session ID:</strong> {sessionPanel.sessionId}</p>
                        <pre style={{ marginTop: 8, maxHeight: 150, overflow: 'auto', fontSize: 11, color: '#94a3b8' }}>{signalLog.join('\n')}</pre>
                      </div>
                    </details>
                  </div>
                )}
              </>
            )}
          </SectionCard>
        </>
      )}

      {activeSection === 'settings' && (
        <>
          <SectionCard title="Profile and sign in" description="Manage your name and sign in to your account.">
            <div style={{ display: 'grid', gridTemplateColumns: '2fr 2fr auto', gap: 10 }}>
              <input
                value={settings.displayName}
                onChange={(event) => save({ ...settings, displayName: event.target.value })}
                placeholder="Your name"
                style={inputStyle}
              />
              <input
                value={authEmail}
                onChange={(event) => setAuthEmail(event.target.value)}
                placeholder="Email address"
                style={inputStyle}
              />
              <LoadingButton loading={signingIn} onClick={signInDev} style={primaryButton}>Sign in</LoadingButton>
            </div>
            {user && (
              <div style={{ marginTop: 10, padding: '8px 12px', borderRadius: 10, background: '#f0fdf4', border: '1px solid #bbf7d0', color: '#166534', fontSize: 14 }}>
                Signed in as <strong>{user.displayName}</strong>
              </div>
            )}
            <div style={{ marginTop: 10, display: 'flex', gap: 8 }}>
              <LoadingButton loading={registering} onClick={registerDevice} style={secondaryButton}>Register this computer</LoadingButton>
              <button
                onClick={() => {
                  localStorage.removeItem(AUTH_STORAGE_KEY);
                  setUser(null);
                  setAccessToken(null);
                  setDevices([]);
                }}
                style={secondaryButton}
              >
                Sign out
              </button>
            </div>
          </SectionCard>

          <SectionCard title="Remote access preferences" description="Control what connections this computer allows.">
            <ToggleRow
              label="Allow this computer to be accessed remotely"
              description="When on, approved people can request a secure connection to this computer."
              checked={settings.makeAvailableForRemoteAccess}
              onChange={(checked) => save({ ...settings, makeAvailableForRemoteAccess: checked })}
            />
            <ToggleRow
              label="Ask before allowing each connection"
              description="You'll see a prompt for every incoming request. Recommended for personal devices."
              checked={settings.requireApprovalForSessions}
              onChange={(checked) => save({ ...settings, requireApprovalForSessions: checked })}
            />
            <ToggleRow
              label="Allow remote control"
              description="When on, approved sessions can request keyboard and mouse control. Off means view only."
              checked={settings.allowRemoteControl}
              onChange={(checked) => save({ ...settings, allowRemoteControl: checked })}
            />
            <ToggleRow
              label="Share clipboard during sessions"
              description="Text only. Off by default for safety; enable only when needed."
              checked={settings.allowClipboardSync}
              onChange={(checked) => save({ ...settings, allowClipboardSync: checked })}
            />
            <ToggleRow
              label="Allow file transfer"
              description="Let the other person send and receive files. Turn on only when needed."
              checked={settings.allowFileTransfer}
              onChange={(checked) => save({ ...settings, allowFileTransfer: checked })}
            />
          </SectionCard>

          <SectionCard title="Screen sharing" description="How this computer shares its screen when hosting a session.">
            {captureRegistryRef.current.listProviders().map((provider) => {
              const isSelected = captureRegistryRef.current.selectProvider().sourceInfo.id === provider.id;
              const readinessLabel: Record<string, string> = {
                ready: 'Ready',
                needs_permission: 'Ready — screen picker shown when you accept a session',
                unavailable: 'Not available on this device',
                not_implemented: 'Coming soon',
                active: 'Active'
              };
              const readinessDot: Record<string, string> = {
                ready: '#16a34a',
                needs_permission: '#f59e0b',
                unavailable: '#94a3b8',
                not_implemented: '#94a3b8',
                active: '#16a34a'
              };
              return (
                <div
                  key={provider.id}
                  style={{
                    display: 'grid',
                    gap: 4,
                    padding: '12px 14px',
                    borderRadius: 10,
                    border: isSelected ? '1px solid #0f766e' : '1px solid rgba(15,23,42,0.1)',
                    background: isSelected ? '#f0fdfa' : '#ffffff',
                    marginBottom: 8
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <span style={{ width: 8, height: 8, borderRadius: '50%', background: readinessDot[provider.readiness] ?? '#94a3b8', flexShrink: 0 }} />
                    <strong style={{ fontSize: 14 }}>{provider.label}</strong>
                    {isSelected && (
                      <span style={{ marginLeft: 'auto', fontSize: 12, fontWeight: 700, padding: '2px 8px', borderRadius: 999, background: '#ccfbf1', color: '#0f766e' }}>
                        Active source
                      </span>
                    )}
                    {!provider.isRealCapture && (
                      <span style={{ marginLeft: isSelected ? 0 : 'auto', fontSize: 12, padding: '2px 8px', borderRadius: 999, background: '#fef9c3', color: '#713f12' }}>
                        Preview mode
                      </span>
                    )}
                  </div>
                  <div style={{ fontSize: 13, color: '#64748b' }}>{provider.description}</div>
                  <div style={{ fontSize: 12, color: '#94a3b8' }}>{readinessLabel[provider.readiness] ?? provider.readiness}</div>
                </div>
              );
            })}
          </SectionCard>

          <SectionCard title="Remote control" description="How this computer handles keyboard and mouse control requests.">
            {inputControlRegistryRef.current.listProviders().map((provider) => {
              const readinessLabel: Record<string, string> = {
                view_only: 'View only',
                control_available: 'Ready for remote control',
                control_requires_permission: 'Requires permission before control can start',
                unavailable: 'Not available on this device',
                not_implemented: 'Architecture ready — native injection not implemented yet'
              };
              return (
                <div
                  key={provider.id}
                  style={{
                    display: 'grid',
                    gap: 4,
                    padding: '12px 14px',
                    borderRadius: 10,
                    border: '1px solid rgba(15,23,42,0.1)',
                    background: '#ffffff',
                    marginBottom: 8
                  }}
                >
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <strong style={{ fontSize: 14 }}>{provider.label}</strong>
                    <span style={{ marginLeft: 'auto', fontSize: 12, color: '#64748b' }}>
                      {readinessLabel[provider.readiness] ?? provider.readiness}
                    </span>
                  </div>
                  <div style={{ fontSize: 13, color: '#64748b' }}>{provider.description}</div>
                  <div style={{ fontSize: 12, color: '#94a3b8' }}>
                    Capabilities: {provider.capabilities.mouseMove ? 'mouse move' : 'no mouse move'}, {provider.capabilities.mouseDownUp ? 'mouse down/up' : 'no mouse down/up'}, {provider.capabilities.click ? 'click' : 'no click'}, {provider.capabilities.wheel ? 'wheel' : 'no wheel'}, {provider.capabilities.keyDownUp ? 'key down/up' : 'no key down/up'}
                  </div>
                </div>
              );
            })}
          </SectionCard>

          <SectionCard title="Advanced settings" description="Only change these if you know what you are doing.">
            <div style={{ display: 'grid', gap: 10 }}>
              <label style={{ display: 'grid', gap: 6 }}>
                <span style={{ color: '#475569' }}>Server address</span>
                <input
                  value={settings.brokerUrl}
                  onChange={(event) => save({ ...settings, brokerUrl: event.target.value })}
                  style={inputStyle}
                />
              </label>
              <label style={{ display: 'grid', gap: 6 }}>
                <span style={{ color: '#475569' }}>Role</span>
                <select value={settings.mode} onChange={(event) => save({ ...settings, mode: event.target.value as AppSettings['mode'] })} style={inputStyle}>
                  <option value="viewer">Connect to others only</option>
                  <option value="host">Accept connections only</option>
                  <option value="hybrid">Both directions</option>
                </select>
              </label>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, color: '#334155', fontSize: 14 }}>
                <input
                  type="checkbox"
                  checked={settings.turnEnabled}
                  onChange={(event) => save({ ...settings, turnEnabled: event.target.checked })}
                />
                Enable TURN relay fallback (recommended for cross-network reliability)
              </label>
              <label style={{ display: 'grid', gap: 6 }}>
                <span style={{ color: '#475569' }}>TURN URLs (comma or newline separated)</span>
                <textarea
                  value={settings.turnUrls}
                  onChange={(event) => save({ ...settings, turnUrls: event.target.value })}
                  placeholder="turn:your-turn-host:3478?transport=udp, turns:your-turn-host:443?transport=tcp"
                  style={{ ...inputStyle, minHeight: 72, resize: 'vertical' }}
                />
              </label>
              <label style={{ display: 'grid', gap: 6 }}>
                <span style={{ color: '#475569' }}>TURN username</span>
                <input
                  value={settings.turnUsername}
                  onChange={(event) => save({ ...settings, turnUsername: event.target.value })}
                  style={inputStyle}
                />
              </label>
              <label style={{ display: 'grid', gap: 6 }}>
                <span style={{ color: '#475569' }}>TURN credential</span>
                <input
                  type="password"
                  value={settings.turnCredential}
                  onChange={(event) => save({ ...settings, turnCredential: event.target.value })}
                  style={inputStyle}
                />
              </label>
              <details style={{ marginTop: 4 }}>
                <summary style={{ cursor: 'pointer', fontWeight: 600, color: '#64748b', fontSize: 14 }}>Troubleshooting details</summary>
                <div style={{ marginTop: 8, color: '#475569', display: 'grid', gap: 4, fontSize: 13 }}>
                  <p style={{ margin: 0 }}><strong>Relay connection:</strong> {socketState}</p>
                  <p style={{ margin: 0 }}><strong>Connection ID:</strong> {connectionId || 'Not connected'}</p>
                  <p style={{ margin: 0 }}><strong>Device ID:</strong> {settings.deviceId || 'Not registered'}</p>
                  <p style={{ margin: 0 }}><strong>TURN:</strong> {settings.turnEnabled ? `Enabled (${settings.turnUrls || 'no urls configured'})` : 'Disabled (STUN only)'}</p>
                  <p style={{ margin: 0 }}><strong>Last heartbeat:</strong> {lastHeartbeatAt}</p>
                  <p style={{ margin: 0 }}><strong>Last internal event:</strong> {lastSignalingEvent}</p>
                </div>
              </details>
            </div>
          </SectionCard>

          <SectionCard title="About" description="Build and version details for runtime QA and installer validation.">
            <div style={{ display: 'grid', gap: 6, color: '#475569', fontSize: 14 }}>
              <p style={{ margin: 0 }}><strong>App version:</strong> {APP_VERSION}</p>
              <p style={{ margin: 0 }}><strong>Platform:</strong> Desktop (Tauri)</p>
              <p style={{ margin: 0 }}><strong>Build mode:</strong> {import.meta.env.DEV ? 'Development' : 'Production'}</p>
            </div>
          </SectionCard>
        </>
      )}
      {qaOverlayEnabled && activeSection === 'sessions' && (
        <div
          style={{
            position: 'fixed',
            right: 16,
            bottom: 16,
            width: 430,
            maxWidth: 'calc(100vw - 24px)',
            maxHeight: '42vh',
            overflow: 'auto',
            zIndex: 60,
            borderRadius: 12,
            border: '1px solid rgba(15,23,42,0.18)',
            background: '#ffffff',
            boxShadow: '0 12px 30px rgba(15,23,42,0.12)',
            padding: 12
          }}
        >
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
            <strong style={{ color: '#0f172a' }}>QA session markers</strong>
            {activeSessionId && (
              <button
                onClick={() => {
                  const dump = dumpQaSessionEvents(activeSessionId, 40);
                  if (!dump) {
                    addToast('info', 'No QA markers recorded for this session yet');
                    return;
                  }
                  navigator.clipboard?.writeText(dump).then(
                    () => addToast('success', 'Copied QA marker dump to clipboard'),
                    () => addToast('error', 'Could not copy QA marker dump')
                  );
                }}
                style={{ padding: '4px 8px', borderRadius: 8, border: '1px solid rgba(15,23,42,0.18)', background: '#fff', color: '#0f172a' }}
              >
                Copy last 40
              </button>
            )}
          </div>
          <div style={{ fontSize: 12, color: '#64748b', marginBottom: 8 }}>
            Active session: {activeSessionId || 'none'}
          </div>
          <div style={{ display: 'grid', gap: 6, fontSize: 12 }}>
            {qaSessionEvents
              .filter((event) => !activeSessionId || event.sessionId === activeSessionId)
              .slice(0, 25)
              .map((event, index) => (
                <div key={`${event.ts}-${event.marker}-${index}`} style={{ border: '1px solid rgba(15,23,42,0.08)', borderRadius: 8, padding: '6px 8px' }}>
                  <div style={{ color: '#0f172a', fontWeight: 700 }}>{event.marker}</div>
                  <div style={{ color: '#64748b' }}>{event.sessionId || 'global'} · {new Date(event.ts).toLocaleTimeString()}</div>
                  {event.detail && <div style={{ color: '#334155' }}>{event.detail}</div>}
                </div>
              ))}
            {qaSessionEvents.length === 0 && (
              <div style={{ color: '#64748b' }}>No QA markers yet. Start a session to capture runtime checkpoints.</div>
            )}
          </div>
        </div>
      )}
    </AppShell >
  );
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ToastProvider>
      <App />
    </ToastProvider>
  </React.StrictMode>
);
