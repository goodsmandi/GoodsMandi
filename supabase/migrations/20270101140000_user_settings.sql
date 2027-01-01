-- 20270101140000_user_settings.sql
-- Choices people make on the Settings pages, and the rules that follow them:
--   1. user_settings: one row per person. No row means every default applies.
--   2. notify() skips the kinds of notification someone turned off. Accepted offers,
--      cancelled deals, warnings and messages from moderators can't be turned off.
--   3. "Seen" ticks: if either person turned them off, neither sees the other's.
--   4. public_listings() leaves out sellers who only want logged-in students to see
--      their items.
--   5. my_sessions() and end_my_session(): where you're logged in, and logging one
--      of those devices out.
--   6. export_my_data() includes the settings.
-- Re-running this file is safe.

------------------------------------------------------------------------------
-- 1. user_settings
------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_settings (
    user_id uuid PRIMARY KEY DEFAULT auth.uid() REFERENCES public.profiles(id) ON DELETE CASCADE,
    -- Kept in step with OPTIONAL_NOTIFICATIONS in src/lib/settings.ts
    muted_notifications text[] NOT NULL DEFAULT '{}'
        CHECK (array_position(muted_notifications, NULL) IS NULL
               AND cardinality(muted_notifications) <= 6
               AND muted_notifications <@ ARRAY[
                   'new_message', 'new_offer', 'offer_changed', 'listing_expired',
                   'listing_sold', 'listing_relisted'
               ]),
    show_listings_publicly boolean NOT NULL DEFAULT true,
    share_read_receipts boolean NOT NULL DEFAULT true,
    -- Filled into the description of each new listing, where it can still be edited
    default_description text
        CHECK (default_description IS NULL OR char_length(btrim(default_description)) BETWEEN 1 AND 120)
);

ALTER TABLE public.user_settings ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_settings FROM anon, authenticated;
GRANT SELECT, INSERT, UPDATE ON public.user_settings TO authenticated;

DROP POLICY IF EXISTS "user_settings_select_own" ON public.user_settings;
CREATE POLICY "user_settings_select_own"
ON public.user_settings FOR SELECT TO authenticated
USING (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "user_settings_insert_own" ON public.user_settings;
CREATE POLICY "user_settings_insert_own"
ON public.user_settings FOR INSERT TO authenticated
WITH CHECK (user_id = (SELECT auth.uid()));

DROP POLICY IF EXISTS "user_settings_update_own" ON public.user_settings;
CREATE POLICY "user_settings_update_own"
ON public.user_settings FOR UPDATE TO authenticated
USING (user_id = (SELECT auth.uid()))
WITH CHECK (user_id = (SELECT auth.uid()));

------------------------------------------------------------------------------
-- 2. Notifications people turned off are not created
------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.notify(p_user uuid, p_kind text, p_listing uuid DEFAULT NULL, p_actor uuid DEFAULT NULL)
RETURNS void
LANGUAGE sql
SECURITY DEFINER
SET search_path = public
AS $$
    INSERT INTO notifications (user_id, kind, listing_id, actor_id)
    SELECT p_user, p_kind, p_listing, p_actor
    WHERE p_user IS NOT NULL AND p_user IS DISTINCT FROM p_actor
      AND NOT EXISTS (
          SELECT 1 FROM user_settings s
          WHERE s.user_id = p_user AND p_kind = ANY (s.muted_notifications)
      );
$$;
REVOKE ALL ON FUNCTION public.notify(uuid, text, uuid, uuid) FROM PUBLIC, anon, authenticated;

------------------------------------------------------------------------------
-- 3. "Seen" ticks
------------------------------------------------------------------------------
-- True when neither the caller nor p_other turned "Seen" off. Used by the rule below,
-- which runs as the caller, so the caller must be able to run it.
CREATE OR REPLACE FUNCTION public.both_share_read_receipts(p_other uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT NOT EXISTS (
        SELECT 1 FROM user_settings s
        WHERE s.user_id IN (auth.uid(), p_other) AND NOT s.share_read_receipts
    );
$$;
REVOKE ALL ON FUNCTION public.both_share_read_receipts(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.both_share_read_receipts(uuid) TO authenticated;

-- Your own read marks always stay visible to you: unread counts need them
DROP POLICY IF EXISTS "chat_reads_select_participants" ON public.chat_reads;
CREATE POLICY "chat_reads_select_participants"
ON public.chat_reads FOR SELECT
TO authenticated
USING (
    user_id = (SELECT auth.uid())
    OR (other_user_id = (SELECT auth.uid()) AND public.both_share_read_receipts(user_id))
);

------------------------------------------------------------------------------
-- 4. Items shown to people who aren't logged in
------------------------------------------------------------------------------
-- As in 20261230120000_public_listings.sql, plus the seller's own choice
CREATE OR REPLACE FUNCTION public.public_listings(
    p_query text DEFAULT '',
    p_category text DEFAULT NULL,
    p_limit integer DEFAULT 24,
    p_offset integer DEFAULT 0,
    p_id uuid DEFAULT NULL
)
RETURNS TABLE (
    id uuid,
    title text,
    asking_price numeric,
    category text,
    photos text[],
    total_count bigint
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT l.id, l.title, l.asking_price, l.category, l.photos, count(*) OVER ()
    FROM listings l
    JOIN profiles p ON p.id = l.seller_id
    WHERE l.status = 'active'
      AND NOT COALESCE(p.banned, false)
      AND (p_id IS NULL OR l.id = p_id)
      AND NOT EXISTS (
          SELECT 1 FROM user_settings s
          WHERE s.user_id = l.seller_id AND NOT s.show_listings_publicly
      )
      -- Version numbers are dates, so later ones sort after earlier ones
      AND (
          SELECT c.notice_version FROM consent_records c
          WHERE c.user_id = l.seller_id
          ORDER BY c.accepted_at DESC
          LIMIT 1
      ) COLLATE "C" >= '2026-12-30-2'
      AND (
          p_category IS NULL OR p_category = ''
          OR (p_category = 'Others' AND NOT public.is_standard_category(l.category))
          OR l.category = p_category
      )
      -- Every word must be in the title or category. The description isn't searched,
      -- because visitors can't see it.
      AND NOT EXISTS (
          SELECT 1
          FROM unnest(regexp_split_to_array(lower(btrim(left(COALESCE(p_query, ''), 100))), '\s+')) AS word
          WHERE strpos(lower(l.title || ' ' || l.category), word) = 0
      )
    ORDER BY l.created_at DESC, l.id
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 24), 1), 48)
    OFFSET GREATEST(COALESCE(p_offset, 0), 0);
$$;
REVOKE ALL ON FUNCTION public.public_listings(text, text, integer, integer, uuid) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.public_listings(text, text, integer, integer, uuid) TO anon, authenticated;

------------------------------------------------------------------------------
-- 5. Where you're logged in
------------------------------------------------------------------------------
-- Logins live in auth.sessions, which the API can't reach. These only ever touch the
-- caller's own. No IP address is returned: most refreshes come from our web server, so
-- it would show the server's address instead of the person's.
CREATE OR REPLACE FUNCTION public.my_sessions()
RETURNS TABLE (
    id uuid,
    user_agent text,
    signed_in_at timestamptz,
    last_active_at timestamptz,
    is_current boolean
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT s.id,
           left(s.user_agent, 400),
           s.created_at,
           -- refreshed_at is stored without a time zone, in UTC
           GREATEST(s.created_at, s.refreshed_at AT TIME ZONE 'UTC'),
           COALESCE(s.id::text = auth.jwt() ->> 'session_id', false)
    FROM auth.sessions s
    WHERE s.user_id = auth.uid()
      AND (s.not_after IS NULL OR s.not_after > now())
    ORDER BY 5 DESC, 4 DESC
    LIMIT 50;
$$;
REVOKE ALL ON FUNCTION public.my_sessions() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.my_sessions() TO authenticated;

-- Logs one of the caller's other devices out. Returns false if it was already gone.
-- The website checks the login with Supabase on every page, so it takes effect at once.
CREATE OR REPLACE FUNCTION public.end_my_session(p_session uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    me uuid := auth.uid();
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'You need to be logged in.';
    END IF;
    IF p_session::text = auth.jwt() ->> 'session_id' THEN
        RAISE EXCEPTION 'That is the device you are using. Use Log out instead.';
    END IF;
    DELETE FROM auth.sessions s WHERE s.id = p_session AND s.user_id = me;
    RETURN FOUND;
END;
$$;
REVOKE ALL ON FUNCTION public.end_my_session(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.end_my_session(uuid) TO authenticated;

------------------------------------------------------------------------------
-- 6. Download my data: now with the settings
------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.export_my_data()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    me uuid := auth.uid();
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'You need to be logged in.';
    END IF;
    RETURN jsonb_build_object(
        'exported_at', now(),
        'about_this_file', 'A copy of the personal data GoodsMandi holds about you. Photos are listed by web address and are not included in the file.',
        'not_included', 'Reports that other students made about you, because they contain other people''s information. Write to us from Settings if you want to know about them.',
        'account', (SELECT jsonb_build_object('id', u.id, 'email', u.email, 'created_at', u.created_at, 'last_sign_in_at', u.last_sign_in_at)
                    FROM auth.users u WHERE u.id = me),
        'profile', (SELECT to_jsonb(p) FROM profiles p WHERE p.id = me),
        'settings', (SELECT to_jsonb(s) - 'user_id' FROM user_settings s WHERE s.user_id = me),
        'listings', COALESCE((SELECT jsonb_agg(to_jsonb(l) ORDER BY l.created_at) FROM listings l WHERE l.seller_id = me), '[]'::jsonb),
        'offers_made', COALESCE((SELECT jsonb_agg(to_jsonb(b) ORDER BY b.created_at) FROM bids b WHERE b.bidder_id = me), '[]'::jsonb),
        'messages', COALESCE((SELECT jsonb_agg(to_jsonb(m) ORDER BY m.created_at) FROM chat_messages m
                              WHERE m.sender_id = me OR m.recipient_id = me), '[]'::jsonb),
        'ratings_given', COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.created_at) FROM ratings r WHERE r.rater_id = me), '[]'::jsonb),
        'ratings_received', COALESCE((SELECT jsonb_agg(to_jsonb(r) ORDER BY r.created_at) FROM ratings r WHERE r.rated_user_id = me), '[]'::jsonb),
        'reports_made', COALESCE((SELECT jsonb_agg(to_jsonb(x) ORDER BY x.created_at) FROM reports x WHERE x.reporter_id = me), '[]'::jsonb),
        'notifications', COALESCE((SELECT jsonb_agg(to_jsonb(n) ORDER BY n.created_at) FROM notifications n WHERE n.user_id = me), '[]'::jsonb),
        'consent_records', COALESCE((SELECT jsonb_agg(to_jsonb(c) ORDER BY c.accepted_at) FROM consent_records c WHERE c.user_id = me), '[]'::jsonb),
        'privacy_requests', COALESCE((SELECT jsonb_agg(to_jsonb(q) ORDER BY q.created_at) FROM privacy_requests q WHERE q.user_id = me), '[]'::jsonb)
    );
END;
$$;
REVOKE ALL ON FUNCTION public.export_my_data() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.export_my_data() TO authenticated;
