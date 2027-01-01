'use client'

// The bell in the navbar. Opens a pop-up list of notifications on the current page
// instead of going to /notifications. Opening a notification marks it as read.

import { useEffect, useRef, useState } from 'react'
import Link from 'next/link'
import NotificationRow from '@/components/notifications/NotificationRow'
import { useNotifications } from '@/components/notifications/useNotifications'
import { collapseNotifications } from '@/lib/notifications'

const PANEL_SIZE = 15

export default function NotificationsBell({ unread, onOpen }: { unread: number; onOpen?: () => void }) {
  const [open, setOpen] = useState(false)
  const { items, extras, error, reload, markRead } = useNotifications('all', PANEL_SIZE, open)
  const wrapRef = useRef<HTMLDivElement>(null)

  // Close on a click outside or on Escape
  useEffect(() => {
    if (!open) return
    const onClick = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    document.addEventListener('mousedown', onClick)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onClick)
      document.removeEventListener('keydown', onKey)
    }
  }, [open])

  const toggle = () => {
    const next = !open
    setOpen(next)
    if (next) {
      onOpen?.()
    }
  }

  return (
    <div ref={wrapRef} className="relative">
      <button
        type="button"
        onClick={toggle}
        aria-label={unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'}
        aria-expanded={open}
        aria-haspopup="dialog"
        title="Notifications"
        className={`relative h-8 w-8 shrink-0 rounded-full flex items-center justify-center border transition-colors ${
          open
            ? 'border-emerald-500 dark:border-emerald-400 bg-emerald-50 dark:bg-emerald-500/20 text-emerald-700 dark:text-emerald-300'
            : 'border-slate-300 dark:border-slate-700 text-slate-700 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white hover:border-slate-400 dark:hover:border-slate-500'
        }`}
      >
        <svg className="h-[18px] w-[18px]" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d="M15 17h5l-1.405-1.405A2.032 2.032 0 0118 14.158V11a6.002 6.002 0 00-4-5.659V5a2 2 0 10-4 0v.341C7.67 6.165 6 8.388 6 11v3.159c0 .538-.214 1.055-.595 1.436L4 17h5m6 0v1a3 3 0 11-6 0v-1m6 0H9" />
        </svg>
        {unread > 0 && (
          <span className="absolute -top-1 -right-1 min-w-[18px] h-[18px] rounded-full bg-red-500 px-1 text-[11px] font-semibold leading-[18px] text-white text-center">
            {unread > 9 ? '9+' : unread}
          </span>
        )}
      </button>

      {open && (
        <div
          role="dialog"
          aria-label="Notifications"
          className="fixed inset-x-2 top-16 z-[60] mt-1 md:absolute md:inset-x-auto md:right-0 md:top-full md:mt-2 md:w-96 overflow-hidden rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl dark:shadow-black/40"
        >
          <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 px-4 py-3">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-white">Notifications</h2>
            <div className="flex items-center gap-3">
              {unread > 0 && (
                <button type="button" onClick={() => markRead(null)} className="text-sm font-medium text-emerald-700 hover:underline dark:text-emerald-400">
                  Mark all as read
                </button>
              )}
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="rounded p-1 text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 hover:text-slate-800 dark:hover:text-slate-200"
                aria-label="Close notifications"
              >
                <svg className="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>

          <div className="max-h-[min(70vh,28rem)] overflow-y-auto">
            {items === null && !error ? (
              <div className="divide-y divide-slate-200 dark:divide-slate-800" aria-busy="true">
                {[1, 2, 3].map((i) => (
                  <div key={i} className="space-y-2 p-4">
                    <div className="skeleton h-4 w-3/4" />
                    <div className="skeleton h-3 w-1/4" />
                  </div>
                ))}
              </div>
            ) : items === null ? (
              <div className="px-4 py-8 text-center text-sm">
                <p className="text-slate-700 dark:text-slate-300">Couldn&apos;t load your notifications.</p>
                <button type="button" onClick={reload} className="btn-secondary mt-3 px-3 py-1.5 text-sm">
                  Try again
                </button>
              </div>
            ) : items.length === 0 ? (
              <div className="px-4 py-8 text-center">
                <p className="text-sm font-medium text-slate-900 dark:text-white">Nothing yet</p>
                <p className="mt-1 text-sm text-slate-600 dark:text-slate-400">
                  Bids on your items, accepted bids and new messages show up here.
                </p>
              </div>
            ) : (
              <ul className="divide-y divide-slate-200 dark:divide-slate-800">
                {collapseNotifications(items).map((entry) => (
                  <li key={entry.item.id}>
                    <NotificationRow
                      entry={entry}
                      extra={extras[entry.item.id]}
                      compact
                      onOpen={() => {
                        setOpen(false)
                        if (entry.unread) void markRead(entry.ids)
                      }}
                    />
                  </li>
                ))}
              </ul>
            )}
          </div>

          <div className="flex border-t border-slate-200 text-sm font-medium dark:border-slate-800">
            <Link href="/notifications" onClick={() => setOpen(false)} className="flex-1 px-4 py-2.5 text-emerald-700 hover:bg-slate-50 dark:text-emerald-400 dark:hover:bg-slate-800/50">
              See all
            </Link>
            <Link href="/profile/settings/notifications" onClick={() => setOpen(false)} className="px-4 py-2.5 text-slate-600 hover:bg-slate-50 dark:text-slate-400 dark:hover:bg-slate-800/50">
              Settings
            </Link>
          </div>
        </div>
      )}
    </div>
  )
}
