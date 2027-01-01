'use client';

import { LinkRow, Panel } from '@/components/settings/ui';
import { PRIVACY_NOTICE_DATE, SUPPORT_EMAIL, TERMS_DATE } from '@/lib/legal';

export default function HelpSettingsPage() {
  return (
    <>
      <Panel title="Get help" flush>
        <LinkRow href={`mailto:${SUPPORT_EMAIL}?subject=Help%20with%20GoodsMandi`} label="Email us" detail={SUPPORT_EMAIL} />
        <LinkRow href="/guides" label="Guides" detail="How to price an item, check it before you pay, and meet safely." />
      </Panel>

      <Panel title="Problems with an item or a person" intro="Open the item or the chat and choose Report. A moderator reads every report, and the person isn't told who sent it." flush>
        <LinkRow href="/reports" label="My reports" detail="See what you reported and what was decided." />
      </Panel>

      <Panel title="Rules and policies" flush>
        <LinkRow href="/terms" label="Terms of Service" detail={`What you can sell and how deals work. Updated ${TERMS_DATE}.`} />
        <LinkRow href="/privacy" label="Privacy Notice" detail={`What we collect, why, and your rights. Updated ${PRIVACY_NOTICE_DATE}.`} />
        <LinkRow href="/privacy/request" label="Privacy request or complaint" detail="Ask about your data, or complain about how it is handled." />
      </Panel>
    </>
  );
}
