'use client';

import { memo } from 'react';
import Link from 'next/link';
import { EDIT_WINDOW_MS, REACTIONS, messageTime, ts, type ChatMessage } from '@/lib/chat';
import { incomingWarning, splitLinks } from '@/lib/chatSafety';
import { isPhotoOnlyText } from '@/lib/chatPhotos';
import Avatar from './Avatar';
import ChatPhoto from './ChatPhoto';
import MeetupCard from './MeetupCard';
import PopMenu from './PopMenu';
import { Icon, Ticks } from './icons';

export type MessageActions = {
  reply: (msg: ChatMessage) => void;
  react: (msg: ChatMessage, emoji: string | null) => void;
  copy: (msg: ChatMessage) => void;
  edit: (msg: ChatMessage) => void;
  remove: (msg: ChatMessage) => void;
  report: (msg: ChatMessage) => void;
  retry: (msg: ChatMessage) => void;
  discard: (msg: ChatMessage) => void;
  jumpTo: (id: string) => void;
  openLink: (href: string) => void;
  answerMeetup: (msg: ChatMessage, answer: 'accepted' | 'declined' | 'cancelled') => void;
  suggestMeetup: () => void;
  calendar: (msg: ChatMessage) => void;
};

type Props = {
  msg: ChatMessage;
  me: string;
  otherName: string;
  otherPhoto: string | null;
  startsGroup: boolean;
  endsGroup: boolean;
  seen: boolean;
  /** The message this one answers. Undefined while it is loading. */
  quoted?: ChatMessage;
  highlighted: boolean;
  /** False when one of you can't write here any more */
  canWrite: boolean;
  openedAt: number;
  actions: MessageActions;
};

/** One line that stands for a message in a quote */
export function messagePreview(msg: ChatMessage): string {
  return msg.deleted_at ? 'Deleted message' : msg.message_text;
}

function MessageText({ text, isMe, onLink }: { text: string; isMe: boolean; onLink: (href: string) => void }) {
  const style = `underline underline-offset-2 ${isMe ? 'text-white' : 'text-brand-700 dark:text-brand-400'}`;
  return (
    <p className="whitespace-pre-wrap text-[15px] leading-snug [overflow-wrap:anywhere]">
      {splitLinks(text).map((part, i) => {
        if (!part.href) return part.text;
        const url = new URL(part.href);
        // Our own pages open right away. Anything else asks first.
        if (url.host === window.location.host || /(^|\.)goodsmandi\.com$/.test(url.host)) {
          return <Link key={i} href={url.pathname + url.search} className={style}>{part.text}</Link>;
        }
        return <button key={i} type="button" onClick={() => onLink(part.href!)} className={`${style} text-left`}>{part.text}</button>;
      })}
    </p>
  );
}

function MessageRow({ msg, me, otherName, otherPhoto, startsGroup, endsGroup, seen, quoted, highlighted, canWrite, openedAt, actions }: Props) {
  const isMe = msg.sender_id === me;
  const hasPhoto = !!(msg.localPreview || msg.photo_path);
  const photoOnly = hasPhoto && isPhotoOnlyText(msg.message_text);
  const reactions = Object.entries(msg.reactions ?? {});
  const myReaction = msg.reactions?.[me] ?? null;
  const warning = !isMe && !msg.deleted_at && !msg.meetup_at ? incomingWarning(msg.message_text) : null;
  const live = !msg.state && !msg.deleted_at;

  // Squared-off corners join a group's bubbles; the last one gets the little tail
  const corners = isMe
    ? `rounded-2xl ${startsGroup ? '' : 'rounded-tr-md'} ${endsGroup ? 'rounded-br-sm' : 'rounded-br-md'}`
    : `rounded-2xl ${startsGroup ? '' : 'rounded-tl-md'} ${endsGroup ? 'rounded-bl-sm' : 'rounded-bl-md'}`;

  const menu = live && (
    <PopMenu
      label={isMe ? 'Options for your message' : `Options for ${otherName}'s message`}
      buttonClassName="mb-1 shrink-0 self-end rounded-full p-1.5 text-slate-400 opacity-70 hover:bg-slate-200 hover:text-slate-700 hover:opacity-100 focus-visible:opacity-100 dark:hover:bg-slate-800 dark:hover:text-slate-200 sm:opacity-0 sm:group-hover:opacity-100 aria-expanded:opacity-100 [@media(hover:none)]:opacity-70"
      top={
        canWrite
          ? (close) => (
              <div className="flex justify-between gap-0.5 border-b border-slate-200 dark:border-slate-700 px-2 pb-1.5 pt-0.5">
                {REACTIONS.map((emoji) => (
                  <button
                    key={emoji}
                    type="button"
                    role="menuitemcheckbox"
                    aria-checked={myReaction === emoji}
                    aria-label={`React with ${emoji}`}
                    onClick={() => {
                      close();
                      actions.react(msg, myReaction === emoji ? null : emoji);
                    }}
                    className={`h-9 w-9 rounded-full text-lg hover:bg-slate-100 dark:hover:bg-slate-800 ${myReaction === emoji ? 'bg-brand-500/20' : ''}`}
                  >
                    {emoji}
                  </button>
                ))}
              </div>
            )
          : undefined
      }
      items={() => [
        canWrite && { label: 'Reply', icon: 'reply', onSelect: () => actions.reply(msg) },
        !photoOnly && { label: 'Copy text', icon: 'copy', onSelect: () => actions.copy(msg) },
        canWrite && canEdit(msg, me) && { label: 'Edit', icon: 'edit', onSelect: () => actions.edit(msg) },
        isMe && { label: 'Delete for everyone', icon: 'trash', danger: true, onSelect: () => actions.remove(msg) },
        !isMe && { label: 'Report this message', icon: 'flag', danger: true, onSelect: () => actions.report(msg) },
      ]}
    />
  );

  return (
    <div
      data-message={msg.id}
      className={`group -mx-2 flex items-end gap-1.5 rounded-lg px-2 transition-colors duration-500 ${isMe ? 'justify-end' : 'justify-start'} ${startsGroup ? 'mt-3' : 'mt-0.5'} ${highlighted ? 'bg-brand-500/20' : ''}`}
    >
      {!isMe && <span className="mr-0.5 w-7 shrink-0">{endsGroup && <Avatar name={otherName} photo={otherPhoto} size="sm" />}</span>}
      {isMe && menu}
      <div className={`flex min-w-0 max-w-[80%] flex-col sm:max-w-[65%] ${isMe ? 'items-end' : 'items-start'}`}>
        {msg.deleted_at ? (
          <div className={`${corners} flex items-center gap-1.5 border border-dashed border-slate-300 dark:border-slate-700 bg-transparent px-3.5 py-2 text-sm italic text-slate-500 dark:text-slate-400`}>
            <Icon name="block" className="h-3.5 w-3.5" />
            {isMe ? 'You deleted this message' : 'This message was deleted'}
            <span className="ml-1 whitespace-nowrap text-[11px] not-italic text-slate-400 dark:text-slate-500">{messageTime(msg.created_at)}</span>
          </div>
        ) : msg.meetup_at ? (
          <MeetupCard msg={msg} isMe={isMe} otherName={otherName} now={openedAt} disabled={!canWrite} onAnswer={actions.answerMeetup} onSuggest={actions.suggestMeetup} onCalendar={actions.calendar} />
        ) : (
          <div
            className={`${corners} max-w-full px-3.5 py-2 shadow-sm ${
              isMe
                ? msg.state === 'failed'
                  ? 'border border-red-500/40 bg-red-50 dark:bg-red-900/40 text-red-800 dark:text-red-100'
                  : 'bg-brand-600 dark:bg-brand-700 text-white'
                : 'border border-slate-200 dark:border-transparent bg-white text-slate-900 dark:bg-slate-800 dark:text-slate-100'
            } ${msg.state === 'pending' ? 'opacity-70' : ''}`}
          >
            {msg.reply_to && (
              <button
                type="button"
                onClick={() => actions.jumpTo(msg.reply_to!)}
                className={`mb-1.5 block w-full rounded-md border-l-4 px-2 py-1 text-left text-xs ${
                  isMe ? 'border-white/60 bg-black/15' : 'border-brand-500 bg-slate-100 dark:bg-slate-900/60'
                }`}
                aria-label="Go to the message this answers"
              >
                <span className="block font-semibold">{quoted ? (quoted.sender_id === me ? 'You' : otherName) : '…'}</span>
                <span className="line-clamp-2 opacity-90 [overflow-wrap:anywhere]">{quoted ? messagePreview(quoted) : 'Loading'}</span>
              </button>
            )}
            {hasPhoto && <ChatPhoto path={msg.photo_path} localUrl={msg.localPreview} />}
            {!photoOnly && <MessageText text={msg.message_text} isMe={isMe} onLink={actions.openLink} />}
            <p className={`mt-0.5 flex items-center justify-end gap-1 text-[11px] ${isMe ? 'text-brand-50/90' : 'text-slate-600 dark:text-slate-400'}`}>
              {msg.state === 'pending' ? (
                'Sending...'
              ) : msg.state === 'failed' ? (
                <span className="text-red-700 dark:text-red-300">Not sent</span>
              ) : (
                <>
                  {msg.edited_at && 'edited · '}
                  {messageTime(msg.created_at)}
                  {isMe && <Ticks seen={seen} className={seen ? '!text-sky-200' : '!text-brand-50/80'} />}
                </>
              )}
            </p>
          </div>
        )}

        {live && reactions.length > 0 && (
          <div className="z-10 -mt-1.5 mb-1 flex gap-1 px-2">
            {reactions.map(([who, emoji]) => (
              <button
                key={who}
                type="button"
                disabled={who !== me || !canWrite}
                onClick={() => actions.react(msg, null)}
                title={who === me ? 'Your reaction. Tap to remove it.' : otherName}
                aria-label={who === me ? `Your reaction ${emoji}. Remove it.` : `${otherName} reacted ${emoji}`}
                className="rounded-full border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 px-1.5 py-0.5 text-sm leading-none shadow-sm"
              >
                {emoji}
              </button>
            ))}
          </div>
        )}
        {warning && (
          <p role="note" className="mt-1 flex items-start gap-1.5 rounded-md bg-amber-100 dark:bg-amber-500/10 px-2.5 py-1.5 text-xs text-amber-900 dark:text-amber-200">
            <Icon name="shield" className="mt-px h-3.5 w-3.5" />
            {warning}
          </p>
        )}
        {msg.state === 'failed' && (
          <div className="mt-1 flex gap-3 text-xs">
            <button type="button" onClick={() => actions.retry(msg)} className="font-medium text-brand-700 dark:text-brand-400 hover:underline">Retry</button>
            <button type="button" onClick={() => actions.discard(msg)} className="text-slate-600 dark:text-slate-400 hover:underline">Delete</button>
          </div>
        )}
      </div>
      {!isMe && menu}
    </div>
  );
}

export default memo(MessageRow);

/** Your own plain message, still inside the time you can change it */
export function canEdit(msg: ChatMessage, me: string | null): boolean {
  return (
    msg.sender_id === me && !msg.state && !msg.deleted_at && !msg.meetup_at &&
    !(msg.photo_path && isPhotoOnlyText(msg.message_text)) && Date.now() - ts(msg.created_at) < EDIT_WINDOW_MS
  );
}
