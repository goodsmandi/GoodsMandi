'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useToast } from '@/components/ui/Toast';
import BlockedPeople from '@/components/settings/BlockedPeople';
import { useSettings } from '@/components/settings/SettingsProvider';
import { LinkRow, LoadFailed, Panel, PanelSkeleton, SwitchRow, formatDate, linkText, mutedText } from '@/components/settings/ui';
import { errorMessage } from '@/lib/utils';
import { PRIVACY_NOTICE_VERSION, REQUEST_RESPONSE_DAYS } from '@/lib/legal';

const WHO_SEES_WHAT: { what: string; who: string }[] = [
  { what: 'Your name, photo, year, course and rating', who: 'Logged-in students' },
  { what: 'Item descriptions', who: 'Logged-in students' },
  { what: 'Your bids, with your name', who: 'Logged-in students, while the item is for sale. Visitors only see the highest amount and the number of bids.' },
  { what: 'Chats and chat photos', who: 'The two of you. Moderators only see what is included in a report.' },
  { what: 'Your college email', who: 'You and GoodsMandi admins. Never other students.' },
];

type Consent = { notice_version: string; accepted_at: string };

export default function PrivacySettingsPage() {
  const { supabase, loading, userId, settings, saving, saveSettings } = useSettings();
  const { showToast } = useToast();
  const [consent, setConsent] = useState<Consent | null>(null);
  const [downloading, setDownloading] = useState(false);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    supabase
      .from('consent_records')
      .select('notice_version, accepted_at')
      .eq('user_id', userId)
      .order('accepted_at', { ascending: false })
      .limit(1)
      .maybeSingle()
      .then(({ data }) => {
        if (!cancelled) setConsent(data as Consent | null);
      });
    return () => {
      cancelled = true;
    };
  }, [supabase, userId]);

  // A copy of everything we hold about you, as a file
  const handleDownloadData = async () => {
    setDownloading(true);
    const { data, error } = await supabase.rpc('export_my_data');
    setDownloading(false);
    if (error || !data) {
      showToast(errorMessage(error, "Couldn't prepare your data. Please try again."), 'error');
      return;
    }
    const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
    const link = document.createElement('a');
    link.href = url;
    link.download = `goodsmandi-my-data-${new Date().toISOString().slice(0, 10)}.json`;
    link.click();
    URL.revokeObjectURL(url);
    showToast('Your data was downloaded', 'success');
  };

  if (loading) return <PanelSkeleton />;

  // Items only become public once the seller has agreed to the notice that says so
  const agreedToCurrent = consent?.notice_version === PRIVACY_NOTICE_VERSION;

  return (
    <>
      {settings ? (
        <Panel title="Your choices" flush>
          <SwitchRow
            label="Show my items to people who aren't logged in"
            detail={
              <>
                Anyone can see the photos, title, price and category, which brings in more buyers. They never see your name or the description.
                {consent && !agreedToCurrent && ' Your items stay hidden from them until you agree to the latest Privacy Notice.'}
              </>
            }
            checked={settings.show_listings_publicly}
            disabled={saving}
            onChange={(on) => saveSettings({ show_listings_publicly: on }, on ? 'Anyone can see your items' : 'Only logged-in students see your items')}
          />
          <SwitchRow
            label={'Show when I\'ve seen a message'}
            detail={'The other person sees blue "Seen" ticks once you open the chat. If you turn this off, you won\'t see theirs either.'}
            checked={settings.share_read_receipts}
            disabled={saving}
            onChange={(on) => saveSettings({ share_read_receipts: on })}
          />
          <SwitchRow
            label="Show when I'm typing or in a chat"
            detail={'The other person sees "Typing" and "In this chat now" while you have that chat open. If you turn this off, you won\'t see theirs either.'}
            checked={settings.share_activity}
            disabled={saving}
            onChange={(on) => saveSettings({ share_activity: on })}
          />
        </Panel>
      ) : (
        <LoadFailed what="your privacy choices" />
      )}

      <BlockedPeople />

      <Panel title="Who sees what" flush>
        <dl className="divide-y divide-slate-200 dark:divide-slate-800">
          {WHO_SEES_WHAT.map((row) => (
            <div key={row.what} className="gap-4 px-5 py-3 text-sm sm:grid sm:grid-cols-2">
              <dt className="font-medium text-slate-900 dark:text-slate-100">{row.what}</dt>
              <dd className="text-slate-600 dark:text-slate-400">{row.who}</dd>
            </div>
          ))}
        </dl>
      </Panel>

      <Panel title="Download my data" intro="One file with your profile, settings, items, bids, messages, chat choices, ratings, reports you made, notifications and consent history. Photos are listed as links.">
        <button type="button" onClick={handleDownloadData} disabled={downloading} className="btn-secondary px-4 py-2 text-sm">
          {downloading ? 'Preparing...' : 'Download'}
        </button>
        <p className={`mt-3 ${mutedText}`}>It contains private messages, so keep it somewhere safe. The file is JSON, which opens in any text editor.</p>
      </Panel>

      <Panel title="Your consent and requests" flush>
        {consent && (
          <p className={`px-5 py-4 ${mutedText}`}>
            You agreed to the Terms and the Privacy Notice on {formatDate(consent.accepted_at)}
            {agreedToCurrent ? '.' : '. They have changed since then, and we will ask you again when you go back to the site.'} To withdraw,{' '}
            <Link href="/profile/settings/account" className={linkText}>delete your account</Link>.
          </p>
        )}
        <LinkRow href="/privacy/request" label="Privacy request or complaint" detail={`Ask us to correct or erase something, or complain. We reply within ${REQUEST_RESPONSE_DAYS} days.`} />
        <LinkRow href="/privacy" label="Privacy Notice" detail="Everything we collect, why, and how long we keep it." />
      </Panel>
    </>
  );
}
