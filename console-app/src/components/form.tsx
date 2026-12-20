import type { InputHTMLAttributes, ReactNode, SelectHTMLAttributes } from 'react';

/** CommandMAPS form parts (login card, fields, buttons). */
export const inputClass = 'w-full rounded-lg border border-civic-neutral-200 bg-civic-surface px-3 py-2 text-civic-neutral-900 outline-none focus:border-transparent focus:ring-2 focus:ring-civic-accent';

export function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-sm font-medium text-civic-neutral-700">{label}</span>
      {children}
    </label>
  );
}
export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={inputClass} />;
export const Select = (p: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={inputClass} />;

export function Button({ kind = 'secondary', className = '', ...p }: { kind?: 'primary' | 'secondary' | 'danger' } & React.ButtonHTMLAttributes<HTMLButtonElement>) {
  const tone = kind === 'primary' ? 'bg-civic-primary text-white hover:bg-civic-primary-light'
    : kind === 'danger' ? 'bg-status-emergency text-white hover:opacity-90'
    : 'border border-civic-neutral-200 text-civic-neutral-800 hover:bg-civic-neutral-50';
  return <button type="button" {...p} className={`rounded-lg px-4 py-2 text-sm font-semibold transition disabled:opacity-50 ${tone} ${className}`} />;
}

export function Notice({ tone = 'alert', children }: { tone?: 'alert' | 'info'; children: ReactNode }) {
  const c = tone === 'alert' ? 'bg-status-emergency/10 text-status-emergency' : 'bg-status-pending/10 text-status-pending';
  return <div role={tone === 'alert' ? 'alert' : 'status'} className={`rounded px-4 py-2 text-sm ${c}`}>{children}</div>;
}
