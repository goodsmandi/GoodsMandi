'use client';

import { useEffect, useState } from 'react';

// A search box for the lists. It waits until typing pauses before passing the words on.
export default function SearchInput({ value, onSearch, placeholder, label }: {
  value: string;
  onSearch: (value: string) => void;
  placeholder: string;
  label: string;
}) {
  const [text, setText] = useState(value);
  // When the address changes from outside (a link, the back button), show its words instead.
  // Our own words coming back must not replace what was typed since.
  const [sent, setSent] = useState(value);
  const [shown, setShown] = useState(value);
  if (value !== shown) {
    setShown(value);
    if (value !== sent) {
      setSent(value);
      setText(value);
    }
  }

  useEffect(() => {
    const next = text.trim();
    if (next === value) return;
    const timer = setTimeout(() => {
      setSent(next);
      onSearch(next);
    }, 300);
    return () => clearTimeout(timer);
  }, [text, value, onSearch]);

  return (
    <input
      type="search"
      value={text}
      onChange={(e) => setText(e.target.value)}
      placeholder={placeholder}
      aria-label={label}
      className="input-field w-full min-w-0 flex-1 basis-60 py-2 text-sm"
    />
  );
}
