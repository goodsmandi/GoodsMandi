import Link from 'next/link';
import PublicListingCard from './PublicListingCard';
import { BROWSE_PAGE_SIZE, FILTER_CATEGORIES } from '@/lib/browse';
import { getPublicListings } from '@/lib/publicListings';

function browseUrl(category: string | null, query: string, page = 1) {
  const params = new URLSearchParams();
  if (category) params.set('category', category);
  if (query) params.set('q', query);
  if (page > 1) params.set('page', String(page));
  const search = params.toString();
  return search ? `/listings?${search}` : '/listings';
}

// The Browse page for people who aren't logged in
export default async function PublicBrowse({ category, query, page }: { category: string | null; query: string; page: number }) {
  const { listings, total, failed } = await getPublicListings({
    query,
    category,
    limit: BROWSE_PAGE_SIZE,
    offset: (page - 1) * BROWSE_PAGE_SIZE,
  });
  const filtered = !!category || !!query;
  const chip = (active: boolean) =>
    `whitespace-nowrap rounded-full border px-3 py-1.5 text-sm transition-colors ${
      active
        ? 'border-brand-600 bg-brand-600 text-white dark:border-brand-500 dark:bg-brand-500 dark:text-slate-950'
        : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-300 hover:border-brand-400 dark:hover:border-brand-500/60'
    }`;

  return (
    <div className="space-y-5">
      <h1 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-white">Browse items</h1>

      <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-4 py-3 text-sm text-slate-700 dark:text-slate-300">
        <p>Anyone can look around. Log in with your college account to see full details, make offers, chat or sell.</p>
        <div className="flex gap-2">
          <Link href={`/login?next=${encodeURIComponent(browseUrl(category, query))}`} className="btn-secondary px-4 py-2 text-sm">Log in</Link>
          <Link href="/signup" className="btn-primary px-4 py-2 text-sm">Sign up</Link>
        </div>
      </div>

      <form action="/listings" method="get" role="search" className="flex gap-2">
        {category && <input type="hidden" name="category" value={category} />}
        <input
          type="search"
          name="q"
          defaultValue={query}
          maxLength={100}
          aria-label="Search items"
          placeholder="Search for books, cycles, calculators..."
          className="input-field min-w-0 flex-1"
        />
        <button type="submit" className="btn-primary px-4">Search</button>
      </form>

      <nav aria-label="Categories" className="-mx-4 flex gap-2 overflow-x-auto px-4 no-scrollbar sm:mx-0 sm:flex-wrap sm:px-0">
        <Link href={browseUrl(null, query)} aria-current={!category ? 'true' : undefined} className={chip(!category)}>All</Link>
        {FILTER_CATEGORIES.map((c) => (
          <Link key={c} href={browseUrl(c, query)} aria-current={category === c ? 'true' : undefined} className={chip(category === c)}>{c}</Link>
        ))}
      </nav>

      {listings.length > 0 ? (
        <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {listings.map((listing) => (
            <li key={listing.id}><PublicListingCard listing={listing} /></li>
          ))}
        </ul>
      ) : (
        <div className="rounded-lg border border-dashed border-slate-200 dark:border-slate-800 px-4 py-16 text-center">
          <h2 className="mb-2 text-lg font-medium text-slate-900 dark:text-white">
            {failed ? "Couldn't load items" : filtered || page > 1 ? 'No matches' : 'Nothing to show here yet'}
          </h2>
          <p className="mx-auto max-w-sm text-slate-600 dark:text-slate-400">
            {failed
              ? 'Refresh the page to try again.'
              : filtered || page > 1
                ? 'Try another word or category.'
                : 'Students can log in to see everything for sale on campus.'}
          </p>
        </div>
      )}

      {(page > 1 || page * BROWSE_PAGE_SIZE < total) && (
        <nav aria-label="Pages" className="flex justify-center gap-3">
          {page > 1 && <Link href={browseUrl(category, query, page - 1)} className="btn-secondary px-4 py-2">Previous</Link>}
          {page * BROWSE_PAGE_SIZE < total && <Link href={browseUrl(category, query, page + 1)} className="btn-secondary px-4 py-2">Next</Link>}
        </nav>
      )}
    </div>
  );
}
