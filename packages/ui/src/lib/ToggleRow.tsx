import React from 'react';

export function ToggleRow({
  label,
  description,
  checked,
  onChange
}: {
  label: string;
  description: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
}) {
  return (
    <label
      style={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 16,
        padding: '12px 0',
        borderBottom: '1px solid rgba(15,23,42,0.08)'
      }}
    >
      <div>
        <div style={{ fontWeight: 600, color: '#0f172a' }}>{label}</div>
        <div style={{ opacity: 0.75, fontSize: 14, color: '#334155' }}>{description}</div>
      </div>
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} style={{ width: 18, height: 18 }} />
    </label>
  );
}
