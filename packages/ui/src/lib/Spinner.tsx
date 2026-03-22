import React from 'react';

export function Spinner({ size = 14, color = 'currentColor' }: { size?: number; color?: string }) {
    return (
        <span
            aria-label="Loading"
            role="status"
            style={{
                display: 'inline-block',
                width: size,
                height: size,
                border: '2px solid rgba(0,0,0,0.12)',
                borderTopColor: color,
                borderRadius: '50%',
                animation: 'relaydesk-spin 0.65s linear infinite',
                flexShrink: 0,
                verticalAlign: 'middle'
            }}
        />
    );
}
