import type {
    ControlReadiness,
    ControlInputEvent,
    InputControlContext,
    InputControlHandle,
    InputControlProvider
} from './InputControlProvider';
import { isControlProviderRunnable, isInputEventSupported } from './WindowsInputControlProvider';

export class InputControlRegistry {
    private providers: InputControlProvider[];

    constructor(providers: InputControlProvider[] = []) {
        this.providers = providers;
    }

    listProviders() {
        return this.providers.map((provider) => ({
            ...provider.sourceInfo,
            readiness: provider.getReadiness(),
            capabilities: provider.getCapabilities()
        }));
    }

    getPreferredReadiness(): ControlReadiness {
        for (const provider of this.providers) {
            const readiness = provider.getReadiness();
            if (isControlProviderRunnable(readiness)) {
                return readiness;
            }
        }
        const first = this.providers[0];
        return first ? first.getReadiness() : 'unavailable';
    }

    async tryStartControl(context: InputControlContext): Promise<InputControlHandle | null> {
        for (const provider of this.providers) {
            const readiness = provider.getReadiness();
            if (!isControlProviderRunnable(readiness)) {
                continue;
            }
            try {
                return await provider.startControl(context);
            } catch {
                // Try next provider.
            }
        }
        return null;
    }

    canDispatchEvent(handle: InputControlHandle, event: ControlInputEvent): boolean {
        return isInputEventSupported(handle.capabilities, event);
    }
}
