// Spots the usual ways a campus deal goes wrong, and links that lead off the site.
// Everything here runs on the person's own device: nothing is reported or stored.

// No lookbehind here: older iPhones can't read it
const PHONE = /(?:^|\D)(?:\+?91[\s-]?|0)?[6-9]\d{4}[\s-]?\d{5}(?!\d)/;
const UPI_ID = /\b[\w.-]{2,}@(?:ok\w+|ybl|ibl|axl|paytm|upi|apl|ptyes|ptsbi|pthdfc|ptaxis|fam|slc)\b/i;
const EMAIL = /\b[\w.+-]+@[\w-]+\.[a-z]{2,}\b/i;
const PAY_FIRST = /\b(?:pay (?:me )?(?:first|now|in advance)|advance (?:payment|amount|money)|in advance|token (?:amount|money)|booking amount|(?:security )?deposit|send (?:the )?money (?:first|now))\b/i;
const CODE_ASK = /\b(?:otp|upi pin|scan (?:this|the|my)|qr(?: code)?|collect request|payment request|anydesk|teamviewer)\b/i;

/** A warning about a message someone sent you, or null */
export function incomingWarning(text: string): string | null {
  if (CODE_ASK.test(text)) return 'You never need an OTP, a PIN or a QR scan to receive money. Don’t share or scan anything.';
  if (PAY_FIRST.test(text)) return 'Don’t pay in advance. Meet on campus, check the item, then pay.';
  if (PHONE.test(text) || UPI_ID.test(text)) return 'If you move to another app, we can’t see what happened if something goes wrong. Pay only after you’ve checked the item.';
  return null;
}

/** A nudge while you are typing something private, or null */
export function outgoingWarning(text: string): string | null {
  if (PHONE.test(text)) return 'That looks like a phone number. You can arrange everything here without sharing it.';
  if (UPI_ID.test(text)) return 'That looks like a UPI ID. Share it only when you meet and hand over the item.';
  if (EMAIL.test(text)) return 'That looks like an email address. You can arrange everything here without sharing it.';
  return null;
}

export type TextPart = { text: string; href?: string };

const LINK = /\b(?:https?:\/\/|www\.)[^\s<>"']+/gi;

function isLink(href: string): boolean {
  try {
    return !!new URL(href).host;
  } catch {
    return false;
  }
}

/** Splits a message into plain text and links */
export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let end = 0;
  for (const match of text.matchAll(LINK)) {
    // Punctuation after a link belongs to the sentence
    const shown = match[0].replace(/[.,;:!?)\]}]+$/, '');
    const href = shown.toLowerCase().startsWith('www.') ? `https://${shown}` : shown;
    if (!isLink(href)) continue;
    if (match.index > end) parts.push({ text: text.slice(end, match.index) });
    parts.push({ text: shown, href });
    end = match.index + shown.length;
  }
  if (end < text.length) parts.push({ text: text.slice(end) });
  return parts;
}
