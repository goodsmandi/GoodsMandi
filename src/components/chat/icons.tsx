// The small line icons used in chat, in one place

const PATHS = {
  back: 'M15 19l-7-7 7-7',
  forward: 'M9 5l7 7-7 7',
  close: 'M6 18L18 6M6 6l12 12',
  search: 'M21 21l-4.35-4.35M17 11a6 6 0 11-12 0 6 6 0 0112 0z',
  more: 'M5 12h.01M12 12h.01M19 12h.01',
  reply: 'M3 10h10a8 8 0 018 8v2M3 10l6 6m-6-6l6-6',
  copy: 'M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z',
  edit: 'M15.2 5.2l3.6 3.6M4 20l1-4L16.7 4.3a2.1 2.1 0 013 3L8 19l-4 1z',
  trash: 'M19 7l-.87 12.14A2 2 0 0116.14 21H7.86a2 2 0 01-1.99-1.86L5 7m5 4v6m4-6v6m1-10V4a1 1 0 00-1-1h-4a1 1 0 00-1 1v3M4 7h16',
  flag: 'M5 21V4m0 0h11l-2 4 2 4H5',
  pin: 'M12 17v5M8 3h8l-1 7 3 3v2H6v-2l3-3-1-7z',
  mute: 'M13.7 21a2 2 0 01-3.4 0M18 14V9a6 6 0 00-9.3-5M6 9v5l-2 3h13M3 3l18 18',
  bell: 'M13.7 21a2 2 0 01-3.4 0M18 14V9A6 6 0 006 9v5l-2 3h16l-2-3z',
  archive: 'M4 8h16M5 8l1 11a1 1 0 001 1h10a1 1 0 001-1l1-11M3 4h18v4H3V4zm7 8h4',
  unread: 'M4 6h16v12H4V6zm0 1l8 6 8-6',
  block: 'M18.36 18.36A9 9 0 005.64 5.64m12.72 12.72A9 9 0 015.64 5.64m12.72 12.72L5.64 5.64',
  photo: 'M4 5h16v14H4V5zm0 11l5-5 4 4 2-2 5 5M15 9h.01',
  camera: 'M3 9a2 2 0 012-2h1.5l1-1.5h9l1 1.5H19a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2V9zm9 8a3.5 3.5 0 100-7 3.5 3.5 0 000 7z',
  place: 'M12 21s7-6.2 7-11.5A7 7 0 005 9.5C5 14.8 12 21 12 21zm0-9a2.5 2.5 0 100-5 2.5 2.5 0 000 5z',
  plus: 'M12 5v14M5 12h14',
  send: 'M5 12h14M13 6l6 6-6 6',
  check: 'M5 13l4 4L19 7',
  down: 'M12 5v14m0 0l6-6m-6 6l-6-6',
  lock: 'M12 15v2m-6 4h12a2 2 0 002-2v-6a2 2 0 00-2-2H6a2 2 0 00-2 2v6a2 2 0 002 2zm10-10V7a4 4 0 00-8 0v4h8z',
  shield: 'M12 3l8 4v5c0 4.5-3.4 8.4-8 9-4.6-.6-8-4.5-8-9V7l8-4z',
  smile: 'M12 21a9 9 0 100-18 9 9 0 000 18zM9 10h.01M15 10h.01M8.5 14.5a4.5 4.500 0 007 0',
  calendar: 'M8 3v4m8-4v4M4 10h16M5 5h14a1 1 0 011 1v13a1 1 0 01-1 1H5a1 1 0 01-1-1V6a1 1 0 011-1z',
};

export type IconName = keyof typeof PATHS;

export function Icon({ name, className = 'h-4 w-4' }: { name: IconName; className?: string }) {
  return (
    <svg className={`shrink-0 ${className}`} fill="none" viewBox="0 0 24 24" stroke="currentColor" aria-hidden="true">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={name === 'more' ? 3 : 2} d={PATHS[name]} />
    </svg>
  );
}

export function Ticks({ seen, className = '' }: { seen: boolean; className?: string }) {
  return (
    <svg
      className={`inline-block h-4 w-4 shrink-0 ${seen ? 'text-sky-600 dark:text-sky-400' : 'text-slate-500'} ${className}`}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-label={seen ? 'Seen' : 'Sent'}
      role="img"
    >
      {seen ? (
        <>
          <path d="M2 13l4 4L16 7" />
          <path d="M10 15l2 2L22 7" />
        </>
      ) : (
        <path d="M5 13l4 4L19 7" />
      )}
    </svg>
  );
}
