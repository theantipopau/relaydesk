import React from 'react';
import { Spinner } from './Spinner';

export function LoadingButton({
    loading,
    disabled,
    onClick,
    style,
    children
}: {
    loading?: boolean;
    disabled?: boolean;
    onClick?: () => void;
    style?: React.CSSProperties;
    children: React.ReactNode;
}) {
    return (
        <button
            onClick={onClick}
            disabled={disabled || loading}
            style={{
                ...style,
                opacity: disabled && !loading ? 0.5 : 1,
                display: 'inline-flex',
                alignItems: 'center',
                gap: 7
            }}
        >
            {loading && <Spinner size={13} color="currentColor" />}
            {children}
        </button>
    );
}
