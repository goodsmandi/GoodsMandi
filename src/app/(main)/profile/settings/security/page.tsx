'use client';

import { useCallback, useEffect, useState } from 'react';
import { createClient as createPlainClient } from '@supabase/supabase-js';
import { useToast } from '@/components/ui/Toast';
import { Turnstile, useCaptcha } from '@/components/auth/Turnstile';
import { useSettings } from '@/components/settings/SettingsProvider';
import { Panel, PanelSkeleton, mutedText } from '@/components/settings/ui';
import { errorMessage, timeAgo } from '@/lib/utils';
import { describeDevice } from '@/lib/settings';

const PASSWORD_MIN = 8;

type Session = {
  id: string;
  user_agent: string | null;
  signed_in_at: string;
  last_active_at: string;
  is_current: boolean;
};

export default function SecuritySettingsPage() {
  const { loading } = useSettings();
  // Changing the password can log other devices out, so the list below loads again
  const [version, setVersion] = useState(0);
  if (loading) return <PanelSkeleton />;
  return (
    <>
      <PasswordPanel onChanged={() => setVersion((n) => n + 1)} />
      <DevicesPanel key={version} />
      <Panel title="Keep your account safe">
        <ul className={`ml-5 list-disc space-y-1 ${mutedText}`}>
          <li>We never ask for your password, an OTP or a payment in chat or by email. Report anyone who does.</li>
          <li>Use a password you don&apos;t use on any other site.</li>
          <li>Log out when you use a lab or library computer.</li>
        </ul>
      </Panel>
    </>
  );
}

function PasswordPanel({ onChanged }: { onChanged: () => void }) {
  const { supabase, email } = useSettings();
  const { showToast } = useToast();
  const captcha = useCaptcha();
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [logOutOthers, setLogOutOthers] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const close = () => {
    setOpen(false);
    setCurrent('');
    setNext('');
    setConfirm('');
    setShow(false);
    setError(null);
  };

  const captchaReady = () => {
    if (!captcha.enabled || captcha.token) return true;
    setError('Please wait for the security check to finish.');
    return false;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (next.length < PASSWORD_MIN) return setError(`Your new password needs at least ${PASSWORD_MIN} characters.`);
    if (next !== confirm) return setError("The new passwords don't match.");
    if (next === current) return setError('Choose a password that is different from your current one.');
    if (!captchaReady()) return;

    setBusy(true);
    try {
      // Check the current password with a separate client, so this login stays as it is.
      // Otherwise anyone who finds the page open could take over the account.
      const checker = createPlainClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!, {
        auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: 'gm-password-check' },
      });
      const { error: checkError } = await checker.auth.signInWithPassword({
        email,
        password: current,
        options: { captchaToken: captcha.authToken },
      });
      if (checkError) {
        setError(checkError.code === 'invalid_credentials' ? 'Your current password is wrong.' : checkError.message);
        return;
      }
      await checker.auth.signOut({ scope: 'local' }).catch(() => undefined);

      const { error: updateError } = await supabase.auth.updateUser({ password: next });
      if (updateError) {
        setError(updateError.message);
        return;
      }
      if (logOutOthers) {
        const { error: othersError } = await supabase.auth.signOut({ scope: 'others' });
        showToast(
          othersError ? 'Password changed, but your other devices are still logged in. Log them out below.' : 'Password changed. Other devices are logged out.',
          othersError ? 'error' : 'success'
        );
      } else {
        showToast('Password changed', 'success');
      }
      close();
      onChanged();
    } catch (err) {
      setError(errorMessage(err, "Couldn't change your password. Please try again."));
    } finally {
      setBusy(false);
      captcha.reset();
    }
  };

  const handleEmailLink = async () => {
    setError(null);
    if (!captchaReady()) return;
    setBusy(true);
    const { error: sendError } = await supabase.auth.resetPasswordForEmail(email, {
      redirectTo: `${window.location.origin}/auth/callback?next=/reset-password`,
      captchaToken: captcha.authToken,
    });
    setBusy(false);
    captcha.reset();
    if (sendError) return setError(sendError.message);
    showToast(`We sent a link to ${email}. Open it in this browser.`, 'success');
    close();
  };

  const field = (id: string, label: string, value: string, set: (v: string) => void, autoComplete: string, hint?: string) => (
    <div className="space-y-2">
      <label htmlFor={id} className="text-sm font-medium text-slate-800 dark:text-slate-200">{label}</label>
      <input id={id} type={show ? 'text' : 'password'} autoComplete={autoComplete} required className="input-field" value={value} onChange={(e) => set(e.target.value)} />
      {hint && <p className={mutedText}>{hint}</p>}
    </div>
  );

  return (
    <Panel title="Password" intro={open ? undefined : 'Change it if someone else may know it, or if you use it on another site.'}>
      {!open ? (
        <button type="button" onClick={() => setOpen(true)} className="btn-secondary px-4 py-2 text-sm">Change password</button>
      ) : (
        <form onSubmit={handleSubmit} className="space-y-5">
          {error && (
            <div role="alert" className="rounded-md border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">{error}</div>
          )}
          <fieldset disabled={busy} className="space-y-5">
            {/* Tells password managers which account this is */}
            <input type="text" name="username" autoComplete="username" value={email} readOnly hidden />
            {field('current-password', 'Current password', current, setCurrent, 'current-password')}
            {field('new-password', 'New password', next, setNext, 'new-password', `At least ${PASSWORD_MIN} characters. A few unrelated words are easy to remember and hard to guess.`)}
            {field('confirm-password', 'New password again', confirm, setConfirm, 'new-password')}
            <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
              <input type="checkbox" checked={show} onChange={(e) => setShow(e.target.checked)} className="accent-emerald-600" />
              Show passwords
            </label>
            <label className="flex items-center gap-2 text-sm text-slate-700 dark:text-slate-300">
              <input type="checkbox" checked={logOutOthers} onChange={(e) => setLogOutOthers(e.target.checked)} className="accent-emerald-600" />
              Log out my other devices
            </label>
          </fieldset>
          <Turnstile onToken={captcha.setToken} resetSignal={captcha.resetSignal} appearance="interaction-only" />
          <div className="flex flex-wrap items-center gap-2">
            <button type="submit" className="btn-primary" disabled={busy || !current || !next || !confirm}>{busy ? 'Please wait...' : 'Change password'}</button>
            <button type="button" className="btn-ghost" onClick={close} disabled={busy}>Cancel</button>
            <button type="button" className="text-sm text-emerald-700 hover:underline disabled:opacity-50 dark:text-emerald-400 sm:ml-auto" onClick={handleEmailLink} disabled={busy}>
              Forgot it? Email me a link
            </button>
          </div>
        </form>
      )}
    </Panel>
  );
}

function DevicesPanel() {
  const { supabase } = useSettings();
  const { showToast } = useToast();
  const [sessions, setSessions] = useState<Session[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const { data, error } = await supabase.rpc('my_sessions');
    setFailed(!!error);
    if (!error) setSessions((data as Session[] | null) ?? []);
  }, [supabase]);

  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- state is only set after the query resolves
    load();
  }, [load]);

  const endOne = async (id: string) => {
    setBusy(true);
    const { error } = await supabase.rpc('end_my_session', { p_session: id });
    if (error) showToast(errorMessage(error, "Couldn't log that device out."), 'error');
    else showToast('That device is logged out', 'success');
    await load();
    setBusy(false);
  };

  const endOthers = async () => {
    setBusy(true);
    const { error } = await supabase.auth.signOut({ scope: 'others' });
    if (error) showToast(errorMessage(error, "Couldn't log your other devices out."), 'error');
    else showToast('Your other devices are logged out', 'success');
    await load();
    setBusy(false);
  };

  const others = sessions?.filter((s) => !s.is_current) ?? [];

  return (
    <Panel title="Where you're logged in" intro="Don't recognise one? Log it out, then change your password." flush>
      {failed ? (
        <div className="px-5 py-4 text-sm text-slate-700 dark:text-slate-300">
          Couldn&apos;t load your devices. <button type="button" onClick={load} className="text-emerald-700 hover:underline dark:text-emerald-400">Try again</button>
        </div>
      ) : !sessions ? (
        <div className="space-y-2 p-5" aria-busy="true"><div className="skeleton h-4 w-1/2" /><div className="skeleton h-4 w-1/3" /></div>
      ) : (
        <>
          <ul className="max-h-96 divide-y divide-slate-200 overflow-y-auto dark:divide-slate-800">
            {sessions.map((s) => (
              <li key={s.id} className="flex items-center justify-between gap-4 px-5 py-4">
                <div className="min-w-0">
                  <div className="text-sm font-medium text-slate-900 dark:text-slate-100">
                    {describeDevice(s.is_current ? navigator.userAgent : s.user_agent) ?? 'Device name not recorded'}
                  </div>
                  <div className={`mt-0.5 ${mutedText}`}>
                    {s.is_current ? 'This device' : `Last active ${timeAgo(s.last_active_at)}`}, logged in {timeAgo(s.signed_in_at)}
                  </div>
                </div>
                {s.is_current ? (
                  <span className="badge-success shrink-0">In use</span>
                ) : (
                  <button type="button" onClick={() => endOne(s.id)} disabled={busy} className="btn-secondary shrink-0 px-3 py-1.5 text-sm">Log out</button>
                )}
              </li>
            ))}
          </ul>
          {others.length > 1 && (
            <div className="px-5 py-4">
              <button type="button" onClick={endOthers} disabled={busy} className="btn-danger px-4 py-2 text-sm disabled:opacity-50">Log out all other devices</button>
            </div>
          )}
        </>
      )}
    </Panel>
  );
}
