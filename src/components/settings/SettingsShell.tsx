'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { SETTINGS_SECTIONS } from '@/lib/settings';

const ROOT = '/profile/settings';

// Wide screens: a list of sections beside the page. Phones: the overview is the list, and
// each section has a way back to it.
export default function SettingsShell({ children }: { children: React.ReactNode }) {
  const pathname = usePathname().replace(/\/$/, '');
  const section = SETTINGS_SECTIONS.find((s) => pathname === `${ROOT}/${s.slug}`);
  const back = section ? { href: ROOT, label: 'Back to settings' } : { href: '/profile', label: 'Back to profile' };

  const navItem = (href: string, label: string) => {
    const active = pathname === href;
    return (
      <li key={href}>
        <Link
          href={href}
          aria-current={active ? 'page' : undefined}
          className={`block rounded-md px-3 py-2 text-sm font-medium transition-colors ${
            active
              ? 'bg-emerald-50 text-emerald-700 dark:bg-white/10 dark:text-white'
              : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800'
          }`}
        >
          {label}
        </Link>
      </li>
    );
  };

  return (
    <div className="mx-auto max-w-5xl">
      <div className="mb-6 flex items-center gap-2">
        <Link href={back.href} aria-label={back.label} className="-ml-1.5 rounded-md p-1.5 text-slate-600 hover:bg-slate-100 hover:text-slate-900 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-white">
          <svg className="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
            <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M15 19l-7-7 7-7" />
          </svg>
        </Link>
        <h1 className="text-2xl font-semibold text-slate-900 dark:text-white">{section?.label ?? 'Settings'}</h1>
      </div>

      <div className="md:grid md:grid-cols-[13rem_minmax(0,1fr)] md:gap-8">
        <nav aria-label="Settings" className="hidden md:block">
          <ul className="sticky top-24 space-y-1">
            {navItem(ROOT, 'Overview')}
            {SETTINGS_SECTIONS.map((s) => navItem(`${ROOT}/${s.slug}`, s.label))}
          </ul>
        </nav>
        <div className="min-w-0 space-y-6">{children}</div>
      </div>
    </div>
  );
}
