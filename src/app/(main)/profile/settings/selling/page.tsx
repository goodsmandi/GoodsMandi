'use client';

import { useEffect, useState } from 'react';
import { useSettings } from '@/components/settings/SettingsProvider';
import { LinkRow, LoadFailed, Panel, PanelSkeleton, mutedText } from '@/components/settings/ui';
import { DEFAULT_DESCRIPTION_MAX } from '@/lib/settings';
import { MIN_BID_PERCENTAGE } from '@/lib/constants';

const EXAMPLES = ['Can meet near the library after 4 pm.', 'Pickup from the hostel, weekends only.', 'UPI or cash when we meet.'];

export default function SellingSettingsPage() {
  const { supabase, loading, userId, settings, saving, saveSettings } = useSettings();
  const [counts, setCounts] = useState<{ active: number; expired: number } | null>(null);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    const mine = () => supabase.from('listings').select('id', { count: 'exact', head: true }).eq('seller_id', userId);
    Promise.all([mine().eq('status', 'active'), mine().eq('status', 'removed').eq('removed_reason', 'expired')]).then(([active, expired]) => {
      if (!cancelled && !active.error && !expired.error) setCounts({ active: active.count ?? 0, expired: expired.count ?? 0 });
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, userId]);

  if (loading) return <PanelSkeleton />;

  return (
    <>
      {settings ? (
        <UsualLineForm key={settings.default_description ?? ''} saved={settings.default_description ?? ''} saving={saving} onSave={(line) => saveSettings({ default_description: line || null }, 'Saved')} />
      ) : (
        <LoadFailed what="your selling settings" />
      )}

      <Panel title="Your items" flush>
        <LinkRow
          href="/listings/my"
          label="My listings"
          detail={
            counts
              ? `${counts.active} of 20 for sale${counts.expired > 0 ? `, ${counts.expired} expired and waiting to be renewed` : ''}`
              : 'Everything you have for sale, sold or taken down'
          }
        />
        <LinkRow href="/profile/settings/privacy" label="Who can see your items" detail="Choose whether people who aren't logged in can see them." />
        <LinkRow href="/profile/settings/notifications" label="Bid notifications" detail="Choose which bids you hear about." />
      </Panel>

      <Panel title="How selling works">
        <ul className={`ml-5 list-disc space-y-1 ${mutedText}`}>
          <li>Buyers can bid from {Math.round(MIN_BID_PERCENTAGE * 100)}% of your price. Everyone logged in sees the bids, and you choose which one to accept.</li>
          <li>You can have 20 items for sale at once and post 10 a day.</li>
          <li>An item comes down after 60 days if it has had no bids for the last 14. You can renew it in one tap.</li>
        </ul>
      </Panel>
    </>
  );
}

function UsualLineForm({ saved, saving, onSave }: { saved: string; saving: boolean; onSave: (line: string) => void }) {
  const [line, setLine] = useState(saved);
  const trimmed = line.trim();

  return (
    <Panel title="Your usual line" intro="We put this in the description of every new item you list, so you don't have to retype when and where you can meet. You can still edit it for each item.">
      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSave(trimmed);
        }}
        className="space-y-3"
      >
        <div className="flex items-baseline justify-between">
          <label htmlFor="usual-line" className="text-sm font-medium text-slate-800 dark:text-slate-200">Line to add</label>
          <span className="text-xs text-slate-500">{line.length}/{DEFAULT_DESCRIPTION_MAX}</span>
        </div>
        <input id="usual-line" type="text" maxLength={DEFAULT_DESCRIPTION_MAX} placeholder={EXAMPLES[0]} className="input-field" value={line} onChange={(e) => setLine(e.target.value)} disabled={saving} />
        {!trimmed && (
          <div className="flex flex-wrap items-center gap-2">
            <span className={mutedText}>Try:</span>
            {EXAMPLES.map((example) => (
              <button key={example} type="button" onClick={() => setLine(example)} className="rounded-full border border-slate-300 px-3 py-1 text-xs text-slate-700 hover:border-slate-400 dark:border-slate-700 dark:text-slate-300 dark:hover:border-slate-500">
                {example}
              </button>
            ))}
          </div>
        )}
        <p className={mutedText}>Logged-in students can read it. Leave out your phone number and room number.</p>
        <div className="flex justify-end">
          <button type="submit" className="btn-primary" disabled={saving || trimmed === saved}>{saving ? 'Saving...' : !trimmed && saved ? 'Remove line' : 'Save'}</button>
        </div>
      </form>
    </Panel>
  );
}
