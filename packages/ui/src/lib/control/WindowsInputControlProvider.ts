import type {
    ControlCapabilities,
    ControlInputEvent,
    ControlReadiness,
    InputControlContext,
    InputControlHandle,
    InputControlProvider,
    InputControlSourceInfo
} from './InputControlProvider';
import type { CaptureSourceInfo } from '../capture/CaptureProvider';

type TauriInvoke = (command: string, args?: Record<string, unknown>) => Promise<unknown>;

const SOURCE_INFO: InputControlSourceInfo = {
    id: 'windows_native_input',
    label: 'Windows input control',
    description:
        'Injects mouse and keyboard input on the Windows host through the RelayDesk desktop backend. RelayDesk attempts monitor-aware mapping for shared displays and falls back safely when needed.',
    isNativeInjection: true
};

const CAPABILITIES: ControlCapabilities = {
    mouseMove: true,
    mouseDownUp: true,
    click: true,
    wheel: true,
    keyDownUp: true,
    mouseMoveCoalescing: true
};

export class WindowsInputControlProvider implements InputControlProvider {
    readonly sourceInfo: InputControlSourceInfo = SOURCE_INFO;

    getReadiness(): ControlReadiness {
        if (!this.isWindowsTauri()) {
            return 'unavailable';
        }
        if (!this.getInvoke()) {
            return 'unavailable';
        }
        return 'control_available';
    }

    getCapabilities(): ControlCapabilities {
        return CAPABILITIES;
    }

    async startControl(context: InputControlContext): Promise<InputControlHandle> {
        const invoke = this.getInvoke();
        if (!invoke) {
            throw new Error('Windows input control is unavailable in this runtime.');
        }

        const available = await invoke('is_windows_input_injection_available').catch(() => false);
        if (!available) {
            throw new Error('Windows input injection backend is unavailable.');
        }

        return {
            sourceInfo: SOURCE_INFO,
            capabilities: CAPABILITIES,
            dispatchEvent: async (event: ControlInputEvent) => {
                await invoke('inject_control_input', {
                    event,
                    captureSource: this.serializeCaptureSource(context.captureSource ?? null)
                });
            },
            stop: () => {
                // No persistent native session handle in this phase.
            }
        };
    }

    private isWindowsTauri(): boolean {
        if (typeof window === 'undefined') return false;
        const hasTauriRuntime = '__TAURI_INTERNALS__' in window;
        const isWindowsUa = typeof navigator !== 'undefined' && /Windows/i.test(navigator.userAgent);
        return hasTauriRuntime && isWindowsUa;
    }

    private getInvoke(): TauriInvoke | null {
        if (typeof window === 'undefined') return null;
        const globalWindow = window as Window & {
            __TAURI_INTERNALS__?: { invoke?: TauriInvoke };
            __TAURI__?: { core?: { invoke?: TauriInvoke } };
        };
        const internalInvoke = globalWindow.__TAURI_INTERNALS__?.invoke;
        if (typeof internalInvoke === 'function') {
            return internalInvoke;
        }
        const coreInvoke = globalWindow.__TAURI__?.core?.invoke;
        return typeof coreInvoke === 'function' ? coreInvoke : null;
    }

    private serializeCaptureSource(source: CaptureSourceInfo | null) {
        if (!source) return null;
        return {
            id: source.id,
            isRealCapture: source.isRealCapture,
            coordinateMapping: source.coordinateMapping,
            target: source.target
                ? {
                    kind: source.target.kind,
                    sourceId: source.target.sourceId,
                    displayId: source.target.displayId,
                    displayLabel: source.target.displayLabel,
                    width: source.target.width,
                    height: source.target.height,
                    displaySurface: source.target.displaySurface
                }
                : null
        };
    }
}

export function isControlProviderRunnable(readiness: ControlReadiness): boolean {
    return readiness === 'control_available' || readiness === 'control_requires_permission';
}

export function isInputEventSupported(capabilities: ControlCapabilities, event: ControlInputEvent): boolean {
    if (event.type === 'mouse_move') return capabilities.mouseMove;
    if (event.type === 'mouse_down' || event.type === 'mouse_up') return capabilities.mouseDownUp;
    if (event.type === 'click') return capabilities.click;
    if (event.type === 'wheel') return capabilities.wheel;
    if (event.type === 'key_down' || event.type === 'key_up') return capabilities.keyDownUp;
    return false;
}
