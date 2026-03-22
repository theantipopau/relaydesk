import type { CaptureContext, CaptureHandle, CaptureProvider, CaptureReadiness, CaptureSourceInfo } from './CaptureProvider';

const SOURCE_INFO: CaptureSourceInfo = {
    id: 'browser_display',
    label: 'Screen sharing',
    description: 'Captures your screen using the browser Screen Capture API (getDisplayMedia).',
    isRealCapture: true,
    target: {
        kind: 'unknown'
    },
    coordinateMapping: 'primary_fallback',
    controlHint: 'Coordinate mapping falls back to primary display unless the host can identify the shared monitor.'
};

/**
 * Browser-native screen capture using navigator.mediaDevices.getDisplayMedia.
 * Works in Chromium, Firefox, and Safari (where the API is available).
 *
 * This is appropriate for the web app when the user wants to share their own
 * screen (i.e. when the web client acts as the HOST side of a session).
 *
 * Implementation status: AVAILABLE — but gated behind user permission prompt.
 *
 * Notes:
 *   - getDisplayMedia() must be triggered by a user gesture. The call is
 *     initiated lazily inside startCapture() so it is always gesture-bound
 *     (the user clicked "Allow access" or "Start sharing" before we get here).
 *   - The returned stream ends when the user stops sharing from the browser UI.
 *     The stop() handle also calls track.stop() explicitly.
 *   - Audio track is not requested (audio: false) — Phase 5 concern.
 */
export class BrowserDisplayCaptureProvider implements CaptureProvider {
    readonly sourceInfo: CaptureSourceInfo = SOURCE_INFO;

    getReadiness(): CaptureReadiness {
        if (typeof navigator === 'undefined') return 'unavailable';
        const mediaDevices = navigator.mediaDevices as MediaDevices & {
            getDisplayMedia?: (constraints?: DisplayMediaStreamOptions) => Promise<MediaStream>;
        };
        if (typeof mediaDevices?.getDisplayMedia !== 'function') return 'unavailable';
        return 'needs_permission'; // always needs a browser permission prompt
    }

    async startCapture(_context: CaptureContext): Promise<CaptureHandle> {
        const mediaDevices = navigator.mediaDevices as MediaDevices & {
            getDisplayMedia: (constraints?: DisplayMediaStreamOptions) => Promise<MediaStream>;
        };

        const stream = await mediaDevices.getDisplayMedia({
            video: { frameRate: { ideal: 30, max: 30 } },
            audio: false
        });

        const videoTrack = stream.getVideoTracks()[0];
        const settings = videoTrack?.getSettings?.() ?? {};
        const displaySurface = typeof settings.displaySurface === 'string' ? settings.displaySurface : undefined;
        const targetKind =
            displaySurface === 'monitor'
                ? 'display'
                : displaySurface === 'window'
                    ? 'window'
                    : displaySurface === 'browser'
                        ? 'browser_tab'
                        : 'unknown';
        const width = typeof settings.width === 'number' ? settings.width : undefined;
        const height = typeof settings.height === 'number' ? settings.height : undefined;
        const sourceId = typeof (settings as { deviceId?: unknown }).deviceId === 'string'
            ? String((settings as { deviceId?: unknown }).deviceId)
            : undefined;
        const sourceInfo: CaptureSourceInfo = {
            ...SOURCE_INFO,
            target: {
                kind: targetKind,
                sourceId,
                width,
                height,
                displaySurface
            },
            coordinateMapping: targetKind === 'display' ? 'display_matched_by_resolution' : 'primary_fallback',
            controlHint:
                targetKind === 'display'
                    ? 'RelayDesk will try to map control to the shared display. If ambiguous, it falls back to the primary display.'
                    : 'Control mapping may be approximate for window/tab sharing and can fall back to the primary display.'
        };

        return {
            stream,
            sourceInfo,
            stop() {
                stream.getTracks().forEach((track) => track.stop());
            }
        };
    }
}
