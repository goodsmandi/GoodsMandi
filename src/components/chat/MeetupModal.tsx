'use client';

import { useState } from 'react';
import { Modal } from '@/components/ui/Modal';
import { MEETUP_PLACES } from '@/lib/chat';

type Props = {
  otherName: string;
  /** The agreed plan this would replace, if there is one */
  current: { place: string; at: string } | null;
  /** Sends it. Returns what went wrong, or null. */
  onSend: (place: string, at: Date) => Promise<string | null>;
  onClose: () => void;
};

const pad = (n: number) => String(n).padStart(2, '0');
const dateValue = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const addDays = (d: Date, days: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + days);

// Starts at the next full hour that leaves some time to get there
function startingPoint() {
  const now = new Date();
  const soon = new Date(now.getTime() + 90 * 60 * 1000);
  soon.setMinutes(0, 0, 0);
  const late = soon.getHours() >= 21 || soon.getHours() < 8;
  const day = late ? (soon.getHours() >= 21 ? addDays(soon, 1) : soon) : soon;
  return { today: now, date: dateValue(day), time: late ? '12:00' : `${pad(soon.getHours())}:00` };
}

export default function MeetupModal({ otherName, current, onSend, onClose }: Props) {
  const [start] = useState(startingPoint);
  const [place, setPlace] = useState(current?.place ?? '');
  const [date, setDate] = useState(start.date);
  const [time, setTime] = useState(start.time);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const days = [0, 1, 2].map((n) => {
    const day = addDays(start.today, n);
    return { value: dateValue(day), label: n === 0 ? 'Today' : n === 1 ? 'Tomorrow' : day.toLocaleDateString('en-IN', { weekday: 'long' }) };
  });

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const at = new Date(`${date}T${time}`);
    if (place.trim().length < 2) return setError('Say where to meet.');
    if (Number.isNaN(at.getTime()) || at.getTime() < Date.now()) return setError('Pick a time that hasn’t passed yet.');
    setBusy(true);
    setError(null);
    const problem = await onSend(place.trim(), at);
    setBusy(false);
    if (problem) setError(problem);
    else onClose();
  };

  const chip = (on: boolean) =>
    `rounded-full border px-3 py-1.5 text-sm transition-colors ${
      on
        ? 'border-brand-600 bg-brand-600 text-white'
        : 'border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-200 hover:border-brand-500/60'
    }`;

  return (
    <Modal isOpen onClose={onClose} title={current ? 'Suggest a new plan' : 'Suggest a meet-up'}>
      <form onSubmit={submit} className="space-y-4">
        <div>
          <label htmlFor="meetup-place" className="mb-2 block text-sm font-medium text-slate-800 dark:text-slate-200">Where on campus?</label>
          <div className="mb-2 flex flex-wrap gap-2">
            {MEETUP_PLACES.map((p) => (
              <button key={p} type="button" aria-pressed={place === p} onClick={() => setPlace(p)} className={chip(place === p)}>{p}</button>
            ))}
          </div>
          <input id="meetup-place" value={place} onChange={(e) => setPlace(e.target.value)} maxLength={80} placeholder="Or type a public spot" className="input-field" autoComplete="off" />
        </div>
        <div>
          <span className="mb-2 block text-sm font-medium text-slate-800 dark:text-slate-200">When?</span>
          <div className="mb-2 flex flex-wrap gap-2">
            {days.map((d) => (
              <button key={d.value} type="button" aria-pressed={date === d.value} onClick={() => setDate(d.value)} className={chip(date === d.value)}>{d.label}</button>
            ))}
          </div>
          <div className="flex gap-2">
            <input type="date" aria-label="Date" value={date} min={dateValue(start.today)} max={dateValue(addDays(start.today, 29))} onChange={(e) => setDate(e.target.value)} className="input-field min-w-0 dark:[color-scheme:dark]" />
            <input type="time" aria-label="Time" value={time} step={300} onChange={(e) => setTime(e.target.value)} className="input-field min-w-0 dark:[color-scheme:dark]" />
          </div>
        </div>
        <p className="text-xs text-slate-600 dark:text-slate-400">
          {current ? `${otherName} can say yes or no. Your agreed plan stays until then.` : `${otherName} can say yes, no, or suggest another time.`} Meet in a public spot, check the item, then pay.
        </p>
        {error && <p className="text-sm text-red-600 dark:text-red-400" role="alert">{error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className="btn-secondary px-4 py-2 text-sm">Cancel</button>
          <button type="submit" disabled={busy} className="btn-primary px-4 py-2 text-sm">{busy ? 'Sending...' : 'Send'}</button>
        </div>
      </form>
    </Modal>
  );
}
