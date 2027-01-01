'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createClient } from '@/lib/supabase/client';
import {
  CATEGORY_CUSTOM_MAX_LENGTH,
  CATEGORY_OTHER,
  LISTING_CATEGORIES,
  PRODUCT_AGE_BRACKETS,
  PRODUCT_AGE_CUSTOM_MAX_LENGTH,
  PRODUCT_AGE_OTHER,
  MIN_BID_PERCENTAGE,
  PROHIBITED_KEYWORDS,
  isStandardCategory,
} from '@/lib/constants';
import {
  DESCRIPTION_MAX,
  ITEM_CONDITIONS,
  MEETUP_SPOT_MAX,
  MEETUP_TIME_MAX,
  MEETUP_TIME_SUGGESTIONS,
  PRICE_MAX,
  TITLE_MAX,
  TITLE_MIN,
  findFlaggedWords,
} from '@/lib/listingForm';
import { MEETUP_PLACES } from '@/lib/chat';
import { MAX_BID_MULTIPLE, highestAllowedBid, lowestBid } from '@/lib/bids';
import { clearDraft, draftHasContent, loadDraft, saveDraft } from '@/lib/listingDraft';
import { errorMessage, formatPrice, timeAgo } from '@/lib/utils';
import { PHOTO_CACHE_SECONDS, STORAGE_MAX_BYTES, prepareImage } from '@/lib/images';
import { Modal } from '@/components/ui/Modal';
import PhotoUpload, { type PhotoItem, photoFromFile, photoFromUrl } from './PhotoUpload';
import PriceHelp from './PriceHelp';
import ListingPreview from './ListingPreview';

const PHOTO_BUCKET = 'listing-photos';
const LISTING_PHOTO_MAX_SIDE = 1600;
const DESCRIPTION_SNIPPETS = ['Bill available', 'Box included', 'All accessories included', 'No scratches', 'Minor scratches'];

export type ExistingListing = {
  id: string;
  title: string;
  category: string;
  askingPrice: number;
  productAge: string;
  condition: string | null;
  description: string | null;
  meetupSpot: string | null;
  meetupTime: string | null;
  photos: string[];
};

interface ListingFormProps {
  userId: string;
  sellerName: string;
  /** Given on the edit page */
  existing?: ExistingListing;
  /** Edit page: the listing has bids, so only the meet-up details can change */
  lockedByBids?: boolean;
}

type SectionKey = 'photos' | 'title' | 'category' | 'price' | 'condition' | 'age';

function chipClass(active: boolean) {
  return `px-3 py-2 rounded-md border text-sm text-left transition-colors disabled:cursor-not-allowed ${
    active
      ? 'border-brand-500 bg-brand-500/10 text-slate-900 dark:text-white'
      : 'border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-700 dark:text-slate-300 hover:border-slate-400 dark:hover:border-slate-500 hover:text-slate-900 dark:hover:text-white'
  }`;
}

const smallChip =
  'rounded-full border border-slate-300 dark:border-slate-700 px-2.5 py-1 text-xs text-slate-700 dark:text-slate-300 hover:border-slate-400 dark:hover:border-slate-500 hover:text-slate-900 dark:hover:text-white disabled:opacity-50';

function StepHeading({ number, title, done, optional, htmlFor, id }: {
  number: number; title: string; done: boolean; optional?: boolean; htmlFor?: string; id?: string;
}) {
  const Tag = htmlFor ? 'label' : 'h2';
  return (
    <div className="flex items-center gap-2.5">
      <span
        aria-hidden="true"
        className={`flex h-6 w-6 shrink-0 items-center justify-center rounded-full text-xs font-semibold ${
          done ? 'bg-brand-600 text-white' : 'border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-400'
        }`}
      >
        {done ? '✓' : number}
      </span>
      <Tag id={id} htmlFor={htmlFor} className="text-base font-semibold text-slate-900 dark:text-white">
        {title} {optional && <span className="text-sm font-normal text-slate-500">(optional)</span>}
      </Tag>
    </div>
  );
}

// Storage path of one of our public photo URLs, for deleting photos taken off a listing
function storagePath(url: string): string | null {
  const marker = `/object/public/${PHOTO_BUCKET}/`;
  const at = url.indexOf(marker);
  return at === -1 ? null : decodeURIComponent(url.slice(at + marker.length));
}

export default function ListingForm({ userId, sellerName, existing, lockedByBids = false }: ListingFormProps) {
  const router = useRouter();
  const isEdit = !!existing;
  const topRef = useRef<HTMLDivElement>(null);

  const existingIsCustomCategory = !!existing && !isStandardCategory(existing.category);
  const existingIsCustomAge = !!existing && !(PRODUCT_AGE_BRACKETS as readonly string[]).includes(existing.productAge);

  const [photos, setPhotos] = useState<PhotoItem[]>(() => existing?.photos.map(photoFromUrl) ?? []);
  const [title, setTitle] = useState(existing?.title ?? '');
  const [category, setCategory] = useState(existing ? (existingIsCustomCategory ? CATEGORY_OTHER : existing.category) : '');
  const [customCategory, setCustomCategory] = useState(existingIsCustomCategory ? existing!.category : '');
  const [askingPrice, setAskingPrice] = useState(existing ? String(existing.askingPrice) : '');
  const [productAge, setProductAge] = useState(existing ? (existingIsCustomAge ? PRODUCT_AGE_OTHER : existing.productAge) : '');
  const [customProductAge, setCustomProductAge] = useState(existingIsCustomAge ? existing!.productAge : '');
  const [condition, setCondition] = useState(existing?.condition ?? '');
  const [description, setDescription] = useState(existing?.description ?? '');
  const [meetupSpot, setMeetupSpot] = useState(existing?.meetupSpot ?? '');
  const [meetupTime, setMeetupTime] = useState(existing?.meetupTime ?? '');

  const [loading, setLoading] = useState(false);
  const [status, setStatus] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [showMissing, setShowMissing] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  // Words the seller has already been warned about and chose to keep
  const [acknowledgedWords, setAcknowledgedWords] = useState<string | null>(null);

  // Drafts (sell page only): restored once, then saved as the seller types
  const [draftReady, setDraftReady] = useState(isEdit);
  const [restoredAt, setRestoredAt] = useState<number | null>(null);
  const [draftSaved, setDraftSaved] = useState(false);
  const [savedLine, setSavedLine] = useState('');
  const [filledFromSettings, setFilledFromSettings] = useState(false);

  const locked = isEdit && lockedByBids;

  useEffect(() => {
    if (isEdit) return;
    let cancelled = false;
    (async () => {
      const draft = await loadDraft(userId).catch(() => null);
      if (cancelled) return;
      const restored = !!draft && draftHasContent(draft);
      if (draft && restored) {
        setPhotos(draft.photos.map(photoFromFile));
        setTitle(draft.title);
        setCategory(draft.category);
        setCustomCategory(draft.customCategory);
        setAskingPrice(draft.askingPrice);
        setProductAge(draft.productAge);
        setCustomProductAge(draft.customProductAge);
        setCondition(draft.condition);
        setDescription(draft.description);
        setMeetupSpot(draft.meetupSpot);
        setMeetupTime(draft.meetupTime);
        setRestoredAt(draft.savedAt);
      }
      setDraftReady(true);

      // The line saved in Settings > Selling starts the description of a fresh listing.
      // Looked up after the draft, so a slow or failed lookup doesn't hold drafts up.
      const { data } = await createClient().from('user_settings').select('default_description').maybeSingle();
      const line = data?.default_description?.trim() ?? '';
      if (cancelled || !line) return;
      setSavedLine(line);
      if (!restored) {
        setDescription((current) => current || line);
        setFilledFromSettings(true);
      }
    })().catch(() => setDraftReady(true));
    return () => {
      cancelled = true;
    };
  }, [isEdit, userId]);

  const newFiles = photos.flatMap((p) => (p.file ? [p.file] : []));
  useEffect(() => {
    if (isEdit || !draftReady || loading) return;
    const draft = {
      title, category, customCategory, askingPrice, productAge, customProductAge,
      condition, description, meetupSpot, meetupTime, photos: newFiles,
    };
    const timer = setTimeout(async () => {
      if (!draftHasContent(draft, savedLine)) {
        await clearDraft(userId);
        setDraftSaved(false);
        return;
      }
      setDraftSaved(await saveDraft(userId, draft));
    }, 700);
    return () => clearTimeout(timer);
    // newFiles is derived from photos
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isEdit, draftReady, loading, userId, savedLine, photos, title, category, customCategory, askingPrice, productAge, customProductAge, condition, description, meetupSpot, meetupTime]);

  const startOver = async () => {
    await clearDraft(userId);
    setPhotos([]);
    setTitle('');
    setCategory('');
    setCustomCategory('');
    setAskingPrice('');
    setProductAge('');
    setCustomProductAge('');
    setCondition('');
    setDescription(savedLine);
    setFilledFromSettings(!!savedLine);
    setMeetupSpot('');
    setMeetupTime('');
    setRestoredAt(null);
    setDraftSaved(false);
    setError(null);
    setShowMissing(false);
  };

  const price = Number(askingPrice);
  const priceIsValid = askingPrice !== '' && Number.isInteger(price) && price > 0 && price <= PRICE_MAX;
  const flaggedWords = findFlaggedWords(`${title} ${description}`, PROHIBITED_KEYWORDS);
  const meetupWords = findFlaggedWords(`${meetupSpot} ${meetupTime}`, PROHIBITED_KEYWORDS);
  const flaggedKey = flaggedWords.join(',');
  const showFlagWarning = flaggedWords.length > 0 && acknowledgedWords === flaggedKey;

  const done: Record<SectionKey, boolean> = {
    photos: photos.length > 0,
    title: title.trim().length >= TITLE_MIN,
    category: !!category && (category !== CATEGORY_OTHER || customCategory.trim().length > 0),
    price: priceIsValid,
    condition: !!condition,
    age: !!productAge && (productAge !== PRODUCT_AGE_OTHER || customProductAge.trim().length > 0),
  };
  const missingLabels: Record<SectionKey, string> = {
    photos: 'a photo',
    title: `a title (at least ${TITLE_MIN} characters)`,
    category: 'a category',
    price: `a price between ₹1 and ${formatPrice(PRICE_MAX)}`,
    condition: 'the condition',
    age: 'how old it is',
  };
  const missing = (Object.keys(done) as SectionKey[]).filter((key) => !done[key]);
  const requiredCount = Object.keys(done).length;

  const jumpTo = (key: SectionKey) =>
    document.getElementById(`sell-${key}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' });

  const scrollToTop = useCallback(() => topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), []);

  const uploadPhotos = async (supabase: ReturnType<typeof createClient>, uploadedPaths: string[]) => {
    const urls: string[] = [];
    const total = photos.filter((p) => p.file).length;
    let count = 0;
    for (const photo of photos) {
      if (!photo.file) {
        urls.push(photo.url);
        continue;
      }
      count += 1;
      setStatus(`Preparing photo ${count} of ${total}...`);
      // Resized and compressed here, so buyers on mobile data load small files
      const image = await prepareImage(photo.file, LISTING_PHOTO_MAX_SIDE);
      if (image.body.size > STORAGE_MAX_BYTES) {
        throw new Error(`Photo ${count} is too large. Try a JPEG or PNG under 5 MB.`);
      }
      setStatus(`Uploading photo ${count} of ${total}...`);
      const filePath = `${userId}/${crypto.randomUUID()}.${image.extension}`;
      const { error: uploadError } = await supabase.storage
        .from(PHOTO_BUCKET)
        .upload(filePath, image.body, { contentType: image.contentType, cacheControl: PHOTO_CACHE_SECONDS });
      if (uploadError) throw new Error(`Photo ${count} didn't upload: ${uploadError.message}`);
      uploadedPaths.push(filePath);
      urls.push(supabase.storage.from(PHOTO_BUCKET).getPublicUrl(filePath).data.publicUrl);
    }
    return urls;
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (!locked && missing.length > 0) {
      setShowMissing(true);
      jumpTo(missing[0]);
      return;
    }

    // The database refuses these, since nobody reviews the meet-up details
    if (meetupWords.length > 0) {
      setError(`Use the meet-up details only for a place and a time. They mention ${meetupWords.join(', ')}.`);
      scrollToTop();
      return;
    }

    // Ask once before publishing a listing with flagged words
    if (!locked && flaggedWords.length > 0 && acknowledgedWords !== flaggedKey) {
      setAcknowledgedWords(flaggedKey);
      scrollToTop();
      return;
    }

    setLoading(true);
    const supabase = createClient();
    const uploadedPaths: string[] = [];
    // Once the listing points at the new photos, a later hiccup must not delete them
    let saved = false;
    const meetup = {
      meetup_spot: meetupSpot.trim() || null,
      availability_window: meetupTime.trim() || null,
    };

    try {
      setStatus('Checking your account...');
      const { data: userData, error: authError } = await supabase.auth.getUser();
      if (authError || !userData.user) throw new Error('Your session has expired. Log in again to continue.');

      const { data: profile } = await supabase.from('profiles').select('banned').eq('id', userId).single();
      if (profile?.banned) throw new Error('Your account is restricted from creating or changing listings.');

      if (locked) {
        setStatus('Saving...');
        const { data: updated, error: updateError } = await supabase
          .from('listings').update(meetup).eq('id', existing!.id).select('id').maybeSingle();
        if (updateError) throw updateError;
        if (!updated) throw new Error("This listing isn't available any more.");
        router.push(`/listings/${existing!.id}`);
        router.refresh();
        return;
      }

      const photoUrls = await uploadPhotos(supabase, uploadedPaths);
      const details = {
        title: title.trim(),
        description: description.trim() || null,
        category: category === CATEGORY_OTHER ? customCategory.trim() : category,
        asking_price: price,
        product_age: productAge === PRODUCT_AGE_OTHER ? customProductAge.trim() : productAge,
        item_condition: condition,
        photos: photoUrls,
        ...meetup,
      };

      if (isEdit) {
        setStatus('Saving changes...');
        const { data: updated, error: updateError } = await supabase
          .from('listings').update(details).eq('id', existing!.id).select('id').maybeSingle();
        if (updateError) throw updateError;
        if (!updated) throw new Error("This listing isn't available any more.");
        saved = true;
        // Photos taken off the listing aren't needed any more
        const removed = existing!.photos
          .filter((url) => !photoUrls.includes(url))
          .map(storagePath)
          .filter((path): path is string => !!path);
        if (removed.length > 0) await supabase.storage.from(PHOTO_BUCKET).remove(removed).catch(() => undefined);
        router.push(`/listings/${existing!.id}`);
        router.refresh();
        return;
      }

      setStatus('Publishing...');
      const { data: newListing, error: insertError } = await supabase
        .from('listings')
        .insert({ ...details, seller_id: userId, status: 'active' })
        .select('id')
        .single();
      if (insertError) throw insertError;
      saved = true;

      await clearDraft(userId);
      router.push(`/listings/${newListing.id}`);
      router.refresh();
    } catch (err) {
      // Don't leave orphaned photos in storage when nothing was saved
      if (!saved && uploadedPaths.length > 0) {
        await supabase.storage.from(PHOTO_BUCKET).remove(uploadedPaths).catch(() => undefined);
      }
      const fallback = isEdit ? "Couldn't save your changes. Please try again." : "Couldn't publish your listing. Please try again.";
      setError(`${errorMessage(err, fallback)}${draftSaved ? ' Your draft is still saved on this device.' : ''}`);
      scrollToTop();
      setLoading(false);
      setStatus('');
    }
  };

  const previewData = {
    photos,
    title,
    price: priceIsValid ? price : null,
    category: category === CATEGORY_OTHER ? customCategory.trim() || CATEGORY_OTHER : category,
    productAge: productAge === PRODUCT_AGE_OTHER ? customProductAge.trim() : productAge,
    condition,
    description,
    meetupSpot,
    meetupTime,
    sellerName,
  };

  const addSnippet = (snippet: string) => {
    setDescription((current) => {
      const base = current.trim();
      if (base.toLowerCase().includes(snippet.toLowerCase())) return current;
      const next = base ? `${/[.!?]$/.test(base) ? base : `${base.replace(/[,;]$/, '')}.`} ${snippet}.` : `${snippet}.`;
      return next.length > DESCRIPTION_MAX ? current : next;
    });
  };

  // Shown under each unfinished field after a first try at publishing
  const needed = (key: SectionKey) =>
    showMissing && !done[key] && !locked ? (
      <p className="text-sm text-red-600 dark:text-red-400">Add {missingLabels[key]}.</p>
    ) : null;

  const submitLabel = loading
    ? isEdit ? 'Saving...' : 'Publishing...'
    : showFlagWarning ? (isEdit ? 'Save anyway' : 'Publish anyway')
    : isEdit ? 'Save changes' : 'Publish listing';

  const low = priceIsValid ? lowestBid(price) : null;
  const high = priceIsValid ? highestAllowedBid(price) : null;
  const minPercent = Math.round(MIN_BID_PERCENTAGE * 100);

  return (
    <div ref={topRef} className="mx-auto max-w-5xl scroll-mt-24">
      <div className="mb-6">
        <h1 className="mb-1 text-2xl font-semibold text-slate-900 dark:text-white">{isEdit ? 'Edit listing' : 'Sell an item'}</h1>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          {isEdit
            ? 'Changes show up for buyers as soon as you save.'
            : 'Takes about two minutes. Students on campus bid on it in public, and you pick the buyer.'}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-5">
        <form onSubmit={handleSubmit} noValidate className="glass-card lg:col-span-3">
          <div className="space-y-8 p-5 sm:p-6">
            {restoredAt && !isEdit && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-brand-500/30 bg-brand-500/10 px-4 py-3 text-sm text-slate-800 dark:text-slate-200">
                <span>We kept your unfinished listing from {timeAgo(new Date(restoredAt).toISOString())}.</span>
                <button type="button" onClick={startOver} className="font-medium underline">Start over</button>
              </div>
            )}

            {locked && (
              <div className="rounded-md border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">
                This listing already has bids, so only the meet-up spot and times can change. That keeps bids fair for
                the people who placed them. To change anything else, remove the listing and post it again.
              </div>
            )}

            {error && (
              <div role="alert" className="rounded-md border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">
                {error}
              </div>
            )}

            {showMissing && missing.length > 0 && (
              <div role="alert" className="rounded-md border border-red-500/30 bg-red-500/10 px-4 py-3 text-sm text-red-700 dark:text-red-300">
                Still needed:{' '}
                {missing.map((key, i) => (
                  <span key={key}>
                    {i > 0 && ', '}
                    <button type="button" onClick={() => jumpTo(key)} className="font-medium underline">{missingLabels[key]}</button>
                  </span>
                ))}.
              </div>
            )}

            {showFlagWarning && (
              <div role="alert" className="rounded-md border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-sm text-amber-800 dark:text-amber-200">
                Your listing mentions <strong>{flaggedWords.join(', ')}</strong>, which may break the{' '}
                <Link href="/terms" className="underline">community rules</Link>. Edit it, or press the button again to
                post it anyway. It may be reviewed or removed.
              </div>
            )}

            <fieldset disabled={loading} className="space-y-8">
              <fieldset disabled={locked} className={`space-y-8 ${locked ? 'opacity-60' : ''}`}>
                {/* 1. Photos */}
                <section id="sell-photos" className="scroll-mt-24 space-y-3">
                  <StepHeading number={1} title="Photos" done={done.photos} />
                  <p className="text-xs text-slate-500">
                    Up to 5. The first one is the cover, so make it the whole item in good light. Add close-ups of any
                    marks or damage. Anyone can see photos, even without logging in, so leave out faces and phone numbers.
                  </p>
                  <PhotoUpload photos={photos} onChange={setPhotos} disabled={loading || locked} />
                  {needed('photos')}
                </section>

                {/* 2. Title and category */}
                <section className="space-y-3">
                  <StepHeading number={2} title="What are you selling?" done={done.title && done.category} />
                  <div id="sell-title" className="scroll-mt-24 space-y-1.5">
                    <div className="flex items-baseline justify-between">
                      <label htmlFor="title" className="text-sm font-medium text-slate-800 dark:text-slate-200">Title</label>
                      <span className="text-xs text-slate-500">{title.length}/{TITLE_MAX}</span>
                    </div>
                    <input
                      id="title"
                      type="text"
                      maxLength={TITLE_MAX}
                      placeholder="e.g. Casio fx-991ES Plus calculator"
                      className="input-field"
                      value={title}
                      onChange={(e) => setTitle(e.target.value)}
                    />
                    <p className="text-xs text-slate-500">Brand, model and one key detail work best. Buyers search by these words.</p>
                    {needed('title')}
                  </div>

                  <div id="sell-category" className="scroll-mt-24 space-y-1.5">
                    <p id="category-label" className="text-sm font-medium text-slate-800 dark:text-slate-200">Category</p>
                    <div role="radiogroup" aria-labelledby="category-label" className="grid grid-cols-2 gap-2">
                      {[...LISTING_CATEGORIES, CATEGORY_OTHER].map((cat) => (
                        <button
                          key={cat}
                          type="button"
                          role="radio"
                          aria-checked={category === cat}
                          onClick={() => setCategory(cat)}
                          className={chipClass(category === cat)}
                        >
                          {cat === CATEGORY_OTHER ? 'Others (type your own)' : cat}
                        </button>
                      ))}
                    </div>
                    {category === CATEGORY_OTHER && (
                      <div className="space-y-1">
                        <input
                          type="text"
                          maxLength={CATEGORY_CUSTOM_MAX_LENGTH}
                          placeholder="e.g. Sports gear, Musical instruments, Tickets"
                          aria-label="Your own category"
                          className="input-field sm:w-80"
                          value={customCategory}
                          onChange={(e) => setCustomCategory(e.target.value)}
                          autoFocus={!existingIsCustomCategory}
                        />
                        <p className="text-xs text-slate-500">
                          Shown as the tag on your listing. Buyers find it under &quot;Others&quot; when browsing.
                        </p>
                      </div>
                    )}
                    {needed('category')}
                  </div>
                </section>

                {/* 3. Price */}
                <section id="sell-price" className="scroll-mt-24 space-y-3">
                  <StepHeading number={3} title="Price" done={done.price} htmlFor="price" />
                  <div className="relative sm:w-56">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-600 dark:text-slate-400">₹</span>
                    <input
                      id="price"
                      type="text"
                      inputMode="numeric"
                      autoComplete="off"
                      placeholder="500"
                      className="input-field pl-7"
                      value={askingPrice}
                      // Digits only: no decimals, minus signs or scroll-wheel surprises
                      onChange={(e) => setAskingPrice(e.target.value.replace(/\D/g, '').slice(0, 6))}
                    />
                  </div>
                  {needed('price')}
                  {!locked && (
                    <PriceHelp
                      title={title}
                      category={category}
                      userId={userId}
                      onUsePrice={(value) => setAskingPrice(String(Math.min(Math.round(value), PRICE_MAX)))}
                    />
                  )}
                  <div className="rounded-md border border-slate-200 dark:border-slate-800 px-3 py-2.5 text-xs text-slate-600 dark:text-slate-400 space-y-1">
                    <p className="font-medium text-slate-800 dark:text-slate-200">How bidding works</p>
                    <p>
                      {low !== null && high !== null
                        ? <>Buyers can bid from <strong className="text-slate-900 dark:text-white">{formatPrice(low)}</strong> to <strong className="text-slate-900 dark:text-white">{formatPrice(high)}</strong> ({minPercent}% to {MAX_BID_MULTIPLE} times your price).</>
                        : <>Buyers can bid from {minPercent}% of your price up to {MAX_BID_MULTIPLE} times it.</>}{' '}
                      A bid doesn&apos;t have to beat the highest one.
                    </p>
                    <p>Bids are public: logged-in students see every bid and who placed it. Visitors only see the highest bid and the number of bids.</p>
                    <p>You choose which bid to accept, whenever you like. Nothing is sold until you do.</p>
                  </div>
                </section>

                {/* 4. Condition and age */}
                <section className="space-y-3">
                  <StepHeading number={4} title="Condition and age" done={done.condition && done.age} />
                  <div id="sell-condition" className="scroll-mt-24 space-y-1.5">
                    <p id="condition-label" className="text-sm font-medium text-slate-800 dark:text-slate-200">Condition</p>
                    <div role="radiogroup" aria-labelledby="condition-label" className="grid grid-cols-2 gap-2">
                      {ITEM_CONDITIONS.map((option) => (
                        <button
                          key={option.value}
                          type="button"
                          role="radio"
                          aria-checked={condition === option.value}
                          onClick={() => setCondition(option.value)}
                          className={chipClass(condition === option.value)}
                        >
                          <span className="block font-medium">{option.value}</span>
                          <span className="block text-xs text-slate-500">{option.hint}</span>
                        </button>
                      ))}
                    </div>
                    {needed('condition')}
                  </div>

                  <div id="sell-age" className="scroll-mt-24 space-y-1.5">
                    <p id="age-label" className="text-sm font-medium text-slate-800 dark:text-slate-200">How old is it?</p>
                    <div role="radiogroup" aria-labelledby="age-label" className="flex flex-wrap gap-2">
                      {[...PRODUCT_AGE_BRACKETS, PRODUCT_AGE_OTHER].map((age) => (
                        <button
                          key={age}
                          type="button"
                          role="radio"
                          aria-checked={productAge === age}
                          onClick={() => setProductAge(age)}
                          className={chipClass(productAge === age)}
                        >
                          {age === PRODUCT_AGE_OTHER ? 'Other' : age}
                        </button>
                      ))}
                    </div>
                    {productAge === PRODUCT_AGE_OTHER && (
                      <input
                        type="text"
                        maxLength={PRODUCT_AGE_CUSTOM_MAX_LENGTH}
                        placeholder="e.g. 3 years, or 2 weeks"
                        aria-label="How old is it"
                        className="input-field sm:w-72"
                        value={customProductAge}
                        onChange={(e) => setCustomProductAge(e.target.value)}
                        autoFocus={!existingIsCustomAge}
                      />
                    )}
                    {needed('age')}
                  </div>
                </section>

                {/* 5. Description */}
                <section className="space-y-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <StepHeading number={5} title="Description" done={!!description.trim()} optional htmlFor="description" />
                    <span className="text-xs text-slate-500">{description.length}/{DESCRIPTION_MAX}</span>
                  </div>
                  <textarea
                    id="description"
                    rows={4}
                    maxLength={DESCRIPTION_MAX}
                    placeholder="What's included, any faults, and why you're selling. e.g. Works perfectly, small scratch on the back. Selling because I'm graduating."
                    className="input-field resize-none"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                  />
                  <div className="flex flex-wrap gap-1.5" aria-label="Add to description">
                    {DESCRIPTION_SNIPPETS.map((snippet) => (
                      <button key={snippet} type="button" onClick={() => addSnippet(snippet)} className={smallChip}>
                        + {snippet}
                      </button>
                    ))}
                  </div>
                  <p className="text-xs text-slate-500">
                    Only logged-in students see the description.
                    {filledFromSettings && (
                      <> It starts with your usual line from{' '}
                        <Link href="/profile/settings/selling" className="underline hover:text-slate-700 dark:hover:text-slate-300">Settings</Link>.
                      </>
                    )}
                  </p>
                </section>
              </fieldset>

              {/* 6. Meet-up: editable even after bids */}
              <section className="space-y-3">
                <StepHeading number={6} title="Meet-up" done={!!meetupSpot.trim()} optional />
                <p className="text-xs text-slate-500 -mt-1">Where and when buyers can collect. Only logged-in students see this.</p>
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <label htmlFor="meetup-spot" className="text-sm font-medium text-slate-800 dark:text-slate-200">Place</label>
                    <input
                      id="meetup-spot"
                      type="text"
                      maxLength={MEETUP_SPOT_MAX}
                      placeholder="e.g. Library"
                      className="input-field"
                      value={meetupSpot}
                      onChange={(e) => setMeetupSpot(e.target.value)}
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {MEETUP_PLACES.map((spot) => (
                        <button key={spot} type="button" onClick={() => setMeetupSpot(spot)} className={smallChip} aria-pressed={meetupSpot === spot}>
                          {spot}
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="space-y-1.5">
                    <label htmlFor="meetup-time" className="text-sm font-medium text-slate-800 dark:text-slate-200">When</label>
                    <input
                      id="meetup-time"
                      type="text"
                      maxLength={MEETUP_TIME_MAX}
                      placeholder="e.g. Weekdays after 4 pm"
                      className="input-field"
                      value={meetupTime}
                      onChange={(e) => setMeetupTime(e.target.value)}
                    />
                    <div className="flex flex-wrap gap-1.5">
                      {MEETUP_TIME_SUGGESTIONS.map((time) => (
                        <button key={time} type="button" onClick={() => setMeetupTime(time)} className={smallChip} aria-pressed={meetupTime === time}>
                          {time}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>
                <p className="text-xs text-slate-500">Pick a busy public place on campus, and meet in daylight where you can.</p>
              </section>
            </fieldset>
          </div>

          {/* Stays at the bottom of the screen while scrolling the form */}
          <div className="sticky bottom-0 z-10 rounded-b-lg border-t border-slate-200 bg-white/95 px-5 py-3 backdrop-blur dark:border-slate-800 dark:bg-slate-900/95 sm:px-6">
            <div className="flex items-center gap-3">
              <div className="min-w-0 flex-1 text-xs text-slate-600 dark:text-slate-400" aria-live="polite">
                {loading ? (
                  <span className="text-sm">{status}</span>
                ) : locked ? (
                  <>Meet-up only<span className="hidden sm:inline"> can change</span></>
                ) : (
                  <>
                    <span className="font-medium text-slate-800 dark:text-slate-200">
                      {requiredCount - missing.length}/{requiredCount}
                    </span>{' '}
                    done<span className="hidden sm:inline"> (required steps)</span>
                    {!isEdit && draftSaved && <span className="hidden sm:inline"> · Draft saved on this device</span>}
                  </>
                )}
              </div>
              <button
                type="button"
                onClick={() => setPreviewOpen(true)}
                disabled={loading}
                className="btn-ghost px-3 text-sm lg:hidden"
              >
                Preview
              </button>
              <Link
                href={isEdit ? `/listings/${existing!.id}` : '/listings'}
                className={`btn-ghost hidden px-3 text-center text-sm sm:inline-block ${loading ? 'pointer-events-none opacity-50' : ''}`}
              >
                Cancel
              </Link>
              <button type="submit" className="btn-primary whitespace-nowrap" disabled={loading}>
                {submitLabel}
              </button>
            </div>
          </div>
        </form>

        {/* Desktop: the preview sits beside the form */}
        <aside className="hidden lg:col-span-2 lg:block">
          <div className="sticky top-20 max-h-[calc(100vh-6rem)] overflow-y-auto pb-2">
            <p className="mb-3 text-sm font-semibold text-slate-900 dark:text-white">Preview</p>
            <ListingPreview data={previewData} />
          </div>
        </aside>
      </div>

      <Modal isOpen={previewOpen} onClose={() => setPreviewOpen(false)} title="Preview">
        <div className="max-h-[70vh] overflow-y-auto">
          <ListingPreview data={previewData} />
        </div>
      </Modal>
    </div>
  );
}
