'use client';

import { useSyncExternalStore } from 'react';
import Link from 'next/link';
import { useSettings } from '@/components/settings/SettingsProvider';
import { LinkRow, LoadFailed, mutedText } from '@/components/settings/ui';
import { OPTIONAL_NOTIFICATION_COUNT, SETTINGS_SECTIONS } from '@/lib/settings';
import { getThemeChoice, subscribeToTheme } from '@/lib/theme';

const THEME_LABEL = { light: 'Light', dark: 'Dark', system: 'Matches your device' };

export default function SettingsOverviewPage() {
  const { loading, email, isAdmin, profile, settings } = useSettings();
  const theme = useSyncExternalStore(subscribeToTheme, getThemeChoice, () => null);

  const missing = profile
    ? [
        !profile.profile_photo_url && 'a photo',
        !profile.year_of_study && 'your year',
        !profile.branch_course?.trim() && 'your course',
      ].filter((x): x is string => !!x)
    : [];

  // What each section is set to right now, where there is something to say
  const current: Record<string, string | null> = {
    profile: missing.length > 0 ? `Add ${missing.join(', ').replace(/, ([^,]*)$/, ' and $1')}` : null,
    notifications: settings
      ? settings.muted_notifications.length === 0
        ? 'Everything is on'
        : `${OPTIONAL_NOTIFICATION_COUNT - settings.muted_notifications.length} of ${OPTIONAL_NOTIFICATION_COUNT} optional ones on`
      : null,
    privacy: settings
      ? `${settings.show_listings_publicly ? 'Anyone can see your items' : 'Only students see your items'}. "Seen" is ${settings.share_read_receipts ? 'on' : 'off'}.`
      : null,
    selling: settings?.default_description ? `"${settings.default_description}"` : null,
    appearance: theme && THEME_LABEL[theme],
  };

  return (
    <>
      {loading ? (
        <div className="glass-card flex items-center gap-4 p-5" aria-busy="true">
          <div className="skeleton h-14 w-14 rounded-full" />
          <div className="flex-1 space-y-2">
            <div className="skeleton h-5 w-1/3" />
            <div className="skeleton h-4 w-1/2" />
          </div>
        </div>
      ) : profile ? (
        <div className="glass-card flex items-center gap-4 p-5">
          <div className="flex h-14 w-14 shrink-0 items-center justify-center overflow-hidden rounded-full border border-slate-300 bg-slate-100 dark:border-slate-700 dark:bg-slate-800">
            {profile.profile_photo_url ? (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={profile.profile_photo_url} alt="" className="h-full w-full object-cover" />
            ) : (
              <span className="text-xl font-semibold text-slate-700 dark:text-slate-300">{profile.name?.charAt(0).toUpperCase() || '?'}</span>
            )}
          </div>
          <div className="min-w-0 flex-1">
            <div className="truncate font-semibold text-slate-900 dark:text-white">{profile.name}</div>
            <div className={`truncate ${mutedText}`}>{email}</div>
          </div>
          {isAdmin && <Link href="/admin" className="btn-secondary shrink-0 px-3 py-1.5 text-sm">Admin</Link>}
        </div>
      ) : (
        <LoadFailed what="your profile" />
      )}

      <div className="glass-card divide-y divide-slate-200 overflow-hidden dark:divide-slate-800">
        {SETTINGS_SECTIONS.map((s) => (
          <LinkRow key={s.slug} href={`/profile/settings/${s.slug}`} label={s.label} detail={current[s.slug] ?? s.summary} />
        ))}
      </div>
    </>
  );
}
