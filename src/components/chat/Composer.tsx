'use client';

// The message box. It keeps its own text, so typing never redraws the whole conversation.

import { useEffect, useImperativeHandle, useLayoutEffect, useRef, useState } from 'react';
import { CHAT_PHOTOS_AT_ONCE, MESSAGE_MAX, type ChatMessage } from '@/lib/chat';
import { outgoingWarning } from '@/lib/chatSafety';
import { PHOTO_PICK_MAX_MB } from '@/lib/images';
import { messagePreview } from './MessageRow';
import PopMenu from './PopMenu';
import { Icon } from './icons';

export type PickedPhoto = { file: File; preview: string };
export type ComposerHandle = { addFiles: (files: File[]) => void; focus: () => void };

type Props = {
  ref?: React.Ref<ComposerHandle>;
  initialText: string;
  disabled: boolean;
  otherName: string;
  me: string | null;
  replyTo: ChatMessage | null;
  editing: ChatMessage | null;
  quickReplies: string[];
  /** Shown when the last word is theirs */
  showQuickReplies: boolean;
  error: string | null;
  onError: (message: string | null) => void;
  onDraft: (text: string) => void;
  onTyping: (on: boolean) => void;
  onSend: (text: string, photos: PickedPhoto[]) => void;
  onSaveEdit: (msg: ChatMessage, text: string) => void;
  onCancelContext: () => void;
  onEditLast: () => void;
  onMeetup: () => void;
  onEditReplies: () => void;
};

const roundButton =
  'flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full border border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-slate-400 hover:text-slate-900 dark:hover:text-white disabled:opacity-50';

export default function Composer({
  ref, initialText, disabled, otherName, me, replyTo, editing, quickReplies, showQuickReplies, error,
  onError, onDraft, onTyping, onSend, onSaveEdit, onCancelContext, onEditLast, onMeetup, onEditReplies,
}: Props) {
  const [text, setText] = useState(initialText);
  const [photos, setPhotos] = useState<PickedPhoto[]>([]);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  // Previews that were never sent are let go when the box goes away
  const unsent = useRef<PickedPhoto[]>([]);

  useEffect(() => {
    unsent.current = photos;
  }, [photos]);
  useEffect(() => () => unsent.current.forEach((p) => URL.revokeObjectURL(p.preview)), []);

  // Grow with the text, up to about five lines
  useLayoutEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight + 2, 128)}px`;
  }, [text]);

  useEffect(() => {
    if (!editing && !replyTo) return;
    const el = inputRef.current;
    el?.focus();
    el?.setSelectionRange(el.value.length, el.value.length);
  }, [editing, replyTo]);

  const addFiles = (files: File[]) => {
    if (files.length === 0 || disabled || editing) return;
    const room = CHAT_PHOTOS_AT_ONCE - photos.length;
    const good = files.filter((f) => f.type.startsWith('image/') && f.size <= PHOTO_PICK_MAX_MB * 1024 * 1024);
    onError(
      files.some((f) => !f.type.startsWith('image/')) ? 'Only photos can be sent in chat.'
        : good.length < files.length ? `Photos can be up to ${PHOTO_PICK_MAX_MB} MB each.`
        : good.length > room ? `You can send ${CHAT_PHOTOS_AT_ONCE} photos at once.`
        : null
    );
    setPhotos([...photos, ...good.slice(0, room).map((file) => ({ file, preview: URL.createObjectURL(file) }))]);
  };

  useImperativeHandle(ref, () => ({ addFiles, focus: () => inputRef.current?.focus() }));

  const change = (next: string) => {
    setText(next);
    if (editing) return;
    onDraft(next);
    onTyping(next.trim() !== '');
  };

  const submit = () => {
    const clean = text.trim().slice(0, MESSAGE_MAX);
    if (disabled || (!clean && photos.length === 0)) return;
    if (editing) {
      onSaveEdit(editing, clean);
      return;
    }
    unsent.current = []; // the previews now belong to the messages on screen
    onSend(clean, photos);
    setPhotos([]);
    change('');
    inputRef.current?.focus();
  };

  const onKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.nativeEvent.isComposing) return;
    // Enter sends, Shift+Enter adds a new line
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      submit();
    } else if (e.key === 'Escape' && (editing || replyTo)) {
      onCancelContext();
    } else if (e.key === 'ArrowUp' && !text && !editing) {
      e.preventDefault();
      onEditLast();
    }
  };

  const warning = editing ? null : outgoingWarning(text);
  const context = editing ?? replyTo;
  const pickPhotos = () => fileRef.current?.click();

  return (
    <>
      {error && <p className="mb-2 text-sm text-red-600 dark:text-red-400" role="alert">{error}</p>}
      {warning && (
        <p className="mb-2 flex items-start gap-1.5 text-xs text-amber-800 dark:text-amber-300" role="status">
          <Icon name="shield" className="mt-px h-3.5 w-3.5" /> {warning}
        </p>
      )}
      {showQuickReplies && !text && photos.length === 0 && !context && (
        <div className="no-scrollbar -mx-1 mb-2 flex gap-2 overflow-x-auto px-1 pb-0.5" aria-label="Quick replies">
          {quickReplies.map((reply) => (
            <button
              key={reply}
              type="button"
              onClick={() => {
                change(reply);
                inputRef.current?.focus();
              }}
              className="max-w-[240px] shrink-0 truncate rounded-full border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 px-3 py-1.5 text-xs text-slate-800 dark:text-slate-200 transition-colors hover:border-brand-500/60"
            >
              {reply}
            </button>
          ))}
          <button type="button" onClick={onEditReplies} className="flex shrink-0 items-center gap-1 rounded-full px-2 py-1.5 text-xs text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white">
            <Icon name="edit" className="h-3.5 w-3.5" /> Edit
          </button>
        </div>
      )}
      {context && (
        <div className="mb-2 flex items-center gap-2 rounded-md border-l-4 border-brand-500 bg-slate-100 dark:bg-slate-800/70 py-1.5 pl-3 pr-1.5 text-sm">
          <div className="min-w-0 flex-1">
            <p className="text-xs font-semibold text-brand-700 dark:text-brand-400">
              {editing ? 'Editing your message' : context.sender_id === me ? 'Replying to yourself' : `Replying to ${otherName}`}
            </p>
            <p className="truncate text-slate-700 dark:text-slate-300">{messagePreview(context)}</p>
          </div>
          <button type="button" onClick={onCancelContext} className="rounded-full p-1.5 text-slate-500 hover:bg-slate-200 dark:hover:bg-slate-700" aria-label={editing ? 'Stop editing' : 'Stop replying'}>
            <Icon name="close" />
          </button>
        </div>
      )}
      {photos.length > 0 && (
        <div className="mb-2 flex flex-wrap items-center gap-2">
          {photos.map((photo, i) => (
            <span key={photo.preview} className="relative">
              {/* eslint-disable-next-line @next/next/no-img-element -- local preview */}
              <img src={photo.preview} alt={`Photo ${i + 1} to send`} className="h-16 w-16 rounded-md border border-slate-200 dark:border-slate-700 object-cover" />
              <button
                type="button"
                onClick={() => {
                  URL.revokeObjectURL(photo.preview);
                  setPhotos(photos.filter((p) => p !== photo));
                }}
                className="absolute -right-1.5 -top-1.5 rounded-full bg-slate-900 p-1 text-white ring-2 ring-white hover:bg-red-600 dark:ring-slate-900"
                aria-label={`Remove photo ${i + 1}`}
              >
                <Icon name="close" className="h-3 w-3" />
              </button>
            </span>
          ))}
          {photos.length < CHAT_PHOTOS_AT_ONCE && (
            <button type="button" onClick={pickPhotos} className="flex h-16 w-16 items-center justify-center rounded-md border border-dashed border-slate-300 dark:border-slate-700 text-slate-500 hover:border-slate-400" aria-label="Add another photo">
              <Icon name="plus" className="h-5 w-5" />
            </button>
          )}
        </div>
      )}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="flex items-end gap-2"
      >
        <input
          ref={fileRef}
          type="file"
          accept="image/*"
          multiple
          className="sr-only"
          tabIndex={-1}
          aria-hidden="true"
          onChange={(e) => {
            addFiles([...(e.target.files ?? [])]);
            e.target.value = '';
          }}
        />
        {!editing && (
          <>
            {/* Phones get one button, so the message box keeps its width */}
            <span className="sm:hidden">
              <PopMenu
                label="Add to your message"
                icon="plus"
                iconClassName="h-5 w-5"
                buttonClassName={roundButton}
                disabled={disabled}
                items={() => [
                  { label: 'Send photos', icon: 'camera', onSelect: pickPhotos },
                  { label: 'Suggest a meet-up', icon: 'calendar', onSelect: onMeetup },
                  { label: 'Edit quick replies', icon: 'edit', onSelect: onEditReplies },
                ]}
              />
            </span>
            <button type="button" onClick={pickPhotos} disabled={disabled} className={`${roundButton} !hidden sm:!flex`} aria-label="Attach photos" title="Attach photos">
              <Icon name="camera" className="h-5 w-5" />
            </button>
            <button type="button" onClick={onMeetup} disabled={disabled} className={`${roundButton} !hidden sm:!flex`} aria-label="Suggest a meet-up" title="Suggest a meet-up">
              <Icon name="calendar" className="h-5 w-5" />
            </button>
          </>
        )}
        <textarea
          ref={inputRef}
          rows={1}
          value={text}
          maxLength={MESSAGE_MAX}
          onChange={(e) => change(e.target.value)}
          onKeyDown={onKeyDown}
          onPaste={(e) => {
            const files = [...e.clipboardData.files].filter((f) => f.type.startsWith('image/'));
            if (files.length === 0) return;
            e.preventDefault();
            addFiles(files);
          }}
          onBlur={() => onTyping(false)}
          placeholder={disabled ? '' : photos.length > 0 ? 'Add a message (optional)' : 'Write a message'}
          aria-label="Message"
          disabled={disabled}
          className="input-field min-w-0 flex-1 resize-none rounded-2xl leading-snug"
        />
        <button
          type="submit"
          disabled={disabled || (!text.trim() && photos.length === 0)}
          className="btn-primary flex h-[42px] w-[42px] shrink-0 items-center justify-center rounded-full p-0"
          aria-label={editing ? 'Save changes' : 'Send message'}
        >
          <Icon name={editing ? 'check' : 'send'} className="h-5 w-5" />
        </button>
      </form>
      {text.length > MESSAGE_MAX - 200 && <p className="mt-1 text-right text-xs text-slate-500">{text.length}/{MESSAGE_MAX}</p>}
    </>
  );
}
