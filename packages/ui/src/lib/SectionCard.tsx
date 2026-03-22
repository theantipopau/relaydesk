import React from 'react';

export function SectionCard({ title, description, children }: { title: string; description?: string; children: React.ReactNode }) {
  return (
    <section
      style={{
        background: 'rgba(255,255,255,0.92)',
        border: '1px solid rgba(20,33,61,0.12)',
        borderRadius: 18,
        padding: 20,
        marginBottom: 20,
        boxShadow: '0 8px 24px rgba(20,33,61,0.06)'
      }}
    >
      <h2 style={{ marginTop: 0, marginBottom: description ? 4 : 14, fontSize: 17, letterSpacing: '-0.02em' }}>{title}</h2>
      {description && <p style={{ marginTop: 0, marginBottom: 14, color: '#64748b', fontSize: 14 }}>{description}</p>}
      {children}
    </section>
  );
}
