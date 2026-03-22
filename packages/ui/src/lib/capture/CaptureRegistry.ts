import type { CaptureContext, CaptureHandle, CaptureProvider } from './CaptureProvider';
import { SyntheticCaptureProvider } from './SyntheticCaptureProvider';

/**
 * CaptureRegistry — selects and manages the active capture provider.
 *
 * Provider selection strategy:
 *   1. Walk the provider list in priority order.
 *   2. Pick the first provider whose getReadiness() returns 'ready' or
 *      'needs_permission' (i.e. skip 'unavailable' and 'not_implemented').
 *   3. If no candidates survive, fall back to SyntheticCaptureProvider.
 *
 * Usage (host session flow):
 *   const registry = new CaptureRegistry([
 *     new DesktopNativeCaptureProvider(),   // highest priority
 *     new SyntheticCaptureProvider()        // safe fallback
 *   ]);
 *   const handle = await registry.startCapture({ deviceName, sessionId });
 *   // ... add tracks to RTCPeerConnection ...
 *   handle.stop();
 */
export class CaptureRegistry {
    private providers: CaptureProvider[];

    constructor(providers: CaptureProvider[] = []) {
        this.providers = providers;
    }

    /** Returns all registered providers with their current readiness. */
    listProviders() {
        return this.providers.map((p) => ({
            ...p.sourceInfo,
            readiness: p.getReadiness()
        }));
    }

    /**
     * Select the best available provider. Falls back to SyntheticCaptureProvider
     * if nothing else is alive.
     */
    selectProvider(): CaptureProvider {
        const RUNNABLE = new Set(['ready', 'needs_permission'] as const);
        for (const provider of this.providers) {
            if (RUNNABLE.has(provider.getReadiness() as 'ready' | 'needs_permission')) {
                return provider;
            }
        }
        // Hard fallback — the synthetic provider is always safe.
        return new SyntheticCaptureProvider();
    }

    /**
     * Start capture using the best available provider.
     * On failure, tries the next provider in order.
     * Always resolves — worst case returns a synthetic stream.
     */
    async startCapture(context: CaptureContext): Promise<CaptureHandle> {
        const RUNNABLE = new Set(['ready', 'needs_permission'] as const);
        const candidates = this.providers.filter((p) =>
            RUNNABLE.has(p.getReadiness() as 'ready' | 'needs_permission')
        );

        for (const provider of candidates) {
            try {
                return await provider.startCapture(context);
            } catch {
                // Try the next one
            }
        }

        // All failed — use synthetic unconditionally.
        const synth = new SyntheticCaptureProvider();
        return synth.startCapture(context);
    }
}
