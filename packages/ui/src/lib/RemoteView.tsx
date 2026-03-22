import React from 'react';
import type { CaptureSourceInfo } from './capture/CaptureProvider';
import type { ControlInputEvent, SessionControlMode } from './control/InputControlProvider';

interface RemoteViewProps {
    /** The incoming MediaStream from the remote peer. Null while the stream is
     *  establishing — a spinner is shown in that case. */
    stream: MediaStream | null;
    /** Display name of the remote device. */
    deviceName: string;
    /** Called when the user clicks "End session". */
    onEnd: () => void;
    /** True while the end-session request is in flight. */
    endingSession?: boolean;
    /** Set when the stream failed to start. Shows a fallback message. */
    streamError?: string | null;
    /**
     * Metadata about the capture source being rendered. When provided,
     * a label is shown in the top bar so the user knows whether they are
     * seeing a real screen or a test stream.
     */
    sourceInfo?: CaptureSourceInfo | null;
    /** Session control mode sent by the host. */
    controlMode?: SessionControlMode;
    /** True when this viewer should capture and send keyboard/mouse input. */
    controlEnabled?: boolean;
    /** Optional callback to send typed control events over RTC data channel. */
    onControlInput?: (event: ControlInputEvent) => void;
}

const CONTROL_MODE_TEXT: Record<SessionControlMode, string> = {
    view_only: 'View only',
    remote_control_allowed: 'Remote control allowed',
    waiting_for_control_approval: 'Waiting for control approval',
    control_unavailable: 'Control unavailable on this device'
};

function clamp01(value: number): number {
    if (Number.isNaN(value)) return 0;
    if (value < 0) return 0;
    if (value > 1) return 1;
    return value;
}

function mouseModifiers(event: React.MouseEvent): ControlInputEvent['modifiers'] {
    return {
        alt: event.altKey,
        ctrl: event.ctrlKey,
        meta: event.metaKey,
        shift: event.shiftKey
    };
}

function wheelModifiers(event: React.WheelEvent): ControlInputEvent['modifiers'] {
    return {
        alt: event.altKey,
        ctrl: event.ctrlKey,
        meta: event.metaKey,
        shift: event.shiftKey
    };
}

function keyModifiers(event: React.KeyboardEvent): ControlInputEvent['modifiers'] {
    return {
        alt: event.altKey,
        ctrl: event.ctrlKey,
        meta: event.metaKey,
        shift: event.shiftKey
    };
}

/**
 * Full-bleed remote session view.
 *
 * Layout:
 *   ┌──────────────────────────────────────────────────────────┐
 *   │ ● Device name          Connected │ End session           │  ← top bar
 *   ├──────────────────────────────────────────────────────────┤
 *   │                                                          │
 *   │            <video> or spinner or error message           │  ← media area
 *   │                                                          │
 *   └──────────────────────────────────────────────────────────┘
 */
export function RemoteView({
    stream,
    deviceName,
    onEnd,
    endingSession = false,
    streamError,
    sourceInfo,
    controlMode = 'view_only',
    controlEnabled = false,
    onControlInput
}: RemoteViewProps) {
    const videoRef = React.useRef<HTMLVideoElement>(null);
    const [showUnavailableFallback, setShowUnavailableFallback] = React.useState(false);
    const [hasInputFocus, setHasInputFocus] = React.useState(false);
    const [scaleMode, setScaleMode] = React.useState<'fit' | 'actual'>('fit');
    const [elapsedMs, setElapsedMs] = React.useState(0);
    const connectedAtRef = React.useRef<number>(Date.now());
    const lastMouseSendTsRef = React.useRef(0);

    const elapsedLabel = React.useMemo(() => {
        const totalSeconds = Math.floor(elapsedMs / 1000);
        const hours = Math.floor(totalSeconds / 3600);
        const minutes = Math.floor((totalSeconds % 3600) / 60);
        const seconds = totalSeconds % 60;
        const hh = String(hours).padStart(2, '0');
        const mm = String(minutes).padStart(2, '0');
        const ss = String(seconds).padStart(2, '0');
        return `${hh}:${mm}:${ss}`;
    }, [elapsedMs]);

    React.useEffect(() => {
        const video = videoRef.current;
        if (!video) return;
        if (stream) {
            video.srcObject = stream;
            video.play().catch(() => undefined);
        } else {
            video.srcObject = null;
        }
    }, [stream]);

    React.useEffect(() => {
        if (stream || streamError) {
            setShowUnavailableFallback(false);
            return;
        }
        const timeout = window.setTimeout(() => {
            setShowUnavailableFallback(true);
        }, 4500);
        return () => window.clearTimeout(timeout);
    }, [stream, streamError]);

    React.useEffect(() => {
        if (!controlEnabled) {
            setHasInputFocus(false);
        }
    }, [controlEnabled]);

    React.useEffect(() => {
        const id = window.setInterval(() => {
            setElapsedMs(Date.now() - connectedAtRef.current);
        }, 1000);
        return () => window.clearInterval(id);
    }, []);

    const maybeSendControlEvent = React.useCallback(
        (event: ControlInputEvent) => {
            if (!controlEnabled || !onControlInput) return;
            onControlInput(event);
        },
        [controlEnabled, onControlInput]
    );

    function toMousePosition(event: React.MouseEvent | React.WheelEvent) {
        const bounds = event.currentTarget.getBoundingClientRect();
        const x = bounds.width > 0 ? (event.clientX - bounds.left) / bounds.width : 0;
        const y = bounds.height > 0 ? (event.clientY - bounds.top) / bounds.height : 0;
        return { xNorm: clamp01(x), yNorm: clamp01(y) };
    }

    return (
        <div
            style={{
                display: 'flex',
                flexDirection: 'column',
                borderRadius: 14,
                overflow: 'hidden',
                background: '#020617',
                border: '1px solid rgba(255,255,255,0.06)',
                animation: 'relaydesk-fadein 0.3s ease'
            }}
        >
            {/* ── Top bar ── */}
            <div
                style={{
                    display: 'flex',
                    alignItems: 'center',
                    gap: 10,
                    padding: '10px 16px',
                    background: 'rgba(15,23,42,0.96)',
                    borderBottom: '1px solid rgba(255,255,255,0.06)',
                    flexShrink: 0
                }}
            >
                <span
                    style={{
                        width: 8,
                        height: 8,
                        borderRadius: '50%',
                        background: '#16a34a',
                        flexShrink: 0,
                        boxShadow: '0 0 0 3px rgba(22,163,74,0.25)'
                    }}
                />
                <span style={{ color: '#f1f5f9', fontWeight: 700, fontSize: 14, flex: 1 }}>
                    {deviceName}
                </span>
                <span
                    style={{
                        padding: '3px 10px',
                        borderRadius: 999,
                        background: 'rgba(148,163,184,0.22)',
                        color: '#e2e8f0',
                        fontSize: 12,
                        fontWeight: 700,
                        flexShrink: 0
                    }}
                >
                    {elapsedLabel}
                </span>
                <span
                    style={{
                        padding: '3px 10px',
                        borderRadius: 999,
                        background: '#d1fae5',
                        color: '#065f46',
                        fontSize: 12,
                        fontWeight: 700,
                        flexShrink: 0
                    }}
                >
                    Connected
                </span>
                {sourceInfo && !sourceInfo.isRealCapture && (
                    <span
                        style={{
                            padding: '3px 10px',
                            borderRadius: 999,
                            background: '#fef9c3',
                            color: '#713f12',
                            fontSize: 12,
                            fontWeight: 600,
                            flexShrink: 0
                        }}
                        title={sourceInfo.description}
                    >
                        {sourceInfo.label}
                    </span>
                )}
                {sourceInfo?.target?.displayLabel && (
                    <span
                        style={{
                            padding: '3px 10px',
                            borderRadius: 999,
                            background: 'rgba(20,184,166,0.2)',
                            color: '#99f6e4',
                            fontSize: 12,
                            fontWeight: 700,
                            flexShrink: 0
                        }}
                    >
                        Sharing {sourceInfo.target.displayLabel}
                    </span>
                )}
                {sourceInfo?.coordinateMapping && sourceInfo.coordinateMapping !== 'not_applicable' && (
                    <span
                        style={{
                            padding: '3px 10px',
                            borderRadius: 999,
                            background:
                                sourceInfo.coordinateMapping === 'exact_display'
                                    ? 'rgba(22,163,74,0.2)'
                                    : 'rgba(148,163,184,0.2)',
                            color:
                                sourceInfo.coordinateMapping === 'exact_display'
                                    ? '#86efac'
                                    : '#cbd5e1',
                            fontSize: 12,
                            fontWeight: 700,
                            flexShrink: 0
                        }}
                    >
                        {sourceInfo.coordinateMapping === 'exact_display'
                            ? 'Exact mapping'
                            : sourceInfo.coordinateMapping === 'primary_fallback'
                                ? 'Fallback mapping'
                                : 'Matched mapping'}
                    </span>
                )}
                <span
                    style={{
                        padding: '3px 10px',
                        borderRadius: 999,
                        background: controlMode === 'remote_control_allowed' ? '#dbeafe' : '#e2e8f0',
                        color: controlMode === 'remote_control_allowed' ? '#1e3a8a' : '#334155',
                        fontSize: 12,
                        fontWeight: 700,
                        flexShrink: 0
                    }}
                >
                    {CONTROL_MODE_TEXT[controlMode]}
                </span>
                <button
                    onClick={() => setScaleMode((current) => (current === 'fit' ? 'actual' : 'fit'))}
                    style={{
                        padding: '6px 10px',
                        borderRadius: 8,
                        border: '1px solid rgba(148,163,184,0.45)',
                        background: 'rgba(15,23,42,0.55)',
                        color: '#e2e8f0',
                        fontSize: 12,
                        fontWeight: 600,
                        flexShrink: 0
                    }}
                >
                    {scaleMode === 'fit' ? 'Actual size' : 'Fit to window'}
                </button>
                <button
                    onClick={onEnd}
                    disabled={endingSession}
                    style={{
                        padding: '6px 14px',
                        borderRadius: 8,
                        border: '1px solid rgba(239,68,68,0.35)',
                        background: 'rgba(239,68,68,0.1)',
                        color: '#fca5a5',
                        fontSize: 13,
                        fontWeight: 600,
                        flexShrink: 0
                    }}
                >
                    {endingSession ? 'Ending\u2026' : 'End session'}
                </button>
            </div>

            {/* ── Media area ── */}
            <div
                style={{
                    minHeight: 400,
                    display: 'grid',
                    placeItems: 'center',
                    background: '#020617',
                    overflow: scaleMode === 'actual' ? 'auto' : 'hidden'
                }}
                tabIndex={controlEnabled ? 0 : -1}
                onFocus={() => setHasInputFocus(true)}
                onBlur={() => setHasInputFocus(false)}
                onMouseMove={(event) => {
                    if (!controlEnabled) return;
                    const now = Date.now();
                    if (now - lastMouseSendTsRef.current < 16) return;
                    lastMouseSendTsRef.current = now;
                    maybeSendControlEvent({
                        type: 'mouse_move',
                        position: toMousePosition(event),
                        modifiers: mouseModifiers(event)
                    });
                }}
                onMouseDown={(event) => {
                    if (!controlEnabled) return;
                    event.currentTarget.focus();
                    maybeSendControlEvent({
                        type: 'mouse_down',
                        button: event.button,
                        position: toMousePosition(event),
                        modifiers: mouseModifiers(event)
                    });
                }}
                onMouseUp={(event) => {
                    if (!controlEnabled) return;
                    maybeSendControlEvent({
                        type: 'mouse_up',
                        button: event.button,
                        position: toMousePosition(event),
                        modifiers: mouseModifiers(event)
                    });
                }}
                onClick={(event) => {
                    if (!controlEnabled) return;
                    event.currentTarget.focus();
                    maybeSendControlEvent({
                        type: 'click',
                        button: event.button,
                        position: toMousePosition(event),
                        modifiers: mouseModifiers(event)
                    });
                }}
                onWheel={(event) => {
                    if (!controlEnabled) return;
                    maybeSendControlEvent({
                        type: 'wheel',
                        position: toMousePosition(event),
                        deltaX: event.deltaX,
                        deltaY: event.deltaY,
                        deltaMode: event.deltaMode,
                        modifiers: wheelModifiers(event)
                    });
                }}
                onKeyDown={(event) => {
                    if (!controlEnabled || !hasInputFocus) return;
                    event.preventDefault();
                    maybeSendControlEvent({
                        type: 'key_down',
                        code: event.code,
                        key: event.key,
                        repeat: event.repeat,
                        modifiers: keyModifiers(event)
                    });
                }}
                onKeyUp={(event) => {
                    if (!controlEnabled || !hasInputFocus) return;
                    event.preventDefault();
                    maybeSendControlEvent({
                        type: 'key_up',
                        code: event.code,
                        key: event.key,
                        repeat: false,
                        modifiers: keyModifiers(event)
                    });
                }}
            >
                {streamError ? (
                    <div style={{ textAlign: 'center', color: '#64748b', padding: 32 }}>
                        <div style={{ fontSize: 36, marginBottom: 12 }}>&#9888;</div>
                        <div style={{ fontWeight: 700, color: '#f1f5f9', marginBottom: 6, fontSize: 16 }}>
                            Connected, but unable to display screen
                        </div>
                        <div style={{ fontSize: 14, maxWidth: 340 }}>{streamError}</div>
                    </div>
                ) : showUnavailableFallback ? (
                    <div style={{ textAlign: 'center', color: '#64748b', padding: 32 }}>
                        <div style={{ fontSize: 36, marginBottom: 12 }}>&#9888;</div>
                        <div style={{ fontWeight: 700, color: '#f1f5f9', marginBottom: 6, fontSize: 16 }}>
                            Connected, but screen sharing is not available on this device
                        </div>
                        <div style={{ fontSize: 14, maxWidth: 420 }}>
                            The session is active, but the host could not start a screen stream.
                        </div>
                    </div>
                ) : stream ? (
                    <div style={{ width: '100%', display: 'grid', gap: 8 }}>
                        <video
                            ref={videoRef}
                            autoPlay
                            playsInline
                            style={{
                                width: scaleMode === 'fit' ? '100%' : 'auto',
                                display: 'block',
                                maxHeight: scaleMode === 'fit' ? 560 : 'none',
                                objectFit: 'contain',
                                margin: '0 auto'
                            }}
                        />
                        <div style={{ display: 'grid', gap: 4, textAlign: 'center', color: '#94a3b8', fontSize: 12, paddingBottom: 8 }}>
                            <div>
                                {controlEnabled
                                    ? hasInputFocus
                                        ? 'Controlling shared display. Keyboard and mouse input are being sent.'
                                        : 'Remote control active. Click the video to focus keyboard input.'
                                    : 'View only. Keyboard and mouse control are disabled.'}
                            </div>
                            {controlEnabled && sourceInfo?.coordinateMapping === 'primary_fallback' && (
                                <div>Control is limited to primary-display mapping for this session.</div>
                            )}
                            {controlEnabled && sourceInfo?.coordinateMapping === 'display_matched_by_resolution' && (
                                <div>Controlling shared display using monitor resolution matching.</div>
                            )}
                            {controlEnabled && (
                                <div>Some keyboard shortcuts may not be supported yet.</div>
                            )}
                            {sourceInfo?.controlHint && (
                                <div style={{ color: '#64748b' }}>{sourceInfo.controlHint}</div>
                            )}
                        </div>
                    </div>
                ) : (
                    <div style={{ textAlign: 'center', padding: 32 }}>
                        <div
                            style={{
                                width: 36,
                                height: 36,
                                border: '3px solid rgba(15,118,110,0.25)',
                                borderTopColor: '#0f766e',
                                borderRadius: '50%',
                                animation: 'relaydesk-spin 1s linear infinite',
                                margin: '0 auto 14px'
                            }}
                        />
                        <div style={{ color: '#475569', fontSize: 14 }}>
                            Connected — starting screen stream
                        </div>
                    </div>
                )}
            </div>
        </div>
    );
}
