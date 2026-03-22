import React from 'react';

const GLOBAL_STYLES = `
  @keyframes relaydesk-spin {
    to { transform: rotate(360deg); }
  }
  @keyframes relaydesk-toast-in {
    from { opacity: 0; transform: translateY(10px) scale(0.97); }
    to   { opacity: 1; transform: translateY(0)  scale(1);    }
  }
  @keyframes relaydesk-fadein {
    from { opacity: 0; transform: translateY(4px); }
    to   { opacity: 1; transform: translateY(0);   }
  }
  button { cursor: pointer; transition: filter 0.1s ease, transform 0.08s ease; }
  button:hover:not(:disabled) { filter: brightness(0.94); }
  button:active:not(:disabled) { filter: brightness(0.88); transform: scale(0.985); }
  button:disabled { cursor: not-allowed; }
  details > summary { user-select: none; }
`;

export function AppShell({
  title,
  children,
  sidebar
}: {
  title: string;
  children: React.ReactNode;
  sidebar?: React.ReactNode;
}) {
  const isNarrow = typeof window !== 'undefined' ? window.innerWidth < 900 : false;

  return (
    <>
      <style>{GLOBAL_STYLES}</style>
      <div
        style={{
          display: 'grid',
          gridTemplateColumns: isNarrow ? '1fr' : '292px 1fr',
          minHeight: '100vh',
          fontFamily: 'Segoe UI Variable Text, Segoe UI, Noto Sans, sans-serif',
          background: 'linear-gradient(140deg, #f7fbff 0%, #ecf2ff 50%, #e8f6f1 100%)',
          color: '#14213d'
        }}
      >
        <aside
          style={{
            borderRight: isNarrow ? 'none' : '1px solid rgba(255,255,255,0.08)',
            borderBottom: isNarrow ? '1px solid rgba(15,23,42,0.12)' : 'none',
            padding: 24,
            background: 'rgba(255,255,255,0.78)',
            backdropFilter: 'blur(8px)'
          }}
        >
          <h1 style={{ marginTop: 0, marginBottom: 8, letterSpacing: '-0.02em' }}>{title}</h1>
          <p style={{ opacity: 0.75, marginTop: 0, marginBottom: 18 }}>Secure remote access for desktop and web.</p>
          {sidebar}
        </aside>
        <main style={{ padding: 24 }}>{children}</main>
      </div>
    </>
  );
}
