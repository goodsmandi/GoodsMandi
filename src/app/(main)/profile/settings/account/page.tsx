'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/ui/Toast';
import { Modal } from '@/components/ui/Modal';
import { useSettings } from '@/components/settings/SettingsProvider';
import { clearDrafts } from '@/lib/chat';
import { clearListingDrafts } from '@/lib/listingDraft';
import { LinkRow, Panel, PanelSkeleton, formatDate, linkText, mutedText } from '@/components/settings/ui';

type Counts = { listings: number; offers: number; bought: number; ratings: number };

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default function AccountSettingsPage() {
  const router = useRouter();
  const { showToast } = useToast();
  const { supabase, loading, userId, email, isAdmin, profile } = useSettings();
  const [counts, setCounts] = useState<Counts | null>(null);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleteText, setDeleteText] = useState('');
  const [deleting, setDeleting] = useState(false);

  useEffect(() => {
    if (!userId) return;
    let cancelled = false;
    const head = { count: 'exact' as const, head: true };
    Promise.all([
      supabase.from('listings').select('id', head).eq('seller_id', userId),
      supabase.from('bids').select('id', head).eq('bidder_id', userId),
      supabase.from('listings').select('id', head).eq('selected_bidder_id', userId).eq('status', 'sold'),
      supabase.from('ratings').select('id', head).eq('rated_user_id', userId),
    ]).then((results) => {
      if (cancelled || results.some((r) => r.error)) return;
      const [listings, offers, bought, ratings] = results.map((r) => r.count ?? 0);
      setCounts({ listings, offers, bought, ratings });
    });
    return () => {
      cancelled = true;
    };
  }, [supabase, userId]);

  const handleLogout = async () => {
    // Only this device: others are listed under Login and security
    const { error } = await supabase.auth.signOut({ scope: 'local' });
    if (error) {
      showToast(error.message, 'error');
      return;
    }
    clearDrafts();
    await clearListingDrafts();
    showToast('Logged out', 'success');
    router.push('/');
    router.refresh();
  };

  const handleDeleteAccount = async () => {
    setDeleting(true);
    // The delete-account function removes your photo files, then the account with its
    // listings, offers, messages, ratings and notifications
    const { error } = await supabase.functions.invoke('delete-account', { method: 'POST' });
    if (error) {
      setDeleting(false);
      let message = "Couldn't delete your account. Please try again.";
      try {
        const body = await (error as { context?: Response }).context?.json();
        if (body?.error) message = body.error;
      } catch {
        // keep the general message
      }
      showToast(message, 'error');
      return;
    }
    await supabase.auth.signOut().catch(() => undefined);
    clearDrafts();
    await clearListingDrafts();
    router.replace('/');
    router.refresh();
  };

  if (loading) return <PanelSkeleton />;

  const warnings = profile?.warning_count ?? 0;
  const rating = Number(profile?.rating_avg ?? 0);
  const facts: [string, React.ReactNode][] = [
    ['College email', <span key="email" className="break-all">{email}</span>],
    ...(profile ? ([['Member since', formatDate(profile.created_at)]] as [string, React.ReactNode][]) : []),
    ...(counts && profile
      ? ([
          ['Sold and bought', `${plural(profile.total_items_sold ?? 0, 'item')} sold, ${counts.bought} bought`],
          ['Rating', counts.ratings > 0 ? `${rating.toFixed(1)} out of 5, from ${plural(counts.ratings, 'rating')}` : 'None yet. You get one after a sale or purchase.'],
        ] as [string, React.ReactNode][])
      : []),
  ];

  return (
    <>
      <Panel title="Your account" flush>
        <dl className="divide-y divide-slate-200 dark:divide-slate-800">
          {facts.map(([label, value]) => (
            <div key={label} className="gap-4 px-5 py-3 text-sm sm:grid sm:grid-cols-[10rem_minmax(0,1fr)]">
              <dt className="text-slate-600 dark:text-slate-400">{label}</dt>
              <dd className="font-medium text-slate-900 dark:text-slate-100">{value}</dd>
            </div>
          ))}
        </dl>
        <p className={`px-5 py-4 ${mutedText}`}>Your account is tied to your college email, which shows that you are a student, so the email can&apos;t be changed.</p>
        {isAdmin && <LinkRow href="/admin" label="Admin dashboard" />}
      </Panel>

      {profile && (
        <Panel title="Your record">
          <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
            {profile.banned ? 'Your account is restricted' : warnings === 0 ? 'In good standing, with no warnings' : `${warnings} of 3 warnings`}
          </p>
          <p className={`mt-1 ${mutedText}`}>
            {profile.banned
              ? 'Your listings are hidden and you can\'t post or bid.'
              : 'You get a warning when a moderator confirms a report about you. At 3, your account is restricted.'}{' '}
            {(profile.banned || warnings > 0) && <>If you think this is a mistake, <Link href="/profile/settings/help" className={linkText}>write to us</Link>.</>}
          </p>
        </Panel>
      )}

      <Panel title="Log out" intro="Logs out this device only.">
        <div className="flex flex-wrap items-center gap-4">
          <button type="button" onClick={handleLogout} className="btn-secondary px-4 py-2 text-sm">Log out</button>
          <Link href="/profile/settings/security" className={`text-sm ${linkText}`}>See other devices</Link>
        </div>
      </Panel>

      <Panel title="Delete account" intro="Permanently deletes your account and everything in it. It can't be undone.">
        <button type="button" onClick={() => { setDeleteText(''); setDeleteOpen(true); }} className="btn-danger px-4 py-2 text-sm">Delete account</button>
      </Panel>

      <Modal isOpen={deleteOpen} onClose={() => !deleting && setDeleteOpen(false)} title="Delete your account?">
        <div className="space-y-4 text-sm text-slate-700 dark:text-slate-300">
          <p>
            This permanently deletes your profile, photos, {counts ? `${plural(counts.listings, 'listing')}, ${plural(counts.offers, 'bid')}` : 'listings, bids'}, your
            messages and settings, and the ratings you gave and received. It can&apos;t be undone.
          </p>
          <ul className="ml-5 list-disc space-y-1 text-slate-600 dark:text-slate-400">
            <li>Your chats also disappear for the people you were chatting with. Finish any open deals first.</li>
            <li>Reports you made stay, without your name, so moderators can finish reviewing them.</li>
            <li>If you have warnings or a ban, we keep a scrambled copy of your email so they still apply if you sign up again.</li>
            <li>You can&apos;t delete your account while a report about you is waiting for review.</li>
          </ul>
          <p>
            Want a copy first? <Link href="/profile/settings/privacy" className={linkText}>Download your data</Link>.
          </p>
          <label htmlFor="delete-confirm" className="block text-slate-600 dark:text-slate-400">
            Type <span className="font-mono text-slate-900 dark:text-white">DELETE</span> to confirm
          </label>
          <input id="delete-confirm" type="text" autoComplete="off" className="input-field" value={deleteText} onChange={(e) => setDeleteText(e.target.value)} disabled={deleting} />
          <div className="flex justify-end gap-2">
            <button type="button" className="btn-secondary" onClick={() => setDeleteOpen(false)} disabled={deleting}>Cancel</button>
            <button type="button" className="btn-primary bg-red-600 hover:bg-red-500" onClick={handleDeleteAccount} disabled={deleteText !== 'DELETE' || deleting}>
              {deleting ? 'Deleting...' : 'Delete account'}
            </button>
          </div>
        </div>
      </Modal>
    </>
  );
}
