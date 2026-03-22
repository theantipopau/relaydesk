import React from 'react';

export type ToastKind = 'success' | 'error' | 'info';

type ToastRecord = {
    id: string;
    kind: ToastKind;
    message: string;
};

type ToastContextValue = {
    addToast: (kind: ToastKind, message: string) => void;
};

const ToastContext = React.createContext<ToastContextValue>({ addToast: () => { } });

export function ToastProvider({ children }: { children: React.ReactNode }) {
    const [toasts, setToasts] = React.useState<ToastRecord[]>([]);

    const addToast = React.useCallback((kind: ToastKind, message: string) => {
        const id = crypto.randomUUID();
        setToasts((current) => [...current, { id, kind, message }]);
        window.setTimeout(() => {
            setToasts((current) => current.filter((t) => t.id !== id));
        }, 4200);
    }, []);

    return (
        <ToastContext.Provider value={{ addToast }}>
            {children}
            <ToastStack toasts={toasts} onDismiss={(id) => setToasts((c) => c.filter((t) => t.id !== id))} />
        </ToastContext.Provider>
    );
}

export function useToast() {
    return React.useContext(ToastContext);
}

const PALETTE: Record<ToastKind, { bg: string; border: string; text: string; dot: string }> = {
    success: { bg: '#f0fdf4', border: '#bbf7d0', text: '#166534', dot: '#16a34a' },
    error: { bg: '#fef2f2', border: '#fecaca', text: '#991b1b', dot: '#dc2626' },
    info: { bg: '#f8fafc', border: '#e2e8f0', text: '#334155', dot: '#64748b' }
};

function ToastStack({
    toasts,
    onDismiss
}: {
    toasts: ToastRecord[];
    onDismiss: (id: string) => void;
}) {
    if (toasts.length === 0) return null;
    return (
        <div
            style={{
                position: 'fixed',
                bottom: 24,
                right: 24,
                display: 'grid',
                gap: 10,
                zIndex: 9999,
                pointerEvents: 'none'
            }}
        >
            {toasts.map((toast) => (
                <ToastItem key={toast.id} toast={toast} onDismiss={onDismiss} />
            ))}
        </div>
    );
}

function ToastItem({
    toast,
    onDismiss
}: {
    toast: ToastRecord;
    onDismiss: (id: string) => void;
}) {
    const p = PALETTE[toast.kind];
    return (
        <div
            style={{
                display: 'flex',
                alignItems: 'center',
                gap: 10,
                padding: '11px 14px',
                borderRadius: 12,
                background: p.bg,
                border: `1px solid ${p.border}`,
                color: p.text,
                fontFamily: 'Segoe UI Variable Text, Segoe UI, Noto Sans, sans-serif',
                fontSize: 14,
                fontWeight: 500,
                boxShadow: '0 4px 16px rgba(0,0,0,0.09)',
                minWidth: 220,
                maxWidth: 360,
                animation: 'relaydesk-toast-in 0.18s ease',
                pointerEvents: 'all'
            }}
        >
            <span style={{ width: 8, height: 8, borderRadius: '50%', background: p.dot, flexShrink: 0, display: 'inline-block' }} />
            <span style={{ flex: 1 }}>{toast.message}</span>
            <button
                onClick={() => onDismiss(toast.id)}
                style={{
                    background: 'none',
                    border: 'none',
                    cursor: 'pointer',
                    color: p.text,
                    opacity: 0.5,
                    fontSize: 18,
                    lineHeight: 1,
                    padding: '0 2px',
                    fontFamily: 'inherit'
                }}
                aria-label="Dismiss"
            >
                ×
            </button>
        </div>
    );
}
