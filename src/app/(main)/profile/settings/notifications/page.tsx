'use client';

import Link from 'next/link';
import { useSettings } from '@/components/settings/SettingsProvider';
import { LoadFailed, Panel, PanelSkeleton, SwitchRow, linkText, mutedText } from '@/components/settings/ui';
import { ALWAYS_ON_NOTIFICATIONS, OPTIONAL_NOTIFICATIONS } from '@/lib/settings';
import type { NotificationKind } from '@/lib/notifications';

export default function NotificationSettingsPage() {
  const { loading, settings, saving, saveSettings } = useSettings();

  if (loading) return <PanelSkeleton />;
  if (!settings) return <LoadFailed what="your notification choices" />;

  const muted = settings.muted_notifications;
  const setOn = (kind: NotificationKind, on: boolean) =>
    saveSettings({ muted_notifications: on ? muted.filter((k) => k !== kind) : [...muted.filter((k) => k !== kind), kind] });

  return (
    <>
      <p className={mutedText}>
        These appear under the bell at the top of the site. Turning one off stops new ones; <Link href="/notifications" className={linkText}>earlier ones</Link> stay.
        We don&apos;t send them by email.
      </p>

      {OPTIONAL_NOTIFICATIONS.map((group) => (
        <Panel key={group.title} title={group.title} flush>
          {group.options.map((option) => (
            <SwitchRow
              key={option.kind}
              label={option.label}
              detail={option.detail}
              checked={!muted.includes(option.kind)}
              disabled={saving}
              onChange={(on) => setOn(option.kind, on)}
            />
          ))}
        </Panel>
      ))}

      <Panel title="Always on" intro="You need these to finish a deal or keep your account in order, so they can't be turned off.">
        <ul className={`ml-5 list-disc space-y-1 ${mutedText}`}>
          {ALWAYS_ON_NOTIFICATIONS.map((text) => <li key={text}>{text}</li>)}
        </ul>
      </Panel>
    </>
  );
}
