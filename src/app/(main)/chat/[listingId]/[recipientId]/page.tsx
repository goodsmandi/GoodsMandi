'use client';

import { useParams } from 'next/navigation';
import ChatThread from '@/components/chat/ChatThread';

export default function ChatThreadPage() {
  const { listingId, recipientId } = useParams<{ listingId: string; recipientId: string }>();
  // A fresh start for each conversation: nothing carries over from the one before
  return <ChatThread key={`${listingId}/${recipientId}`} listingId={listingId} recipientId={recipientId} />;
}
