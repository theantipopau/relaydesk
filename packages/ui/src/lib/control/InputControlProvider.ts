import type { CaptureSourceInfo } from '../capture/CaptureProvider';

export type ControlReadiness =
    | 'view_only'
    | 'control_available'
    | 'control_requires_permission'
    | 'unavailable'
    | 'not_implemented';

export type SessionControlMode =
    | 'view_only'
    | 'remote_control_allowed'
    | 'waiting_for_control_approval'
    | 'control_unavailable';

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

export interface ControlCapabilities {
    mouseMove: boolean;
    mouseDownUp: boolean;
    click: boolean;
    wheel: boolean;
    keyDownUp: boolean;
    mouseMoveCoalescing: boolean;
}

export interface InputControlSourceInfo {
    id: string;
    label: string;
    description: string;
    isNativeInjection: boolean;
}

export interface InputControlContext {
    sessionId: string;
    captureSource?: CaptureSourceInfo | null;
}

export interface InputControlHandle {
    sourceInfo: InputControlSourceInfo;
    capabilities: ControlCapabilities;
    dispatchEvent: (event: ControlInputEvent) => Promise<void> | void;
    stop: () => void;
}

export interface InputControlProvider {
    readonly sourceInfo: InputControlSourceInfo;
    getReadiness(): ControlReadiness;
    getCapabilities(): ControlCapabilities;
    startControl(context: InputControlContext): Promise<InputControlHandle>;
}
