'use client';

import { meetupTime, ts, type ChatMessage } from '@/lib/chat';
import { Icon } from './icons';

type Props = {
  msg: ChatMessage;
  isMe: boolean;
  otherName: string;
  /** When the chat was opened: a plan from before that has passed */
  now: number;
  disabled: boolean;
  onAnswer: (msg: ChatMessage, answer: 'accepted' | 'declined' | 'cancelled') => void;
  onSuggest: () => void;
  onCalendar: (msg: ChatMessage) => void;
};

const button = 'rounded-md px-3 py-1.5 text-sm font-medium transition-colors disabled:opacity-60';
const quiet = `${button} border border-slate-300 dark:border-slate-600 text-slate-800 dark:text-slate-100 hover:border-slate-400 dark:hover:border-slate-400`;

/** A suggested place and time, with the buttons that fit who is looking at it */
export default function MeetupCard({ msg, isMe, otherName, now, disabled, onAnswer, onSuggest, onCalendar }: Props) {
  const passed = ts(msg.meetup_at!) < now;
  const status = msg.meetup_status;
  const label =
    status === 'accepted' ? (passed ? 'Meet-up time has passed' : 'You’re meeting up')
    : status === 'declined' ? (isMe ? `${otherName} can’t make it` : 'You said no')
    : status === 'cancelled' ? 'Called off'
    : passed ? 'No answer in time'
    : isMe ? `Waiting for ${otherName}` : `${otherName} suggests a meet-up`;
  const open = !passed && (status === 'proposed' || status === 'accepted');

  return (
    <div className="w-64 max-w-full rounded-2xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-800 p-3.5 text-slate-900 dark:text-slate-100 shadow-sm">
      <p className={`flex items-center gap-1.5 text-xs font-medium ${status === 'accepted' && !passed ? 'text-brand-700 dark:text-brand-400' : 'text-slate-600 dark:text-slate-400'}`}>
        <Icon name={status === 'accepted' ? 'check' : 'calendar'} className="h-3.5 w-3.5" />
        {label}
      </p>
      <p className={`mt-1.5 font-semibold [overflow-wrap:anywhere] ${open ? '' : 'text-slate-500 dark:text-slate-400 line-through'}`}>{msg.meetup_place}</p>
      <p className={`text-sm ${open ? 'text-slate-700 dark:text-slate-300' : 'text-slate-500 dark:text-slate-400 line-through'}`}>{meetupTime(msg.meetup_at!)}</p>

      {open && !disabled && (
        <div className="mt-3 flex flex-wrap gap-2">
          {status === 'proposed' && !isMe && (
            <>
              <button type="button" className={`${button} bg-brand-600 text-white hover:bg-brand-700`} onClick={() => onAnswer(msg, 'accepted')}>Yes, see you</button>
              <button type="button" className={quiet} onClick={() => onAnswer(msg, 'declined')}>Can’t</button>
              <button type="button" className={quiet} onClick={onSuggest}>Other time</button>
            </>
          )}
          {status === 'proposed' && isMe && (
            <button type="button" className={quiet} onClick={() => onAnswer(msg, 'cancelled')}>Take it back</button>
          )}
          {status === 'accepted' && (
            <>
              <button type="button" className={quiet} onClick={() => onCalendar(msg)}>Add to calendar</button>
              <button type="button" className={quiet} onClick={() => onAnswer(msg, 'cancelled')}>Call it off</button>
            </>
          )}
        </div>
      )}
    </div>
  );
}
