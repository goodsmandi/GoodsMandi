'use client';

// Loads what the Settings pages share once, so moving between them is instant.

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/utils';
import { DEFAULT_SETTINGS, SETTINGS_COLUMNS, type UserSettings } from '@/lib/settings';

export type SettingsProfile = {
  name: string;
  year_of_study: number | null;
  branch_course: string | null;
  profile_photo_url: string | null;
  verified: boolean | null;
  rating_avg: number | string | null;
  total_items_sold: number | null;
  warning_count: number | null;
  banned: boolean | null;
  created_at: string;
};

const PROFILE_COLUMNS =
  'name, year_of_study, branch_course, profile_photo_url, verified, rating_avg, total_items_sold, warning_count, banned, created_at';

type SettingsContextValue = {
  supabase: ReturnType<typeof createClient>;
  loading: boolean;
  userId: string | null;
  email: string;
  isAdmin: boolean;
  /** Null while loading, or when it couldn't be loaded */
  profile: SettingsProfile | null;
  setProfile: (profile: SettingsProfile) => void;
  /** Null while loading, or when they couldn't be loaded. Never guess: a wrong switch misleads. */
  settings: UserSettings | null;
  saving: boolean;
  /** Saves and shows the change at once; puts it back if saving fails */
  saveSettings: (patch: Partial<UserSettings>, done?: string) => Promise<boolean>;
  reload: () => void;
};

const SettingsContext = createContext<SettingsContextValue | null>(null);

export function useSettings() {
  const value = useContext(SettingsContext);
  if (!value) throw new Error('useSettings must be used inside SettingsProvider');
  return value;
}

export function SettingsProvider({ children }: { children: React.ReactNode }) {
  const router = useRouter();
  const { showToast } = useToast();
  const [supabase] = useState(() => createClient());
  const [loading, setLoading] = useState(true);
  const [attempt, setAttempt] = useState(0);
  const [userId, setUserId] = useState<string | null>(null);
  const [email, setEmail] = useState('');
  const [isAdmin, setIsAdmin] = useState(false);
  const [profile, setProfile] = useState<SettingsProfile | null>(null);
  const [settings, setSettings] = useState<UserSettings | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      const { data: { user } } = await supabase.auth.getUser();
      if (cancelled) return;
      if (!user) {
        router.replace('/login?next=/profile/settings');
        return;
      }
      const [profileRes, settingsRes, adminRes] = await Promise.all([
        supabase.from('profiles').select(PROFILE_COLUMNS).eq('id', user.id).maybeSingle(),
        supabase.from('user_settings').select(SETTINGS_COLUMNS).eq('user_id', user.id).maybeSingle(),
        supabase.rpc('is_admin'),
      ]);
      if (cancelled) return;
      setUserId(user.id);
      setEmail(user.email ?? '');
      setProfile((profileRes.data as SettingsProfile | null) ?? null);
      setSettings(settingsRes.error ? null : ((settingsRes.data as UserSettings | null) ?? DEFAULT_SETTINGS));
      setIsAdmin(adminRes.data === true);
      setLoading(false);
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [supabase, router, attempt]);

  const reload = useCallback(() => {
    setLoading(true);
    setAttempt((n) => n + 1);
  }, []);

  const saveSettings = useCallback(
    async (patch: Partial<UserSettings>, done?: string) => {
      if (!userId || !settings) return false;
      const before = settings;
      setSettings({ ...settings, ...patch });
      setSaving(true);
      const { error } = await supabase.from('user_settings').upsert({ user_id: userId, ...patch }, { onConflict: 'user_id' });
      setSaving(false);
      if (error) {
        setSettings(before);
        showToast(errorMessage(error, "Couldn't save that. Please try again."), 'error');
        return false;
      }
      if (done) showToast(done, 'success');
      return true;
    },
    [supabase, userId, settings, showToast]
  );

  const value = useMemo(
    () => ({ supabase, loading, userId, email, isAdmin, profile, setProfile, settings, saving, saveSettings, reload }),
    [supabase, loading, userId, email, isAdmin, profile, settings, saving, saveSettings, reload]
  );

  return <SettingsContext.Provider value={value}>{children}</SettingsContext.Provider>;
}
