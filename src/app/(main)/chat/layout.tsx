'use client';

import { usePathname } from 'next/navigation';
import ConversationList from '@/components/chat/ConversationList';

// Phones: one screen at a time (the list, or an open chat).
// Laptops: the list stays on the left and the open chat sits on the right.
export default function ChatLayout({ children }: { children: React.ReactNode }) {
  const pathname = usePathname();
  const inThread = pathname.replace(/\/$/, '') !== '/chat';

  return (
    // Fill the screen below the navbar (4rem). Phones use all of it, edge to edge;
    // larger screens keep the page padding (another 4rem).
    <div className="-mx-4 -my-8 flex h-[calc(100dvh-4rem)] min-h-[420px] max-w-6xl gap-4 max-sm:[&_.glass-card]:rounded-none max-sm:[&_.glass-card]:border-x-0 sm:mx-auto sm:my-0 sm:h-[calc(100dvh-8rem)] sm:min-h-[460px]">
      <aside
        className={`${inThread ? 'hidden lg:flex' : 'flex'} w-full flex-col overflow-hidden glass-card lg:w-[360px] lg:shrink-0`}
      >
        <ConversationList />
      </aside>
      <section className={`${inThread ? 'flex' : 'hidden lg:flex'} min-w-0 flex-1 flex-col`}>{children}</section>
    </div>
  );
}
