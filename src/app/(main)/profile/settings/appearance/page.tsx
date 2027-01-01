'use client';

import { useSyncExternalStore } from 'react';
import { Panel, mutedText } from '@/components/settings/ui';
import { getThemeChoice, setThemeChoice, subscribeToTheme, type ThemeChoice } from '@/lib/theme';

const CHOICES: { value: ThemeChoice; label: string; detail: string }[] = [
  { value: 'light', label: 'Light', detail: 'Easier to read in daylight.' },
  { value: 'dark', label: 'Dark', detail: 'Easier on the eyes at night.' },
  { value: 'system', label: 'Match my device', detail: 'Switches when your phone or computer does.' },
];

export default function AppearanceSettingsPage() {
  const choice = useSyncExternalStore(subscribeToTheme, getThemeChoice, () => null);

  return (
    <Panel title="Theme" intro="Saved on this device only, so your phone and laptop can differ.">
      <fieldset className="grid gap-3 sm:grid-cols-3">
        <legend className="sr-only">Theme</legend>
        {CHOICES.map((c) => (
          <label
            key={c.value}
            className={`cursor-pointer rounded-lg border p-4 transition-colors focus-within:ring-2 focus-within:ring-emerald-500 ${
              choice === c.value
                ? 'border-brand-500 bg-brand-500/10'
                : 'border-slate-300 hover:border-slate-400 dark:border-slate-700 dark:hover:border-slate-500'
            }`}
          >
            <input type="radio" name="theme" value={c.value} checked={choice === c.value} onChange={() => setThemeChoice(c.value)} className="sr-only" />
            <span className="block text-sm font-medium text-slate-900 dark:text-white">{c.label}</span>
            <span className={`mt-0.5 block ${mutedText}`}>{c.detail}</span>
          </label>
        ))}
      </fieldset>
      <p className={`mt-4 ${mutedText}`}>The sun and moon button at the top of the site switches between light and dark too.</p>
    </Panel>
  );
}
