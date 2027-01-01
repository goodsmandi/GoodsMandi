'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useToast } from '@/components/ui/Toast';
import { useSettings, type SettingsProfile } from '@/components/settings/SettingsProvider';
import { LoadFailed, Panel, PanelSkeleton, linkText, mutedText } from '@/components/settings/ui';
import { errorMessage } from '@/lib/utils';
import { PHOTO_CACHE_SECONDS, PHOTO_PICK_MAX_MB, STORAGE_MAX_BYTES, prepareImage } from '@/lib/images';

const PHOTO_BUCKET = 'profile-photos';
// Profile photos show at most 80px wide; 512px stays sharp on high-density screens
const PROFILE_PHOTO_MAX_SIDE = 512;
const NAME_MIN = 2;
const NAME_MAX = 60;
const BRANCH_MAX = 60;
const YEARS = [1, 2, 3, 4, 5];

// The file's path inside the bucket, if the photo is in this person's own folder
function ownPhotoPath(url: string | null, userId: string): string | null {
  const marker = `/object/public/${PHOTO_BUCKET}/`;
  const at = url?.indexOf(marker) ?? -1;
  if (!url || at < 0) return null;
  const path = url.slice(at + marker.length).split('?')[0];
  return path.startsWith(`${userId}/`) ? path : null;
}

export default function ProfileSettingsPage() {
  const { loading, userId, profile } = useSettings();
  if (loading) return <PanelSkeleton />;
  if (!profile || !userId) return <LoadFailed what="your profile" />;
  return <ProfileForm userId={userId} profile={profile} />;
}

function ProfileForm({ userId, profile }: { userId: string; profile: SettingsProfile }) {
  const router = useRouter();
  const { showToast } = useToast();
  const { supabase, setProfile } = useSettings();

  const [name, setName] = useState(profile.name ?? '');
  const [year, setYear] = useState(profile.year_of_study);
  const [branch, setBranch] = useState(profile.branch_course ?? '');
  const [photoUrl, setPhotoUrl] = useState(profile.profile_photo_url);
  const [newPhoto, setNewPhoto] = useState<File | null>(null);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const photoPreview = useMemo(() => (newPhoto ? URL.createObjectURL(newPhoto) : null), [newPhoto]);
  useEffect(() => () => {
    if (photoPreview) URL.revokeObjectURL(photoPreview);
  }, [photoPreview]);

  const dirty =
    newPhoto !== null ||
    photoUrl !== profile.profile_photo_url ||
    name.trim() !== (profile.name ?? '') ||
    year !== profile.year_of_study ||
    branch.trim() !== (profile.branch_course ?? '');

  // Closing or reloading the tab with unsaved changes asks first
  useEffect(() => {
    if (!dirty) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);

  const discard = () => {
    setName(profile.name ?? '');
    setYear(profile.year_of_study);
    setBranch(profile.branch_course ?? '');
    setPhotoUrl(profile.profile_photo_url);
    setNewPhoto(null);
    setError(null);
  };

  const pickPhoto = (file: File | undefined) => {
    setError(null);
    if (!file) return;
    if (!file.type.startsWith('image/')) return setError('Choose an image file.');
    if (file.size > PHOTO_PICK_MAX_MB * 1024 * 1024) return setError(`Photo must be under ${PHOTO_PICK_MAX_MB} MB.`);
    setNewPhoto(file);
  };

  const removePhoto = () => {
    setNewPhoto(null);
    setPhotoUrl(null);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (name.trim().length < NAME_MIN) return setError('Enter your name.');

    setSaving(true);
    let uploadedPath: string | null = null;
    try {
      let nextPhotoUrl = photoUrl;
      if (newPhoto) {
        const image = await prepareImage(newPhoto, PROFILE_PHOTO_MAX_SIDE);
        if (image.body.size > STORAGE_MAX_BYTES) throw new Error('That photo is too large. Try a JPEG or PNG under 5 MB.');
        uploadedPath = `${userId}/${crypto.randomUUID()}.${image.extension}`;
        const { error: uploadError } = await supabase.storage
          .from(PHOTO_BUCKET)
          .upload(uploadedPath, image.body, { contentType: image.contentType, cacheControl: PHOTO_CACHE_SECONDS });
        if (uploadError) throw uploadError;
        nextPhotoUrl = supabase.storage.from(PHOTO_BUCKET).getPublicUrl(uploadedPath).data.publicUrl;
      }

      const updates = {
        name: name.trim(),
        year_of_study: year,
        branch_course: branch.trim() || null,
        profile_photo_url: nextPhotoUrl,
      };
      const { error: updateError } = await supabase.from('profiles').update(updates).eq('id', userId);
      if (updateError) throw updateError;

      // The old photo has a public link, so don't leave it behind. The profile is saved by
      // now, so a failure here isn't worth an error message.
      const oldPath = nextPhotoUrl !== profile.profile_photo_url ? ownPhotoPath(profile.profile_photo_url, userId) : null;
      if (oldPath) await supabase.storage.from(PHOTO_BUCKET).remove([oldPath]).catch(() => undefined);

      setProfile({ ...profile, ...updates });
      setName(updates.name);
      setBranch(updates.branch_course ?? '');
      setPhotoUrl(nextPhotoUrl);
      setNewPhoto(null);
      showToast('Profile saved', 'success');
      router.refresh();
    } catch (err) {
      if (uploadedPath) await supabase.storage.from(PHOTO_BUCKET).remove([uploadedPath]);
      setError(errorMessage(err, "Couldn't save your profile. Please try again."));
    } finally {
      setSaving(false);
    }
  };

  const shownPhoto = photoPreview ?? photoUrl;
  const rating = Number(profile.rating_avg ?? 0);
  const initial = name.trim().charAt(0).toUpperCase() || '?';
  const face = (size: string, text: string) => (
    <div className={`flex ${size} shrink-0 items-center justify-center overflow-hidden rounded-full border border-slate-300 bg-slate-100 dark:border-slate-700 dark:bg-slate-800`}>
      {shownPhoto ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={shownPhoto} alt="" className="h-full w-full object-cover" />
      ) : (
        <span className={`${text} font-semibold text-slate-700 dark:text-slate-300`}>{initial}</span>
      )}
    </div>
  );

  return (
    <>
      <Panel title="Your details" intro="Logged-in students see these on your profile and next to your items and offers.">
        <form onSubmit={handleSave} className="space-y-5">
          {error && (
            <div role="alert" className="rounded-md border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">{error}</div>
          )}

          <fieldset disabled={saving} className="space-y-5">
            <div className="flex items-center gap-4">
              {face('h-20 w-20', 'text-2xl')}
              <div>
                <div className="flex flex-wrap gap-2">
                  <label className="btn-secondary cursor-pointer px-3 py-1.5 text-sm focus-within:ring-2 focus-within:ring-emerald-500">
                    {shownPhoto ? 'Change photo' : 'Add photo'}
                    <input
                      type="file"
                      accept="image/*"
                      className="sr-only"
                      onChange={(e) => {
                        pickPhoto(e.target.files?.[0]);
                        e.target.value = '';
                      }}
                    />
                  </label>
                  {shownPhoto && <button type="button" onClick={removePhoto} className="btn-ghost px-3 py-1.5 text-sm">Remove</button>}
                </div>
                <p className={`mt-2 ${mutedText}`}>A clear photo of your face helps people find you when you meet.</p>
              </div>
            </div>

            <div className="space-y-2">
              <label htmlFor="name" className="text-sm font-medium text-slate-800 dark:text-slate-200">Name</label>
              <input id="name" type="text" maxLength={NAME_MAX} autoComplete="name" className="input-field" value={name} onChange={(e) => setName(e.target.value)} />
              <p className={mutedText}>Use the name on your college ID, so the other person knows who to expect.</p>
            </div>

            <div className="space-y-2">
              <span id="year-label" className="text-sm font-medium text-slate-800 dark:text-slate-200">Year of study</span>
              <div role="group" aria-labelledby="year-label" className="flex flex-wrap gap-2">
                {YEARS.map((y) => (
                  <button
                    key={y}
                    type="button"
                    aria-pressed={year === y}
                    onClick={() => setYear(y)}
                    className={`h-10 w-12 rounded-md border text-sm transition-colors ${
                      year === y
                        ? 'border-brand-500 bg-brand-500/10 text-slate-900 dark:text-white'
                        : 'border-slate-300 bg-slate-50 text-slate-700 hover:border-slate-400 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300 dark:hover:border-slate-500'
                    }`}
                  >
                    {y}
                  </button>
                ))}
              </div>
            </div>

            <div className="space-y-2">
              <label htmlFor="branch" className="text-sm font-medium text-slate-800 dark:text-slate-200">Branch / course</label>
              <input id="branch" type="text" maxLength={BRANCH_MAX} placeholder="e.g. B.Tech CSE" className="input-field" value={branch} onChange={(e) => setBranch(e.target.value)} />
            </div>
          </fieldset>

          <div className="flex items-center justify-end gap-2">
            {dirty && !saving && <button type="button" onClick={discard} className="btn-ghost">Discard changes</button>}
            <button type="submit" className="btn-primary" disabled={!dirty || saving}>{saving ? 'Saving...' : 'Save changes'}</button>
          </div>
        </form>
      </Panel>

      <Panel title="How other students see you" intro={dirty ? 'A preview. It goes live when you save.' : undefined}>
        <div className="flex items-center gap-4 rounded-lg border border-slate-200 p-4 dark:border-slate-800">
          {face('h-14 w-14', 'text-xl')}
          <div className="min-w-0">
            <div className="truncate font-semibold text-slate-900 dark:text-white">{name.trim() || 'Student'}</div>
            <div className={`truncate ${mutedText}`}>
              {[year && `Year ${year}`, branch.trim()].filter(Boolean).join(', ') || 'No year or course yet'}
            </div>
            <div className={mutedText}>
              {rating > 0 ? `Rated ${rating.toFixed(1)} out of 5` : 'No ratings yet'}, {profile.total_items_sold ?? 0} sold
            </div>
          </div>
        </div>
        <p className={`mt-3 ${mutedText}`}>
          Your email is never shown to other students. <Link href="/profile/settings/privacy" className={linkText}>See who sees what</Link>.
        </p>
      </Panel>
    </>
  );
}
