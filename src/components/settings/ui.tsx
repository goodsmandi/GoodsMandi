'use client';

import { useId } from 'react';
import Link from 'next/link';
import { useSettings } from '@/components/settings/SettingsProvider';

export const mutedText = 'text-sm text-slate-600 dark:text-slate-400';
export const linkText = 'text-emerald-700 dark:text-emerald-400 hover:underline';

export function Panel({ title, intro, children, flush = false }: {
  title: string;
  intro?: React.ReactNode;
  children: React.ReactNode;
  /** Rows that run edge to edge instead of padded content */
  flush?: boolean;
}) {
  return (
    <section className="glass-card overflow-hidden">
      <div className={`px-5 pt-5 ${flush ? 'pb-4' : 'pb-0'}`}>
        <h2 className="font-semibold text-slate-900 dark:text-white">{title}</h2>
        {intro && <p className={`mt-1 ${mutedText}`}>{intro}</p>}
      </div>
      {flush ? (
        <div className="divide-y divide-slate-200 dark:divide-slate-800 border-t border-slate-200 dark:border-slate-800">{children}</div>
      ) : (
        <div className="p-5 pt-4">{children}</div>
      )}
    </section>
  );
}

export function SwitchRow({ label, detail, checked, disabled, onChange }: {
  label: string;
  detail: React.ReactNode;
  checked: boolean;
  disabled?: boolean;
  onChange: (next: boolean) => void;
}) {
  const id = useId();
  return (
    <div className="flex items-start justify-between gap-4 px-5 py-4">
      <div className="min-w-0">
        <div id={`${id}-label`} className="text-sm font-medium text-slate-900 dark:text-slate-100">{label}</div>
        <div id={`${id}-detail`} className={`mt-0.5 ${mutedText}`}>{detail}</div>
      </div>
      <button
        type="button"
        role="switch"
        aria-checked={checked}
        aria-labelledby={`${id}-label`}
        aria-describedby={`${id}-detail`}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={`relative mt-0.5 h-6 w-11 shrink-0 rounded-full transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 focus-visible:ring-offset-white dark:focus-visible:ring-offset-slate-900 disabled:cursor-not-allowed disabled:opacity-60 ${
          checked ? 'bg-brand-600' : 'bg-slate-300 dark:bg-slate-600'
        }`}
      >
        <span className={`absolute left-0.5 top-0.5 h-5 w-5 rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-5' : ''}`} />
      </button>
    </div>
  );
}

export function LinkRow({ href, label, detail }: { href: string; label: string; detail?: React.ReactNode }) {
  const className =
    'flex items-center justify-between gap-4 px-5 py-4 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/50 focus:outline-none focus-visible:bg-slate-100 dark:focus-visible:bg-slate-800';
  const content = (
    <>
      <span className="min-w-0">
        <span className="block text-sm font-medium text-slate-900 dark:text-slate-100">{label}</span>
        {detail && <span className={`mt-0.5 block ${mutedText}`}>{detail}</span>}
      </span>
      <svg className="h-4 w-4 shrink-0 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 5l7 7-7 7" />
      </svg>
    </>
  );
  return href.startsWith('mailto:') ? <a href={href} className={className}>{content}</a> : <Link href={href} className={className}>{content}</Link>;
}

/** Shown instead of switches when the saved choices couldn't be loaded */
export function LoadFailed({ what }: { what: string }) {
  const { reload } = useSettings();
  return (
    <div className="glass-card px-5 py-8 text-center">
      <p className="text-sm text-slate-700 dark:text-slate-300">Couldn&apos;t load {what}.</p>
      <button type="button" onClick={reload} className="btn-secondary mt-3 px-4 py-2 text-sm">Try again</button>
    </div>
  );
}

export function PanelSkeleton() {
  return (
    <div className="glass-card space-y-4 p-5" aria-busy="true">
      <div className="skeleton h-5 w-1/3" />
      <div className="skeleton h-4 w-full" />
      <div className="skeleton h-4 w-2/3" />
    </div>
  );
}

export function formatDate(value: string): string {
  return new Date(value).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
}
