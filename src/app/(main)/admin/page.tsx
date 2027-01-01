import Link from 'next/link';
import { getDashboard, getInsights, getMyFirstName, getRecentActions, getWorkQueue } from '@/lib/adminData';
import { actionLabel, timeAgo, type WorkItem } from '@/lib/admin';
import { formatPrice } from '@/lib/utils';
import { DueTag, MiniBars, Stat } from '@/components/admin/ui';
import { AutoRefresh } from '@/components/admin/live';
import { IconActivity, IconAlert, IconArrowRight, IconBan, IconCheckCircle, IconFlag, IconLock, IconTag, IconUsers } from '@/components/admin/icons';

// Always fetch fresh numbers, so the auto-refresh shows what's happening now
export const dynamic = 'force-dynamic';

// The time of day on campus (India), for "Good morning" and today's date
function campusClock() {
  const now = new Date();
  const hour = Number(new Intl.DateTimeFormat('en-IN', { hour: 'numeric', hourCycle: 'h23', timeZone: 'Asia/Kolkata' }).format(now));
  const greeting = hour < 5 ? 'Up late' : hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  const date = now.toLocaleDateString('en-IN', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Asia/Kolkata' });
  return { now: now.getTime(), iso: now.toISOString(), greeting, date };
}

const RANGES = [{ days: 7, label: '7 days' }, { days: 30, label: '30 days' }, { days: 90, label: '90 days' }];

const KINDS: Record<WorkItem['kind'], { label: string; icon: React.ReactNode; href: (id: string) => string }> = {
  report: { label: 'Report', icon: <IconFlag className="h-4 w-4" />, href: (id) => `/admin/reports?id=${id}` },
  privacy: { label: 'Privacy request', icon: <IconLock className="h-4 w-4" />, href: (id) => `/admin/privacy?id=${id}` },
  incident: { label: 'Data incident', icon: <IconAlert className="h-4 w-4" />, href: () => '/admin/privacy?tab=incidents' },
  flagged: { label: 'Flagged item', icon: <IconTag className="h-4 w-4" />, href: (id) => `/admin/listings?filter=flagged&item=${id}` },
};

const percent = (part: number, whole: number) => (whole === 0 ? 0 : Math.round((part / whole) * 100));

export default async function AdminOverviewPage({ searchParams }: { searchParams: Promise<{ days?: string }> }) {
  const { days: asked } = await searchParams;
  const days = RANGES.find((r) => String(r.days) === asked)?.days ?? 30;
  const [d, firstName, recent, queue, insights] = await Promise.all([
    getDashboard(), getMyFirstName(), getRecentActions(6), getWorkQueue(), getInsights(days),
  ]);
  const clock = campusClock();

  if (!d) {
    return (
      <div className="glass-card p-8 text-center text-slate-600 dark:text-slate-400">
        Couldn&apos;t load the overview. Refresh the page, and check the database migrations have been applied.
      </div>
    );
  }

  const waiting = queue?.[0] ? Number(queue[0].total_count) : 0;
  const late = queue?.filter((item) => item.due_at && new Date(item.due_at).getTime() < clock.now).length ?? 0;
  const category = (c: string) => `/admin/listings?category=${encodeURIComponent(c)}`;

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-sm text-slate-600 dark:text-slate-400">{clock.date}</p>
          <h2 className="text-xl font-semibold text-slate-900 dark:text-white">{clock.greeting}{firstName ? `, ${firstName}` : ''}</h2>
        </div>
        <AutoRefresh renderedAt={clock.iso} />
      </div>

      {/* Everything that's waiting, most urgent first */}
      <section aria-labelledby="todo-heading" className="glass-card overflow-hidden">
        <div className="flex flex-wrap items-baseline justify-between gap-2 px-5 py-4">
          <h2 id="todo-heading" className="text-lg font-semibold text-slate-900 dark:text-white">To do{waiting > 0 && <span className="ml-2 font-normal text-slate-500">{waiting}</span>}</h2>
          {late > 0 && <span className="text-sm font-medium text-red-700 dark:text-red-300">{late} past the deadline</span>}
        </div>
        {queue === null ? (
          <p className="border-t border-slate-200 px-5 py-6 text-sm text-slate-600 dark:border-slate-800 dark:text-slate-400">
            Couldn&apos;t load this list. If the site was just updated, its database update may not have run yet. Reports and listings have their own pages above.
          </p>
        ) : queue.length === 0 ? (
          <p className="flex items-center gap-3 border-t border-slate-200 px-5 py-6 text-slate-700 dark:border-slate-800 dark:text-slate-300">
            <IconCheckCircle className="h-5 w-5 text-emerald-600 dark:text-emerald-400" /> Nothing is waiting. No reports, flagged items or privacy requests.
          </p>
        ) : (
          <ul className="divide-y divide-slate-200 border-t border-slate-200 dark:divide-slate-800 dark:border-slate-800">
            {queue.map((item) => {
              const kind = KINDS[item.kind];
              return (
                <li key={`${item.kind}-${item.id}`}>
                  <Link href={kind.href(item.id)} className="group flex items-center gap-3 px-5 py-3 transition-colors hover:bg-slate-50 dark:hover:bg-slate-800/40">
                    <span className="hidden text-slate-500 sm:block">{kind.icon}</span>
                    <span className="min-w-0 flex-1">
                      <span className="flex flex-wrap items-baseline gap-x-2">
                        <span className="min-w-0 text-sm font-medium text-slate-900 [overflow-wrap:anywhere] dark:text-slate-100">{item.title}</span>
                        <span className="text-xs text-slate-500">{kind.label} · {timeAgo(item.created_at, clock.now)}</span>
                      </span>
                      {item.detail && <span className="block truncate text-sm text-slate-600 dark:text-slate-400">{item.detail}</span>}
                    </span>
                    {item.due_at && <DueTag due={item.due_at} now={clock.now} />}
                    <IconArrowRight className="hidden h-4 w-4 shrink-0 text-slate-400 group-hover:text-slate-700 dark:group-hover:text-slate-300 sm:block" />
                  </Link>
                </li>
              );
            })}
            {waiting > queue.length && <li className="px-5 py-3 text-sm text-slate-500">And {waiting - queue.length} more, on the Reports, Listings and Privacy pages.</li>}
          </ul>
        )}
      </section>

      <section aria-label="Totals" className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <Stat label="Students" value={d.users.total} href="/admin/users" icon={<IconUsers />} accent="sky" hint={`${d.users.new_7d} new this week`} />
        <Stat label="Active listings" value={d.listings.active} href="/admin/listings?filter=active" icon={<IconTag />} accent="emerald" hint={`${d.listings.new_7d} posted this week`} />
        <Stat label="Sold" value={d.listings.sold} href="/admin/listings?filter=sold" icon={<IconCheckCircle />} accent="teal" hint={`${d.offers.pending} offers waiting`} />
        <Stat label="Banned" value={d.users.banned} href="/admin/users?filter=banned" icon={<IconBan />} accent="slate" hint={`${d.listings.removed} items removed`} />
      </section>

      {insights && (
        <section aria-labelledby="trend-heading" className="glass-card p-5">
          <div className="mb-5 flex flex-wrap items-center justify-between gap-3">
            <h2 id="trend-heading" className="text-lg font-semibold text-slate-900 dark:text-white">How it&apos;s going</h2>
            <nav aria-label="Time range" className="flex rounded-md border border-slate-300 p-0.5 text-sm dark:border-slate-700">
              {RANGES.map((r) => (
                <Link
                  key={r.days}
                  href={r.days === 30 ? '/admin' : `/admin?days=${r.days}`}
                  scroll={false}
                  aria-current={r.days === days ? 'true' : undefined}
                  className={`rounded px-3 py-1 ${r.days === days ? 'bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900' : 'text-slate-600 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white'}`}
                >
                  {r.label}
                </Link>
              ))}
            </nav>
          </div>
          <div className="grid gap-x-8 gap-y-7 sm:grid-cols-2 lg:grid-cols-4">
            <MiniBars data={insights.series.signups} step={insights.step} trend={insights.totals.signups} label="New students" accent="sky" />
            <MiniBars data={insights.series.listings} step={insights.step} trend={insights.totals.listings} label="New listings" accent="emerald" />
            <MiniBars data={insights.series.offers} step={insights.step} trend={insights.totals.offers} label="Offers" accent="amber" />
            <MiniBars data={insights.series.messages} step={insights.step} trend={insights.totals.messages} label="Messages" accent="indigo" />
          </div>
          <ul className="mt-6 grid gap-x-8 gap-y-2 border-t border-slate-200 pt-5 text-sm text-slate-700 dark:border-slate-800 dark:text-slate-300 sm:grid-cols-2">
            <li>
              {insights.funnel.posted === 0
                ? 'No items were posted in this time.'
                : `Of ${insights.funnel.posted} ${insights.funnel.posted === 1 ? 'item' : 'items'} posted, ${insights.funnel.got_offer} got an offer (${percent(insights.funnel.got_offer, insights.funnel.posted)}%) and ${insights.funnel.sold} sold (${percent(insights.funnel.sold, insights.funnel.posted)}%).`}
            </li>
            <li>{insights.logged_in} of {d.users.total} students logged in during this time.</li>
            <li><Link href="/admin/listings?filter=quiet" className="text-emerald-700 hover:underline dark:text-emerald-400">{insights.quiet_listings} active {insights.quiet_listings === 1 ? 'item has' : 'items have'} had no offer in 14 days</Link></li>
            <li>{insights.unanswered_offers} {insights.unanswered_offers === 1 ? 'offer has' : 'offers have'} waited over 3 days for the seller.</li>
          </ul>
        </section>
      )}

      <div className="grid gap-6 lg:grid-cols-5">
        {insights && (
          <section aria-labelledby="category-heading" className="glass-card p-5 lg:col-span-3">
            <h2 id="category-heading" className="mb-3 text-lg font-semibold text-slate-900 dark:text-white">Categories</h2>
            {insights.categories.length === 0 ? (
              <p className="text-sm text-slate-600 dark:text-slate-400">No items yet.</p>
            ) : (
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-slate-500">
                  <tr><th className="py-2 font-medium">Category</th><th className="py-2 pl-3 text-right font-medium">Active</th><th className="py-2 pl-3 text-right font-medium">Sold</th><th className="py-2 pl-3 text-right font-medium">Average price</th></tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {insights.categories.map((c) => (
                    <tr key={c.category} className="text-slate-700 dark:text-slate-300">
                      <td className="py-2"><Link href={category(c.category)} className="text-slate-900 hover:underline dark:text-slate-100">{c.category}</Link></td>
                      <td className="py-2 pl-3 text-right tabular-nums">{c.active}</td>
                      <td className="py-2 pl-3 text-right tabular-nums">{c.sold}</td>
                      <td className="py-2 pl-3 text-right tabular-nums">{c.avg_price === null ? '—' : formatPrice(Number(c.avg_price))}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>
        )}

        <section aria-labelledby="recent-heading" className="glass-card flex flex-col rounded-xl p-5 lg:col-span-2">
          <h2 id="recent-heading" className="mb-4 flex items-center gap-2 text-lg font-semibold text-slate-900 dark:text-white">
            <IconActivity className="h-5 w-5 text-violet-700 dark:text-violet-300" /> Recent activity
          </h2>
          {recent.length === 0 ? (
            <p className="flex-1 text-sm text-slate-600 dark:text-slate-400">No admin actions yet. Bans, removed listings and other decisions will show up here.</p>
          ) : (
            <ol className="relative flex-1 space-y-4 border-l border-slate-200 dark:border-slate-800 pl-5">
              {recent.map((e) => (
                <li key={e.id} className="relative text-sm">
                  <span className="absolute -left-[1.6rem] top-1 h-2.5 w-2.5 rounded-full border-2 border-white dark:border-slate-950 bg-violet-400" aria-hidden="true" />
                  <p className="text-slate-800 dark:text-slate-200">
                    <span className="font-medium text-slate-900 dark:text-white">{e.admin?.name ?? 'An admin'}</span>
                    <span className="text-slate-600 dark:text-slate-400"> · {actionLabel(e.action)}</span>
                    {e.target_user_id && (
                      <>
                        <span className="text-slate-600 dark:text-slate-400"> · </span>
                        <Link href={`/admin/users/${e.target_user_id}`} className="text-emerald-600 dark:text-emerald-400 hover:underline">{e.target?.name ?? 'a student'}</Link>
                      </>
                    )}
                  </p>
                  <time dateTime={e.created_at} className="text-xs text-slate-500">{timeAgo(e.created_at, clock.now)}</time>
                </li>
              ))}
            </ol>
          )}
          <Link href="/admin/activity" className="mt-4 inline-flex items-center gap-1 self-start text-sm font-medium text-emerald-600 dark:text-emerald-400 hover:text-emerald-700 dark:hover:text-emerald-300">
            See all activity <IconArrowRight className="h-4 w-4" />
          </Link>
        </section>
      </div>
    </div>
  );
}
