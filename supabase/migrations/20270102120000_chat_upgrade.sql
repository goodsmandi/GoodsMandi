-- 20270102120000_chat_upgrade.sql
-- A fuller chat. Everything here is additive, so the site that is live before this is merged keeps working.
--   1. chat_messages: replies, edits, reactions and meet-up plans
--   2. chat_prefs: pin, mute, archive and mark as unread, per person and chat
--   3. user_blocks: stop someone from messaging you or making offers to you
--   4. Rules on new messages, and the functions that change a message afterwards
--   5. get_my_chats(): the chat list, and the unread count that goes with it
--   6. "Typing" and "In this chat now" only reach the two people in a chat
--   7. Settings: share activity, saved replies
--   8. Reports and "Download my data" cover the new things

------------------------------------------------------------------------------
-- 1. New columns on messages
------------------------------------------------------------------------------
ALTER TABLE public.chat_messages
    ADD COLUMN IF NOT EXISTS reply_to uuid REFERENCES public.chat_messages(id) ON DELETE SET NULL,
    ADD COLUMN IF NOT EXISTS edited_at timestamptz,
    -- {"<user id>": "👍"}: one reaction per person
    ADD COLUMN IF NOT EXISTS reactions jsonb NOT NULL DEFAULT '{}'::jsonb,
    -- Set together when the message proposes a place and time to meet
    ADD COLUMN IF NOT EXISTS meetup_place text,
    ADD COLUMN IF NOT EXISTS meetup_at timestamptz,
    ADD COLUMN IF NOT EXISTS meetup_status text;

ALTER TABLE public.chat_messages DROP CONSTRAINT IF EXISTS chat_messages_meetup_check;
ALTER TABLE public.chat_messages ADD CONSTRAINT chat_messages_meetup_check CHECK (
    (meetup_place IS NULL AND meetup_at IS NULL AND meetup_status IS NULL)
    OR (meetup_place IS NOT NULL AND meetup_at IS NOT NULL AND meetup_status IS NOT NULL
        AND char_length(meetup_place) BETWEEN 2 AND 80
        AND meetup_status IN ('proposed', 'accepted', 'declined', 'cancelled'))
);

CREATE INDEX IF NOT EXISTS idx_chat_messages_reply_to
    ON public.chat_messages (reply_to) WHERE reply_to IS NOT NULL;
-- Opening a chat reads the newest messages of one item, page by page
CREATE INDEX IF NOT EXISTS idx_chat_messages_listing_created
    ON public.chat_messages (listing_id, created_at DESC);

------------------------------------------------------------------------------
-- 2. Pin, mute, archive, mark as unread
------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.chat_prefs (
    user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    listing_id uuid NOT NULL REFERENCES public.listings(id) ON DELETE CASCADE,
    other_user_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    pinned_at timestamptz,
    archived_at timestamptz,
    muted boolean NOT NULL DEFAULT false,
    marked_unread boolean NOT NULL DEFAULT false,
    PRIMARY KEY (user_id, listing_id, other_user_id)
);
CREATE INDEX IF NOT EXISTS idx_chat_prefs_listing ON public.chat_prefs (listing_id);
CREATE INDEX IF NOT EXISTS idx_chat_prefs_other ON public.chat_prefs (other_user_id);

ALTER TABLE public.chat_prefs ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.chat_prefs FROM anon, authenticated;
GRANT SELECT ON public.chat_prefs TO authenticated;

-- Only you can see that you muted or archived someone. Writes go through set_chat_pref().
DROP POLICY IF EXISTS "chat_prefs_select_own" ON public.chat_prefs;
CREATE POLICY "chat_prefs_select_own" ON public.chat_prefs FOR SELECT TO authenticated
USING (user_id = (SELECT auth.uid()));

-- A NULL argument leaves that choice as it is
CREATE OR REPLACE FUNCTION public.set_chat_pref(
    p_listing uuid,
    p_other uuid,
    p_pinned boolean DEFAULT NULL,
    p_archived boolean DEFAULT NULL,
    p_muted boolean DEFAULT NULL,
    p_unread boolean DEFAULT NULL
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    me uuid := auth.uid();
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in again.';
    END IF;
    IF NOT EXISTS (
        SELECT 1 FROM chat_messages
        WHERE listing_id = p_listing
          AND ((sender_id = me AND recipient_id = p_other) OR (sender_id = p_other AND recipient_id = me))
    ) THEN
        RAISE EXCEPTION 'This chat has no messages yet.';
    END IF;

    INSERT INTO chat_prefs AS cp (user_id, listing_id, other_user_id, pinned_at, archived_at, muted, marked_unread)
    VALUES (me, p_listing, p_other,
            CASE WHEN p_pinned THEN now() END,
            CASE WHEN p_archived THEN now() END,
            COALESCE(p_muted, false),
            COALESCE(p_unread, false))
    ON CONFLICT (user_id, listing_id, other_user_id) DO UPDATE SET
        pinned_at = CASE WHEN p_pinned IS NULL THEN cp.pinned_at WHEN p_pinned THEN COALESCE(cp.pinned_at, now()) END,
        archived_at = CASE WHEN p_archived IS NULL THEN cp.archived_at WHEN p_archived THEN now() END,
        muted = COALESCE(p_muted, cp.muted),
        marked_unread = COALESCE(p_unread, cp.marked_unread);
END;
$$;
REVOKE ALL ON FUNCTION public.set_chat_pref(uuid, uuid, boolean, boolean, boolean, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.set_chat_pref(uuid, uuid, boolean, boolean, boolean, boolean) TO authenticated;

------------------------------------------------------------------------------
-- 3. Blocking someone
------------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.user_blocks (
    blocker_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    blocked_id uuid NOT NULL REFERENCES public.profiles(id) ON DELETE CASCADE,
    created_at timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (blocker_id, blocked_id),
    CHECK (blocker_id <> blocked_id)
);
CREATE INDEX IF NOT EXISTS idx_user_blocks_blocked ON public.user_blocks (blocked_id);

ALTER TABLE public.user_blocks ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.user_blocks FROM anon, authenticated;
GRANT SELECT, DELETE ON public.user_blocks TO authenticated;
GRANT INSERT (blocker_id, blocked_id) ON public.user_blocks TO authenticated;

-- You see and change only the people you blocked. Nobody is told that they were blocked.
DROP POLICY IF EXISTS "user_blocks_select_own" ON public.user_blocks;
CREATE POLICY "user_blocks_select_own" ON public.user_blocks FOR SELECT TO authenticated
USING (blocker_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS "user_blocks_insert_own" ON public.user_blocks;
CREATE POLICY "user_blocks_insert_own" ON public.user_blocks FOR INSERT TO authenticated
WITH CHECK (blocker_id = (SELECT auth.uid()));
DROP POLICY IF EXISTS "user_blocks_delete_own" ON public.user_blocks;
CREATE POLICY "user_blocks_delete_own" ON public.user_blocks FOR DELETE TO authenticated
USING (blocker_id = (SELECT auth.uid()));

-- True when either of the two blocked the other. Only answers for the people involved.
-- The rule on new messages runs as the caller, so the caller must be able to run it.
CREATE OR REPLACE FUNCTION public.chat_blocked(p_a uuid, p_b uuid)
RETURNS boolean
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
    SELECT auth.uid() IN (p_a, p_b) AND EXISTS (
        SELECT 1 FROM user_blocks
        WHERE (blocker_id = p_a AND blocked_id = p_b) OR (blocker_id = p_b AND blocked_id = p_a)
    );
$$;
REVOKE ALL ON FUNCTION public.chat_blocked(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.chat_blocked(uuid, uuid) TO authenticated;

-- Same rule as in 20261112120000, plus the block
DROP POLICY IF EXISTS "chat_messages_insert_policy" ON public.chat_messages;
CREATE POLICY "chat_messages_insert_policy"
ON public.chat_messages FOR INSERT
TO authenticated
WITH CHECK (
    chat_messages.sender_id = (SELECT auth.uid())
    AND chat_messages.sender_id != chat_messages.recipient_id
    AND NOT public.is_banned((SELECT auth.uid()))
    AND NOT public.chat_blocked(chat_messages.sender_id, chat_messages.recipient_id)
    AND EXISTS (
        SELECT 1 FROM listings l
        WHERE l.id = chat_messages.listing_id
          AND (
              -- a buyer writing to the seller (the listing must be visible to them)
              l.seller_id = chat_messages.recipient_id
              -- the seller writing to someone who made an offer or wrote first
              OR (
                  l.seller_id = chat_messages.sender_id
                  AND (
                      EXISTS (
                          SELECT 1 FROM bids b
                          WHERE b.listing_id = l.id AND b.bidder_id = chat_messages.recipient_id
                      )
                      OR public.has_messaged(l.id, chat_messages.recipient_id, chat_messages.sender_id)
                  )
              )
          )
    )
);

-- No new or changed offers between two people when one blocked the other
CREATE OR REPLACE FUNCTION public.check_bid_block()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF auth.uid() IS NOT NULL
       AND chat_blocked(NEW.bidder_id, (SELECT seller_id FROM listings WHERE id = NEW.listing_id)) THEN
        RAISE EXCEPTION 'You can''t make an offer on this item.';
    END IF;
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.check_bid_block() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_check_bid_block ON public.bids;
CREATE TRIGGER trg_check_bid_block
    BEFORE INSERT OR UPDATE OF bid_amount ON public.bids
    FOR EACH ROW EXECUTE PROCEDURE public.check_bid_block();

------------------------------------------------------------------------------
-- 4. Rules on messages
------------------------------------------------------------------------------
-- What a signed-in person may put in a new message. Times, edits and reactions are never theirs to set.
CREATE OR REPLACE FUNCTION public.prepare_chat_message()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    -- Trusted code (dashboard, service role) is not limited
    IF auth.uid() IS NULL THEN
        RETURN NEW;
    END IF;

    NEW.created_at := now();
    NEW.edited_at := NULL;
    NEW.deleted_at := NULL;
    NEW.reactions := '{}'::jsonb;

    IF NEW.reply_to IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM chat_messages m
        WHERE m.id = NEW.reply_to
          AND m.listing_id = NEW.listing_id
          AND ((m.sender_id = NEW.sender_id AND m.recipient_id = NEW.recipient_id)
            OR (m.sender_id = NEW.recipient_id AND m.recipient_id = NEW.sender_id))
    ) THEN
        RAISE EXCEPTION 'You can only reply to a message in this chat.';
    END IF;

    IF NEW.meetup_at IS NULL AND NEW.meetup_place IS NULL THEN
        NEW.meetup_status := NULL;
        RETURN NEW;
    END IF;

    NEW.meetup_place := btrim(regexp_replace(COALESCE(NEW.meetup_place, ''), '\s+', ' ', 'g'));
    IF char_length(NEW.meetup_place) NOT BETWEEN 2 AND 80 THEN
        RAISE EXCEPTION 'Say where to meet, in 2 to 80 characters.';
    END IF;
    IF NEW.meetup_at IS NULL OR NEW.meetup_at < now() OR NEW.meetup_at > now() + interval '30 days' THEN
        RAISE EXCEPTION 'Pick a time in the next 30 days.';
    END IF;
    NEW.meetup_status := 'proposed';
    NEW.photo_path := NULL;
    -- Plain words too, for the chat list, reports and the data download
    NEW.message_text := '📍 Meet-up: ' || NEW.meetup_place || ', '
        || to_char(NEW.meetup_at AT TIME ZONE 'Asia/Kolkata', 'FMDy FMDD Mon, FMHH12:MI AM');
    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.prepare_chat_message() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_prepare_chat_message ON public.chat_messages;
CREATE TRIGGER trg_prepare_chat_message
    BEFORE INSERT ON public.chat_messages
    FOR EACH ROW EXECUTE PROCEDURE public.prepare_chat_message();

-- Internal: one message of the caller's own chats, locked, or an error.
-- p_writing: the caller is adding something the other person sees, so a ban or a block stops it.
CREATE OR REPLACE FUNCTION public.chat_message_for_update(p_message uuid, p_writing boolean)
RETURNS public.chat_messages
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    me uuid := auth.uid();
    m chat_messages;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in again.';
    END IF;
    SELECT * INTO m FROM chat_messages WHERE id = p_message AND me IN (sender_id, recipient_id) FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'That message no longer exists.';
    END IF;
    IF p_writing AND (is_banned(me) OR chat_blocked(m.sender_id, m.recipient_id)) THEN
        RAISE EXCEPTION 'You can''t send messages in this chat.';
    END IF;
    RETURN m;
END;
$$;
REVOKE ALL ON FUNCTION public.chat_message_for_update(uuid, boolean) FROM PUBLIC, anon, authenticated;

-- Fix a typo: your own text, for 15 minutes. The other person sees "edited".
CREATE OR REPLACE FUNCTION public.edit_chat_message(p_message uuid, p_text text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    m chat_messages := chat_message_for_update(p_message, true);
    clean text := btrim(COALESCE(p_text, ''));
BEGIN
    IF m.sender_id <> auth.uid() THEN
        RAISE EXCEPTION 'You can only edit messages you sent.';
    END IF;
    IF m.deleted_at IS NOT NULL OR m.meetup_at IS NOT NULL THEN
        RAISE EXCEPTION 'This message can''t be edited.';
    END IF;
    IF m.created_at < now() - interval '15 minutes' THEN
        RAISE EXCEPTION 'Messages can be edited for 15 minutes after you send them.';
    END IF;
    IF char_length(clean) NOT BETWEEN 1 AND 1000 THEN
        RAISE EXCEPTION 'Write between 1 and 1000 characters.';
    END IF;
    IF clean = m.message_text THEN
        RETURN;
    END IF;
    UPDATE chat_messages SET message_text = clean, edited_at = now() WHERE id = p_message;
END;
$$;
REVOKE ALL ON FUNCTION public.edit_chat_message(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.edit_chat_message(uuid, text) TO authenticated;

-- One reaction per person. NULL takes yours off.
CREATE OR REPLACE FUNCTION public.react_to_message(p_message uuid, p_emoji text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    m chat_messages := chat_message_for_update(p_message, true);
    me text := auth.uid()::text;
BEGIN
    IF m.deleted_at IS NOT NULL THEN
        RAISE EXCEPTION 'That message was deleted.';
    END IF;
    IF p_emoji IS NOT NULL AND p_emoji NOT IN ('👍', '❤️', '😂', '😮', '🙏', '✅') THEN
        RAISE EXCEPTION 'That reaction isn''t available.';
    END IF;
    UPDATE chat_messages
    SET reactions = CASE WHEN p_emoji IS NULL THEN reactions - me
                         ELSE reactions || jsonb_build_object(me, p_emoji) END
    WHERE id = p_message;
END;
$$;
REVOKE ALL ON FUNCTION public.react_to_message(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.react_to_message(uuid, text) TO authenticated;

ALTER TABLE public.notifications DROP CONSTRAINT IF EXISTS notifications_kind_check;
ALTER TABLE public.notifications
    ADD CONSTRAINT notifications_kind_check CHECK (kind IN (
        'new_offer', 'offer_changed', 'offer_accepted', 'listing_sold', 'backup_chosen',
        'deal_cancelled', 'listing_relisted', 'new_message', 'report_reviewed',
        'warning_received', 'account_banned', 'account_unbanned', 'listing_removed',
        'listing_expired', 'privacy_request_update', 'listing_restored',
        'buyer_cancelled_relisted', 'buyer_cancelled_promoted',
        'moderator_message', 'meetup_update'
    ));

-- Say yes or no to a meet-up, or call it off
CREATE OR REPLACE FUNCTION public.answer_meetup(p_message uuid, p_answer text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    me uuid := auth.uid();
    -- Turning a plan down stays possible after a block
    m chat_messages := chat_message_for_update(p_message, p_answer = 'accepted');
BEGIN
    IF p_answer IS NULL OR p_answer NOT IN ('accepted', 'declined', 'cancelled') THEN
        RAISE EXCEPTION 'Choose yes, no or cancel.';
    END IF;
    IF m.meetup_at IS NULL OR m.meetup_status NOT IN ('proposed', 'accepted') THEN
        RAISE EXCEPTION 'This meet-up is no longer open.';
    END IF;
    IF p_answer IN ('accepted', 'declined') AND (m.meetup_status <> 'proposed' OR m.recipient_id <> me) THEN
        RAISE EXCEPTION 'Only the person who was asked can answer.';
    END IF;
    IF p_answer = 'cancelled' AND m.meetup_status = 'proposed' AND m.sender_id <> me THEN
        RAISE EXCEPTION 'Only the person who suggested it can take it back.';
    END IF;
    IF p_answer = 'accepted' AND m.meetup_at < now() THEN
        RAISE EXCEPTION 'That time has passed. Suggest a new one.';
    END IF;

    -- One agreed plan per chat: a new yes replaces older plans
    IF p_answer = 'accepted' THEN
        UPDATE chat_messages SET meetup_status = 'cancelled'
        WHERE listing_id = m.listing_id AND id <> m.id
          AND meetup_status IN ('proposed', 'accepted')
          AND ((sender_id = m.sender_id AND recipient_id = m.recipient_id)
            OR (sender_id = m.recipient_id AND recipient_id = m.sender_id));
    END IF;
    UPDATE chat_messages SET meetup_status = p_answer WHERE id = m.id;

    PERFORM notify(p.other, 'meetup_update', m.listing_id, me)
    FROM (SELECT CASE WHEN m.sender_id = me THEN m.recipient_id ELSE m.sender_id END AS other) p
    WHERE NOT chat_blocked(me, p.other)
      AND NOT EXISTS (
          SELECT 1 FROM chat_prefs cp
          WHERE cp.user_id = p.other AND cp.listing_id = m.listing_id AND cp.other_user_id = me AND cp.muted
      );
END;
$$;
REVOKE ALL ON FUNCTION public.answer_meetup(uuid, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.answer_meetup(uuid, text) TO authenticated;

-- Replaces the version from 20261203120000: reactions and the meet-up go too
CREATE OR REPLACE FUNCTION public.delete_chat_message(p_message uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    me uuid := auth.uid();
    m chat_messages;
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Please log in again.';
    END IF;

    SELECT * INTO m FROM chat_messages WHERE id = p_message FOR UPDATE;
    IF NOT FOUND OR m.sender_id <> me THEN
        RAISE EXCEPTION 'You can only delete messages you sent.';
    END IF;
    IF m.deleted_at IS NOT NULL THEN
        RETURN;
    END IF;
    IF m.meetup_status = 'accepted' AND m.meetup_at > now() THEN
        RAISE EXCEPTION 'You both agreed to this meet-up. Cancel it first.';
    END IF;

    UPDATE chat_messages
    SET message_text = 'This message was deleted',
        photo_path = NULL,
        reactions = '{}'::jsonb,
        meetup_place = NULL,
        meetup_at = NULL,
        meetup_status = NULL,
        deleted_at = now()
    WHERE id = p_message;
END;
$$;
REVOKE ALL ON FUNCTION public.delete_chat_message(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.delete_chat_message(uuid) TO authenticated;

-- Replaces the version from 20261113120000: nothing for a muted chat
CREATE OR REPLACE FUNCTION public.notify_on_message()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF EXISTS (
        SELECT 1 FROM chat_prefs
        WHERE user_id = NEW.recipient_id AND listing_id = NEW.listing_id
          AND other_user_id = NEW.sender_id AND muted
    ) THEN
        RETURN NULL;
    END IF;
    UPDATE notifications SET created_at = now()
    WHERE user_id = NEW.recipient_id
      AND kind = 'new_message'
      AND listing_id = NEW.listing_id
      AND actor_id = NEW.sender_id
      AND read_at IS NULL;
    IF NOT FOUND THEN
        PERFORM notify(NEW.recipient_id, 'new_message', NEW.listing_id, NEW.sender_id);
    END IF;
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.notify_on_message() FROM PUBLIC, anon, authenticated;

-- Replaces the version from 20261126120000: opening a chat also clears "marked as unread"
CREATE OR REPLACE FUNCTION public.mark_chat_read(p_listing_id uuid, p_other_user_id uuid)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    me uuid := auth.uid();
BEGIN
    IF me IS NULL THEN
        RAISE EXCEPTION 'Not signed in' USING ERRCODE = '42501';
    END IF;

    -- Only conversations that actually exist get a read mark
    IF NOT EXISTS (
        SELECT 1 FROM chat_messages
        WHERE listing_id = p_listing_id
          AND ((sender_id = me AND recipient_id = p_other_user_id)
            OR (sender_id = p_other_user_id AND recipient_id = me))
    ) THEN
        RETURN;
    END IF;

    INSERT INTO chat_reads (user_id, listing_id, other_user_id, last_read_at)
    VALUES (me, p_listing_id, p_other_user_id, now())
    ON CONFLICT (user_id, listing_id, other_user_id)
    DO UPDATE SET last_read_at = EXCLUDED.last_read_at;

    UPDATE chat_prefs SET marked_unread = false
    WHERE user_id = me AND listing_id = p_listing_id AND other_user_id = p_other_user_id AND marked_unread;

    UPDATE notifications SET read_at = now()
    WHERE user_id = me
      AND kind IN ('new_message', 'meetup_update')
      AND listing_id = p_listing_id
      AND actor_id = p_other_user_id
      AND read_at IS NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.mark_chat_read(uuid, uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.mark_chat_read(uuid, uuid) TO authenticated;

------------------------------------------------------------------------------
-- 5. The chat list
------------------------------------------------------------------------------
-- get_my_conversations() stays for tabs that are still open on the older site.
-- SECURITY INVOKER: listings and read marks the caller can't see come back as NULL.
CREATE OR REPLACE FUNCTION public.get_my_chats()
RETURNS TABLE (
    listing_id uuid,
    other_user_id uuid,
    listing_title text,
    listing_photo text,
    listing_price numeric,
    listing_status text,
    i_am_seller boolean,
    other_user_name text,
    other_user_photo text,
    last_message text,
    last_message_mine boolean,
    last_message_time timestamptz,
    last_message_seen boolean,
    last_message_deleted boolean,
    unread_count integer,
    marked_unread boolean,
    pinned boolean,
    muted boolean,
    archived boolean,
    blocked boolean,
    offer_amount numeric,
    offer_status text,
    meetup_at timestamptz,
    meetup_place text
)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
    WITH mine AS MATERIALIZED (
        SELECT c.id, c.listing_id, c.sender_id, c.message_text, c.created_at, c.deleted_at,
               c.meetup_at, c.meetup_place, c.meetup_status,
               CASE WHEN c.sender_id = auth.uid() THEN c.recipient_id ELSE c.sender_id END AS other_id
        FROM chat_messages c
        WHERE c.sender_id = auth.uid() OR c.recipient_id = auth.uid()
    ),
    latest AS (
        SELECT DISTINCT ON (m.listing_id, m.other_id) m.*
        FROM mine m
        ORDER BY m.listing_id, m.other_id, m.created_at DESC, m.id
    ),
    myreads AS (
        SELECT r.* FROM chat_reads r WHERE r.user_id = auth.uid()
    ),
    unread AS (
        SELECT m.listing_id, m.other_id, count(*)::int AS n
        FROM mine m
        LEFT JOIN myreads r ON r.listing_id = m.listing_id AND r.other_user_id = m.other_id
        WHERE m.sender_id = m.other_id AND m.deleted_at IS NULL
          AND m.created_at > COALESCE(r.last_read_at, '-infinity'::timestamptz)
        GROUP BY m.listing_id, m.other_id
    ),
    plans AS (
        SELECT DISTINCT ON (m.listing_id, m.other_id) m.listing_id, m.other_id, m.meetup_at, m.meetup_place
        FROM mine m
        WHERE m.meetup_status = 'accepted' AND m.meetup_at > now() - interval '1 hour'
        ORDER BY m.listing_id, m.other_id, m.meetup_at
    )
    SELECT
        lt.listing_id,
        lt.other_id,
        l.title,
        l.photos[1],
        l.asking_price::numeric,
        l.status::text,
        l.seller_id = auth.uid(),
        p.name,
        p.profile_photo_url,
        lt.message_text,
        lt.sender_id = auth.uid(),
        lt.created_at,
        (lt.sender_id = auth.uid() AND theirs.last_read_at IS NOT NULL AND theirs.last_read_at >= lt.created_at),
        lt.deleted_at IS NOT NULL,
        COALESCE(u.n, 0),
        COALESCE(cp.marked_unread, false),
        cp.pinned_at IS NOT NULL,
        COALESCE(cp.muted, false),
        -- A new message brings an archived chat back, unless it is muted
        cp.archived_at IS NOT NULL AND (cp.muted OR cp.archived_at >= lt.created_at),
        ub.blocked_id IS NOT NULL,
        b.bid_amount::numeric,
        b.status::text,
        pl.meetup_at,
        pl.meetup_place
    FROM latest lt
    LEFT JOIN listings l ON l.id = lt.listing_id
    LEFT JOIN profiles p ON p.id = lt.other_id
    LEFT JOIN chat_reads theirs
           ON theirs.user_id = lt.other_id AND theirs.listing_id = lt.listing_id AND theirs.other_user_id = auth.uid()
    LEFT JOIN unread u ON u.listing_id = lt.listing_id AND u.other_id = lt.other_id
    LEFT JOIN plans pl ON pl.listing_id = lt.listing_id AND pl.other_id = lt.other_id
    LEFT JOIN chat_prefs cp
           ON cp.user_id = auth.uid() AND cp.listing_id = lt.listing_id AND cp.other_user_id = lt.other_id
    LEFT JOIN user_blocks ub ON ub.blocker_id = auth.uid() AND ub.blocked_id = lt.other_id
    LEFT JOIN bids b
           ON b.listing_id = lt.listing_id
          AND b.bidder_id = CASE WHEN l.seller_id = auth.uid() THEN lt.other_id ELSE auth.uid() END
    ORDER BY cp.pinned_at IS NULL, lt.created_at DESC
    LIMIT 300;
$$;
REVOKE ALL ON FUNCTION public.get_my_chats() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_my_chats() TO authenticated;

-- Replaces the version from 20261126120000: muted and blocked chats don't count, and a chat
-- you marked as unread counts as one.
CREATE OR REPLACE FUNCTION public.get_unread_chat_count()
RETURNS integer
LANGUAGE sql
STABLE
SET search_path = public
AS $$
    WITH unread AS (
        SELECT c.listing_id, c.sender_id AS other_id, count(*) AS n
        FROM chat_messages c
        LEFT JOIN chat_reads r
               ON r.user_id = auth.uid() AND r.listing_id = c.listing_id AND r.other_user_id = c.sender_id
        WHERE c.recipient_id = auth.uid()
          AND c.deleted_at IS NULL
          AND c.created_at > COALESCE(r.last_read_at, '-infinity'::timestamptz)
        GROUP BY c.listing_id, c.sender_id
    ),
    marked AS (
        SELECT cp.listing_id, cp.other_user_id AS other_id FROM chat_prefs cp
        WHERE cp.user_id = auth.uid() AND cp.marked_unread
    )
    SELECT COALESCE(sum(COALESCE(u.n, 1)), 0)::int
    FROM unread u
    FULL JOIN marked k ON k.listing_id = u.listing_id AND k.other_id = u.other_id
    WHERE NOT EXISTS (
              SELECT 1 FROM chat_prefs cp
              WHERE cp.user_id = auth.uid() AND cp.muted
                AND cp.listing_id = COALESCE(u.listing_id, k.listing_id)
                AND cp.other_user_id = COALESCE(u.other_id, k.other_id)
          )
      AND NOT EXISTS (
              SELECT 1 FROM user_blocks ub
              WHERE ub.blocker_id = auth.uid() AND ub.blocked_id = COALESCE(u.other_id, k.other_id)
          );
$$;
REVOKE ALL ON FUNCTION public.get_unread_chat_count() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.get_unread_chat_count() TO authenticated;

------------------------------------------------------------------------------
-- 6. "Typing" and "In this chat now"
------------------------------------------------------------------------------
-- These are live signals between two open tabs. Nothing is stored. The channel is named
-- chat-live:<listing>:<person>:<person>, and only those two people can join it.
CREATE OR REPLACE FUNCTION public.is_my_chat_topic(p_topic text)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    parts text[] := string_to_array(p_topic, ':');
BEGIN
    IF auth.uid() IS NULL OR cardinality(parts) IS DISTINCT FROM 4 OR parts[1] <> 'chat-live' THEN
        RETURN false;
    END IF;
    RETURN auth.uid() IN (parts[3]::uuid, parts[4]::uuid)
       AND parts[3] < parts[4]
       AND NOT chat_blocked(parts[3]::uuid, parts[4]::uuid);
EXCEPTION WHEN invalid_text_representation THEN
    RETURN false;
END;
$$;
REVOKE ALL ON FUNCTION public.is_my_chat_topic(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.is_my_chat_topic(text) TO authenticated;

-- Supabase owns the realtime schema, and it is missing in some test databases
DO $$
BEGIN
    IF to_regclass('realtime.messages') IS NULL THEN
        RETURN;
    END IF;
    EXECUTE 'DROP POLICY IF EXISTS "chat_live_receive" ON realtime.messages';
    EXECUTE 'CREATE POLICY "chat_live_receive" ON realtime.messages FOR SELECT TO authenticated
             USING (extension IN (''broadcast'', ''presence'') AND public.is_my_chat_topic((SELECT realtime.topic())))';
    EXECUTE 'DROP POLICY IF EXISTS "chat_live_send" ON realtime.messages';
    EXECUTE 'CREATE POLICY "chat_live_send" ON realtime.messages FOR INSERT TO authenticated
             WITH CHECK (extension IN (''broadcast'', ''presence'') AND public.is_my_chat_topic((SELECT realtime.topic())))';
END $$;

------------------------------------------------------------------------------
-- 7. Settings
------------------------------------------------------------------------------
ALTER TABLE public.user_settings
    ADD COLUMN IF NOT EXISTS share_activity boolean NOT NULL DEFAULT true,
    -- Your own quick replies. NULL means the standard ones.
    ADD COLUMN IF NOT EXISTS chat_quick_replies text[];
ALTER TABLE public.user_settings DROP CONSTRAINT IF EXISTS user_settings_quick_replies_check;
ALTER TABLE public.user_settings ADD CONSTRAINT user_settings_quick_replies_check CHECK (
    chat_quick_replies IS NULL
    OR (cardinality(chat_quick_replies) <= 8
        AND array_position(chat_quick_replies, NULL) IS NULL
        AND array_position(chat_quick_replies, '') IS NULL
        AND char_length(array_to_string(chat_quick_replies, '')) <= 1200)
);

------------------------------------------------------------------------------
-- 8. Reports and "Download my data"
------------------------------------------------------------------------------
-- Same as in 20261201120000, plus whether the reported chat's messages were edited
CREATE OR REPLACE FUNCTION public.snapshot_report_chat()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    m chat_messages;
    chat_listing uuid;
BEGIN
    IF NEW.reported_message_id IS NULL AND NOT NEW.from_chat THEN
        RETURN NEW;
    END IF;

    IF NEW.reported_message_id IS NOT NULL THEN
        SELECT * INTO m FROM chat_messages WHERE id = NEW.reported_message_id;
        IF NOT FOUND THEN
            RAISE EXCEPTION 'That message no longer exists.';
        END IF;
        -- You can report what the other person sent to you, nothing else
        IF m.sender_id <> NEW.reported_user_id OR m.recipient_id IS DISTINCT FROM NEW.reporter_id THEN
            RAISE EXCEPTION 'You can only report messages that were sent to you.';
        END IF;
        chat_listing := m.listing_id;
        NEW.reported_listing_id := m.listing_id;
    ELSE
        chat_listing := NEW.reported_listing_id;
        IF chat_listing IS NULL THEN
            RAISE EXCEPTION 'Open the chat from the item to report it.';
        END IF;
    END IF;

    -- A message report keeps 11 messages before it, itself, and 3 after. A chat report keeps the last 15.
    WITH conv AS (
        SELECT c.*, row_number() OVER (ORDER BY c.created_at, c.id) AS rn
        FROM chat_messages c
        WHERE c.listing_id = chat_listing
          AND ((c.sender_id = NEW.reporter_id AND c.recipient_id = NEW.reported_user_id)
            OR (c.sender_id = NEW.reported_user_id AND c.recipient_id = NEW.reporter_id))
    ),
    pos AS (
        SELECT max(rn) AS last_rn, max(rn) FILTER (WHERE id = NEW.reported_message_id) AS target_rn FROM conv
    )
    SELECT coalesce(jsonb_agg(
               jsonb_build_object(
                   'from', CASE WHEN conv.sender_id = NEW.reporter_id THEN 'reporter' ELSE 'reported' END,
                   'text', conv.message_text,
                   'photo', conv.photo_path,
                   'at', conv.created_at,
                   'edited', conv.edited_at IS NOT NULL,
                   'reported', conv.id = NEW.reported_message_id
               ) ORDER BY conv.rn), '[]'::jsonb)
    INTO NEW.chat_context
    FROM conv, pos
    WHERE CASE WHEN pos.target_rn IS NULL THEN conv.rn > pos.last_rn - 15
               ELSE conv.rn BETWEEN pos.target_rn - 11 AND pos.target_rn + 3 END;

    RETURN NEW;
END;
$$;
REVOKE ALL ON FUNCTION public.snapshot_report_chat() FROM PUBLIC, anon, authenticated;

-- Same as in 20270101140000, plus the chat choices and the people you blocked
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
        'chat_choices', COALESCE((SELECT jsonb_agg(to_jsonb(cp) - 'user_id') FROM chat_prefs cp WHERE cp.user_id = me), '[]'::jsonb),
        'blocked_people', COALESCE((SELECT jsonb_agg(to_jsonb(ub) - 'blocker_id' ORDER BY ub.created_at) FROM user_blocks ub WHERE ub.blocker_id = me), '[]'::jsonb),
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
