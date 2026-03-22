// ─────────────────────────────────────────────────────────────────────────────
// CaptureProvider — host-side stream production abstraction
//
// All capture sources (synthetic, native desktop, browser display) implement
// this interface. The host session flow only talks to CaptureProvider — it
// never references a specific stream implementation directly.
// ─────────────────────────────────────────────────────────────────────────────

/** Human-readable readiness state for a capture provider. */
export type CaptureReadiness =
    | 'ready'          // can start immediately
    | 'needs_permission' // available but OS permission required
    | 'unavailable'    // not supported in this environment
    | 'not_implemented' // scaffold — real implementation not yet written
    | 'active';        // currently streaming

/** Metadata about who produced the stream. Surfaced in the UI. */
export type CaptureTargetKind = 'display' | 'window' | 'browser_tab' | 'synthetic' | 'unknown';

export type CoordinateMappingQuality =
    | 'exact_display'
    | 'display_matched_by_resolution'
    | 'primary_fallback'
    | 'not_applicable'
    | 'unknown';

export interface CaptureTargetInfo {
    kind: CaptureTargetKind;
    /** Stable OS/browser source identifier when available. */
    sourceId?: string;
    /** Windows display identity (MONITORINFOEX device name) when known. */
    displayId?: string;
    /** Friendly display label shown in UI, e.g. "Display 1". */
    displayLabel?: string;
    width?: number;
    height?: number;
    /** Browser-reported display surface hint, e.g. "monitor" | "window" | "browser" */
    displaySurface?: string;
}

export interface CaptureSourceInfo {
    /** Unique provider identifier, e.g. "synthetic" | "desktop_native" | "browser_display" */
    id: string;
    /** Short human-readable label, e.g. "Test stream" */
    label: string;
    /** Longer description for the settings panel */
    description: string;
    /** Whether this is a real screen feed (false = synthetic/placeholder) */
    isRealCapture: boolean;
    /** Capture target information used by host-side coordinate mapping. */
    target?: CaptureTargetInfo;
    /** Host-side coordinate mapping confidence for input injection. */
    coordinateMapping?: CoordinateMappingQuality;
    /** Plain-language hint shown in session UI. */
    controlHint?: string;
}

/** Returned by startCapture(). The caller must call stop() when done. */
export interface CaptureHandle {
    stream: MediaStream;
    sourceInfo: CaptureSourceInfo;
    stop: () => void;
}

/** Context given to startCapture(). Providers may use deviceName to label the stream. */
export interface CaptureContext {
    deviceName: string;
    sessionId: string;
}

/** Core interface every capture provider must implement. */
export interface CaptureProvider {
    readonly sourceInfo: CaptureSourceInfo;

    /**
     * Synchronous readiness probe. Called before startCapture() to decide
     * whether to try this provider or skip to the next fallback.
     */
    getReadiness(): CaptureReadiness;

    /**
     * Start producing a MediaStream. Resolves to a CaptureHandle with an active
     * stream. Throw to signal capture failure — the host session flow will catch
     * and fall back.
     */
    startCapture(context: CaptureContext): Promise<CaptureHandle>;
}
