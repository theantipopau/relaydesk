import type { CaptureContext, CaptureHandle, CaptureProvider, CaptureReadiness, CaptureSourceInfo } from './CaptureProvider';

type TauriInvoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

type WindowsDisplayInfo = {
    id: string;
    label: string;
    left: number;
    top: number;
    width: number;
    height: number;
    isPrimary: boolean;
};

const SOURCE_INFO: CaptureSourceInfo = {
    id: 'desktop_native',
    label: 'Your screen',
    description: 'Captures your screen using the Windows screen picker. You will be asked to choose what to share when you accept a session.',
    isRealCapture: true,
    target: {
        kind: 'unknown'
    },
    coordinateMapping: 'primary_fallback',
    controlHint: 'RelayDesk maps control to the selected display when it can resolve it; otherwise it uses primary-display fallback.'
};

/**
 * Windows desktop screen capture via WebView2's getDisplayMedia.
 *
 * On Tauri for Windows, WebView2 exposes getDisplayMedia which shows the
 * native Windows screen/window/tab picker. This gives real desktop capture
 * without needing additional Rust-side code.
 *
 * Implementation notes:
 *   - Only active when running inside a Tauri app (detected via __TAURI_INTERNALS__).
 *     BrowserDisplayCaptureProvider handles the web-app host case separately.
 *   - getDisplayMedia must be called from a user-gesture context. The host
 *     session flow in apps/desktop pre-acquires the stream at session-acceptance
 *     time (button click) rather than when the WebRTC offer arrives.
 *   - The returned stream ends if the user clicks "Stop sharing" in the Windows
 *     system tray. The track.onended handler is the caller's responsibility.
 *
 * Future work:
 *   - DXGI OutputDuplication / Windows.Graphics.Capture via Tauri invoke for
 *     hardware-accelerated capture without the picker (e.g. always-on hosting).
 *   - Multi-monitor: pass a display index via CaptureContext.
 */
export class DesktopNativeCaptureProvider implements CaptureProvider {
    readonly sourceInfo: CaptureSourceInfo = SOURCE_INFO;

    getReadiness(): CaptureReadiness {
        // Only available inside the Tauri desktop app.
        if (!this.isInTauri()) return 'unavailable';
        // Verify WebView2 exposes the API (it does on all modern Tauri 2.x installs).
        const md = typeof navigator !== 'undefined'
            ? (navigator.mediaDevices as MediaDevices & { getDisplayMedia?: unknown })
            : null;
        if (typeof md?.getDisplayMedia !== 'function') return 'unavailable';
        return 'needs_permission';
    }

    async startCapture(_context: CaptureContext): Promise<CaptureHandle> {
        const md = navigator.mediaDevices as MediaDevices & {
            getDisplayMedia: (constraints?: DisplayMediaStreamOptions) => Promise<MediaStream>;
        };
        const stream = await md.getDisplayMedia({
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

        let displayId: string | undefined;
        let displayLabel: string | undefined;
        let coordinateMapping: CaptureSourceInfo['coordinateMapping'] =
            targetKind === 'display' ? 'display_matched_by_resolution' : 'primary_fallback';
        if (targetKind === 'display' && width && height) {
            const displays = await this.listWindowsDisplays();
            const matches = displays.filter((display) => display.width === width && display.height === height);
            if (matches.length === 1) {
                displayId = matches[0].id;
                displayLabel = matches[0].label;
                // Single unambiguous match — we know exactly which display is being shared.
                coordinateMapping = 'exact_display';
            }
        }
        const sourceInfo: CaptureSourceInfo = {
            ...SOURCE_INFO,
            target: {
                kind: targetKind,
                sourceId,
                displayId,
                displayLabel,
                width,
                height,
                displaySurface
            },
            coordinateMapping,
            controlHint:
                displayLabel
                    ? `RelayDesk identified ${displayLabel} for control mapping.`
                    : targetKind === 'display'
                        ? 'RelayDesk will try to map control to the shared display. If multiple displays match, it falls back to the primary display.'
                        : 'Window or tab sharing can use approximate control mapping and may fall back to the primary display.'
        };
        return {
            stream,
            sourceInfo,
            stop: () => {
                for (const track of stream.getTracks()) {
                    track.stop();
                }
            }
        };
    }

    private isInTauri(): boolean {
        return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;
    }

    private getInvoke(): TauriInvoke | null {
        if (typeof window === 'undefined') return null;
        const globalWindow = window as Window & {
            __TAURI_INTERNALS__?: { invoke?: TauriInvoke };
            __TAURI__?: { core?: { invoke?: TauriInvoke } };
        };
        const internalInvoke = globalWindow.__TAURI_INTERNALS__?.invoke;
        if (typeof internalInvoke === 'function') return internalInvoke;
        const coreInvoke = globalWindow.__TAURI__?.core?.invoke;
        return typeof coreInvoke === 'function' ? coreInvoke : null;
    }

    private async listWindowsDisplays(): Promise<WindowsDisplayInfo[]> {
        const invoke = this.getInvoke();
        if (!invoke) return [];
        try {
            const result = await invoke('list_windows_displays');
            return Array.isArray(result) ? (result as WindowsDisplayInfo[]) : [];
        } catch {
            return [];
        }
    }
}
