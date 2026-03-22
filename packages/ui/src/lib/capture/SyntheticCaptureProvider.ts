import type { CaptureContext, CaptureHandle, CaptureProvider, CaptureReadiness, CaptureSourceInfo } from './CaptureProvider';
import { createSyntheticStream } from '../syntheticStream';

const SOURCE_INFO: CaptureSourceInfo = {
    id: 'synthetic',
    label: 'Test stream active',
    description: 'An animated preview stream generated locally. No real screen content is shared.',
    isRealCapture: false,
    target: {
        kind: 'synthetic'
    },
    coordinateMapping: 'not_applicable',
    controlHint: 'Test stream only. Remote control pointer mapping is not tied to a real monitor.'
};

/**
 * Always-available fallback provider. Produces an animated canvas stream that
 * shows the device name, current time, and a "Live session active" indicator.
 *
 * Used when native capture is unavailable or not yet implemented.
 */
export class SyntheticCaptureProvider implements CaptureProvider {
    readonly sourceInfo: CaptureSourceInfo = SOURCE_INFO;

    getReadiness(): CaptureReadiness {
        if (typeof document === 'undefined') return 'unavailable';
        try {
            const c = document.createElement('canvas');
            if (typeof c.captureStream !== 'function') return 'unavailable';
            return 'ready';
        } catch {
            return 'unavailable';
        }
    }

    async startCapture(context: CaptureContext): Promise<CaptureHandle> {
        const handle = createSyntheticStream(context.deviceName);
        return {
            stream: handle.stream,
            sourceInfo: SOURCE_INFO,
            stop: handle.stop
        };
    }
}
