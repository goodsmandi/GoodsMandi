'use client';

import { useState } from 'react';
import BidModal from '@/components/listings/BidModal';
import { useBids } from '@/components/listings/useBids';

interface BidModalControllerProps {
  listing: {
    id: string;
    title: string;
    asking_price: number;
  };
  currentUserId: string;
}

export default function BidModalController({ listing, currentUserId }: BidModalControllerProps) {
  const [isModalOpen, setIsModalOpen] = useState(false);
  const { bids } = useBids(listing.id);
  const hasBid = bids?.some((b) => b.bidder_id === currentUserId);

  return (
    <>
      <button 
        onClick={() => setIsModalOpen(true)}
        className="btn-primary w-full"
      >
        {hasBid ? 'Change your bid' : 'Place a bid'}
      </button>
      <BidModal 
        isOpen={isModalOpen} 
        onClose={() => setIsModalOpen(false)} 
        listing={listing} 
      />
    </>
  );
}
