export type DeviceMode = 'viewer' | 'host' | 'hybrid';
export type Platform = 'windows' | 'macos' | 'linux' | 'web' | 'unknown';

export type SessionState =
  | 'requested'
  | 'approved'
  | 'rejected'
  | 'offer_sent'
  | 'answer_received'
  | 'ice_exchanging'
  | 'connected'
  | 'failed'
  | 'ended'
  | 'cancelled';

export type ClientType = 'desktop' | 'web';

export const SESSION_TIMELINE_EVENT_TYPES = [
  'session_requested',
  'session_approved',
  'session_rejected',
  'offer_sent',
  'offer_forwarded',
  'answer_sent',
  'answer_forwarded',
  'ice_candidate_sent',
  'ice_candidate_forwarded',
  'peer_connecting',
  'peer_connected',
  'peer_failed',
  'session_cancelled',
  'session_ended',
  'session_timeout'
] as const;

export type SessionTimelineEventType = (typeof SESSION_TIMELINE_EVENT_TYPES)[number];

export type SessionTimelineActor =
  | 'broker'
  | 'desktop_viewer'
  | 'desktop_host'
  | 'web_viewer'
  | 'system';

export interface ApiError {
  code: string;
  message: string;
}

export interface UserRecord {
  id: string;
  email?: string;
  displayName: string;
  createdAt: string;
}

export interface DeviceRecord {
  id: string;
  ownerUserId: string;
  name: string;
  platform: Platform;
  mode: DeviceMode;
  hostEnabled: boolean;
  online: boolean;
  lastSeenAt: string;
  publicKey?: string;
  labels?: string[];
}

export interface DeviceRegistrationRequest {
  name: string;
  platform: Platform;
  mode: DeviceMode;
  hostEnabled: boolean;
  publicKey: string;
}

export interface DeviceRegistrationResponse {
  device: DeviceRecord;
}

export interface DeviceHeartbeatRequest {
  mode: DeviceMode;
  hostEnabled: boolean;
}

export interface DevicePresenceEvent {
  type: 'device_presence';
  deviceId: string;
  online: boolean;
  hostEnabled: boolean;
  lastSeenAt: string;
}

export interface PairingLinkRequest {
  deviceId: string;
}

export interface PairingLinkResponse {
  device: DeviceRecord;
}

export interface SessionRequest {
  targetConnectionId?: string;
  targetDeviceId: string;
  requestedByDeviceId?: string;
  requestedByConnectionId?: string;
  requestedByClientType: ClientType;
  viewOnly: boolean;
  clipboard: boolean;
  fileTransfer: boolean;
  note?: string;
}

export interface SessionRecord {
  id: string;
  targetDeviceId: string;
  targetConnectionId?: string;
  requestedByDeviceId?: string;
  requestedByConnectionId?: string;
  requestedByClientType: ClientType;
  viewOnly: boolean;
  clipboard: boolean;
  fileTransfer: boolean;
  state: SessionState;
  createdAt: string;
  updatedAt: string;
}

export interface SessionRequestResponse {
  session: SessionRecord;
}

export interface SessionDecisionRequest {
  approved: boolean;
  reason?: string;
}

export interface SessionDecisionResponse {
  session: SessionRecord;
}

export interface SessionEndRequest {
  state: 'ended' | 'cancelled';
  reason?: string;
}

export interface SessionEndResponse {
  session: SessionRecord;
}

export interface SessionTimelineEvent {
  sessionId: string;
  seq: number;
  timestamp: string;
  type: SessionTimelineEventType;
  actor: SessionTimelineActor;
  message: string;
  metadata?: Record<string, string | number | boolean | null>;
}

export interface SessionTimelineQuery {
  afterSeq?: number;
  fromSeq?: number;
  toSeq?: number;
  limit?: number;
}

export interface SessionTimelineWindow {
  afterSeq?: number;
  fromSeq?: number;
  toSeq?: number;
  limit: number;
}

export interface SessionTimelineResponse {
  sessionId: string;
  window: SessionTimelineWindow;
  events: SessionTimelineEvent[];
  hasMore: boolean;
  nextAfterSeq?: number;
}

export interface SignInStartRequest {
  email?: string;
}

export interface SignInStartResponse {
  challengeId: string;
  methods: Array<'passkey' | 'magic_link' | 'sso_google' | 'sso_microsoft'>;
}

export interface DevSignInRequest {
  email?: string;
  displayName?: string;
}

export interface AuthResponse {
  accessToken: string;
  user: UserRecord;
  expiresAt: string;
}

export interface SignalingConnectedMessage {
  type: 'connected';
  connectionId: string;
  userId: string;
  deviceId?: string;
}

export interface SignalingSessionRequestedMessage {
  type: 'session_requested';
  session: SessionRecord;
}

export interface SignalingSessionStatusMessage {
  type: 'session_status';
  sessionId: string;
  state: SessionState;
  reason?: string;
}

export interface SignalingSessionTimelineMessage {
  type: 'session_timeline';
  event: SessionTimelineEvent;
}

export interface SignalOffer {
  type: 'offer';
  sessionId: string;
  fromConnectionId: string;
  toConnectionId: string;
  sdp: string;
}

export interface SignalAnswer {
  type: 'answer';
  sessionId: string;
  fromConnectionId: string;
  toConnectionId: string;
  sdp: string;
}

export interface SignalIceCandidate {
  type: 'ice_candidate';
  sessionId: string;
  fromConnectionId: string;
  toConnectionId: string;
  candidate: string;
  sdpMid?: string;
  sdpMLineIndex?: number;
}

export interface SignalError {
  type: 'error';
  code: string;
  message: string;
}

export interface SignalPing {
  type: 'ping';
}

export interface RtcBootstrap {
  iceServers: RTCIceServer[];
}

export interface TurnBootstrapOptions {
  turnEnabled: boolean;
  turnUrls?: string[];
  turnUsername?: string;
  turnCredential?: string;
}

export type SignalingInboundMessage =
  | SignalOffer
  | SignalAnswer
  | SignalIceCandidate
  | SignalPing;

export type SignalingOutboundMessage =
  | SignalingConnectedMessage
  | SignalingSessionRequestedMessage
  | SignalingSessionStatusMessage
  | SignalingSessionTimelineMessage
  | SignalOffer
  | SignalAnswer
  | SignalIceCandidate
  | SignalError
  | DevicePresenceEvent;

export type SessionControlMode =
  | 'view_only'
  | 'remote_control_allowed'
  | 'waiting_for_control_approval'
  | 'control_unavailable';

export interface ControlCapabilities {
  mouseMove: boolean;
  mouseDownUp: boolean;
  click: boolean;
  wheel: boolean;
  keyDownUp: boolean;
  mouseMoveCoalescing: boolean;
}

export interface ControlModifierState {
  alt: boolean;
  ctrl: boolean;
  meta: boolean;
  shift: boolean;
}

export interface MousePosition {
  xNorm: number;
  yNorm: number;
}

export interface ControlMouseMoveEvent {
  type: 'mouse_move';
  position: MousePosition;
  modifiers: ControlModifierState;
}

export interface ControlMouseButtonEvent {
  type: 'mouse_down' | 'mouse_up';
  button: number;
  position: MousePosition;
  modifiers: ControlModifierState;
}

export interface ControlClickEvent {
  type: 'click';
  button: number;
  position: MousePosition;
  modifiers: ControlModifierState;
}

export interface ControlWheelEvent {
  type: 'wheel';
  position: MousePosition;
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  modifiers: ControlModifierState;
}

export interface ControlKeyEvent {
  type: 'key_down' | 'key_up';
  code: string;
  key: string;
  repeat: boolean;
  modifiers: ControlModifierState;
}

export type ControlInputEvent =
  | ControlMouseMoveEvent
  | ControlMouseButtonEvent
  | ControlClickEvent
  | ControlWheelEvent
  | ControlKeyEvent;

export const CONTROL_PROTOCOL = 'relaydesk-control';
export const CONTROL_PROTOCOL_VERSION = 1;

export interface ControlModeMessage {
  protocol: typeof CONTROL_PROTOCOL;
  version: typeof CONTROL_PROTOCOL_VERSION;
  kind: 'mode';
  sessionId: string;
  mode: SessionControlMode;
  reason?: string;
  capabilities: ControlCapabilities;
}

export interface ControlInputMessage {
  protocol: typeof CONTROL_PROTOCOL;
  version: typeof CONTROL_PROTOCOL_VERSION;
  kind: 'input';
  sessionId: string;
  input: ControlInputEvent;
}

export interface ControlHeartbeatMessage {
  protocol: typeof CONTROL_PROTOCOL;
  version: typeof CONTROL_PROTOCOL_VERSION;
  kind: 'heartbeat';
  sessionId: string;
  timestamp: number;
}

export type ClipboardSyncOrigin = 'host' | 'viewer';

export interface ControlClipboardStateMessage {
  protocol: typeof CONTROL_PROTOCOL;
  version: typeof CONTROL_PROTOCOL_VERSION;
  kind: 'clipboard_state';
  sessionId: string;
  enabled: boolean;
  source: ClipboardSyncOrigin;
  reason?: string;
}

export interface ControlClipboardTextMessage {
  protocol: typeof CONTROL_PROTOCOL;
  version: typeof CONTROL_PROTOCOL_VERSION;
  kind: 'clipboard_text';
  sessionId: string;
  text: string;
  source: ClipboardSyncOrigin;
  messageId: string;
  sentAt: number;
}

export type ControlChannelMessage =
  | ControlModeMessage
  | ControlInputMessage
  | ControlHeartbeatMessage
  | ControlClipboardStateMessage
  | ControlClipboardTextMessage;

export function isControlChannelMessage(value: unknown): value is ControlChannelMessage {
  if (!value || typeof value !== 'object') return false;
  const candidate = value as Partial<ControlChannelMessage> & { protocol?: unknown; version?: unknown; kind?: unknown };
  if (candidate.protocol !== CONTROL_PROTOCOL) return false;
  if (candidate.version !== CONTROL_PROTOCOL_VERSION) return false;
  return (
    candidate.kind === 'mode'
    || candidate.kind === 'input'
    || candidate.kind === 'heartbeat'
    || candidate.kind === 'clipboard_state'
    || candidate.kind === 'clipboard_text'
  );
}

export function parseControlChannelMessage(raw: string): ControlChannelMessage | null {
  try {
    const parsed = JSON.parse(raw) as unknown;
    return isControlChannelMessage(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export interface LocalDeviceIdentity {
  keyId: string;
  publicJwk: JsonWebKey;
  privateJwk: JsonWebKey;
  createdAt: string;
}

export interface AppSettings {
  displayName: string;
  deviceId?: string;
  deviceName?: string;
  mode: DeviceMode;
  makeAvailableForRemoteAccess: boolean;
  requireApprovalForSessions: boolean;
  allowRemoteControl: boolean;
  allowClipboardSync: boolean;
  allowFileTransfer: boolean;
  brokerUrl: string;
  turnEnabled: boolean;
  turnUrls: string;
  turnUsername: string;
  turnCredential: string;
}

export const defaultSettings: AppSettings = {
  displayName: 'RelayDesk User',
  mode: 'viewer',
  makeAvailableForRemoteAccess: false,
  requireApprovalForSessions: true,
  allowRemoteControl: false,
  allowClipboardSync: false,
  allowFileTransfer: false,
  brokerUrl: 'http://localhost:8787',
  turnEnabled: false,
  turnUrls: '',
  turnUsername: '',
  turnCredential: ''
};

export function toWsUrl(brokerUrl: string): string {
  if (brokerUrl.startsWith('https://')) {
    return brokerUrl.replace('https://', 'wss://') + '/ws';
  }
  return brokerUrl.replace('http://', 'ws://') + '/ws';
}

export function defaultRtcBootstrap(options?: TurnBootstrapOptions): RtcBootstrap {
  const iceServers: RTCIceServer[] = [{ urls: ['stun:stun.l.google.com:19302'] }];

  if (options?.turnEnabled) {
    const urls = (options.turnUrls ?? []).map((value) => value.trim()).filter((value) => value.length > 0);
    if (urls.length > 0) {
      const turnServer: RTCIceServer = {
        urls
      };
      if (options.turnUsername?.trim()) {
        turnServer.username = options.turnUsername.trim();
      }
      if (options.turnCredential?.trim()) {
        turnServer.credential = options.turnCredential.trim();
      }
      iceServers.push(turnServer);
    }
  }

  return {
    iceServers
  };
}
