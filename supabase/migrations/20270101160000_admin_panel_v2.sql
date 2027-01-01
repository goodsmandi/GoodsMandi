-- 20270101160000_admin_panel_v2.sql
-- A more detailed and quicker admin panel:
--   1. Report deadlines, from the promises in the Terms (2 hours, 36 hours, 7 days)
--   2. Every report decision is logged, with who made it and why, and can be undone
--   3. admin_work_queue():    everything waiting for an admin, most urgent first
--   4. admin_counts():        the numbers on the filter buttons, and who the admins are
--   5. admin_insights():      trends, categories and how items sell, for 7, 30 or 90 days
--   6. admin_search():        find a student or an item from anywhere in the panel
--   7. Users and listings:    sorting, more filters, more detail per row
--   8. admin_get_listing():   one item with its offers, reports and history
--   9. Working on several at once: admin_bulk_listings(), admin_message_users()
--  10. admin_add_note():      a private note about a student, kept in the activity log
--  11. admin_activity():      the activity log with search, dates and a filter by admin
-- Every function checks that the caller is an admin first. The website version before this
-- one keeps working after this file has run, so run it before the new site goes live.
-- Re-running this file is safe.

------------------------------------------------------------------------------
-- 1. Report deadlines
------------------------------------------------------------------------------
-- Same promises as the last section of src/lib/terms.ts. A report doesn't say whether a photo
-- is an intimate one, so every photo report gets the shortest time.
CREATE OR REPLACE FUNCTION public.report_due_at(p_category text, p_created timestamptz)
RETURNS timestamptz
LANGUAGE sql
STABLE
SET search_path = public
AS $$
    SELECT p_created + CASE
        WHEN p_category = 'Inappropriate photo' THEN interval '2 hours'
        WHEN p_category IN ('Threats', 'Harassment', 'Fake/Prohibited item', 'Scam', 'Misleading listing') THEN interval '36 hours'
        ELSE interval '7 days'
    END;
$$;
REVOKE ALL ON FUNCTION public.report_due_at(text, timestamptz) FROM PUBLIC, anon, authenticated;

------------------------------------------------------------------------------
-- 2. Report decisions
------------------------------------------------------------------------------
ALTER TABLE public.admin_actions
    ADD COLUMN IF NOT EXISTS target_report_id uuid REFERENCES public.reports(id) ON DELETE SET NULL;
CREATE INDEX IF NOT EXISTS idx_admin_actions_target_report ON public.admin_actions (target_report_id);

-- Logs the decision however it is made. The reason comes from the functions below.
CREATE OR REPLACE FUNCTION public.log_report_decision()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NEW.status IS NOT DISTINCT FROM OLD.status THEN
        RETURN NULL;
    END IF;
    INSERT INTO admin_actions (admin_id, action, target_user_id, target_listing_id, target_report_id, reason)
    VALUES (
        auth.uid(),
        CASE NEW.status WHEN 'confirmed' THEN 'report_confirmed' WHEN 'dismissed' THEN 'report_dismissed' ELSE 'report_reopened' END,
        NEW.reported_user_id, NEW.reported_listing_id, NEW.id,
        NULLIF(left(btrim(COALESCE(current_setting('goodsmandi.report_note', true), '')), 500), '')
    );
    RETURN NULL;
END;
$$;
REVOKE ALL ON FUNCTION public.log_report_decision() FROM PUBLIC, anon, authenticated;

-- Triggers run in name order. This one goes before trg_handle_report_confirmation, which may
-- ban the person and, with that, forget who is signed in.
DROP TRIGGER IF EXISTS trg_a_log_report_decision ON public.reports;
CREATE TRIGGER trg_a_log_report_decision
    AFTER UPDATE OF status ON public.reports
    FOR EACH ROW EXECUTE PROCEDURE public.log_report_decision();

-- Decides a waiting report in one step: confirm (one warning, a ban at three) or dismiss, and
-- with a confirmed one, also take the reported item down or ban the person straight away.
CREATE OR REPLACE FUNCTION public.admin_decide_report(
    p_report uuid,
    p_decision text,
    p_note text DEFAULT NULL,
    p_remove_listing boolean DEFAULT false,
    p_ban boolean DEFAULT false
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    admin uuid := auth.uid();
    r reports;
    was_banned boolean;
    now_banned boolean;
    warnings integer;
    removed boolean := false;
    note text := NULLIF(left(btrim(COALESCE(p_note, '')), 500), '');
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Only admins can do this.';
    END IF;
    IF p_decision IS NULL OR p_decision NOT IN ('confirmed', 'dismissed') THEN
        RAISE EXCEPTION 'Choose to confirm or dismiss the report.';
    END IF;
    IF p_decision = 'dismissed' AND (COALESCE(p_remove_listing, false) OR COALESCE(p_ban, false)) THEN
        RAISE EXCEPTION 'Confirm the report to remove the item or ban the person.';
    END IF;

    SELECT * INTO r FROM reports WHERE id = p_report FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Report not found.';
    END IF;
    IF r.status <> 'pending' THEN
        RAISE EXCEPTION 'Someone has already decided this report. Refresh to see the decision.';
    END IF;
    IF r.reported_user_id = admin AND EXISTS (SELECT 1 FROM profiles WHERE is_admin AND id <> admin) THEN
        RAISE EXCEPTION 'This report is about you, so another admin has to decide it.';
    END IF;
    IF COALESCE(p_ban, false) AND r.reported_user_id = admin THEN
        RAISE EXCEPTION 'You can''t ban or unban yourself.';
    END IF;

    SELECT banned INTO was_banned FROM profiles WHERE id = r.reported_user_id;

    PERFORM set_config('goodsmandi.report_note', COALESCE(note, ''), true);
    UPDATE reports SET status = p_decision::report_status WHERE id = p_report;
    PERFORM set_config('goodsmandi.report_note', '', true);

    PERFORM public.enter_trusted_mode();

    -- Before the ban: a ban takes every item down, and this one should stay down after it is lifted
    IF COALESCE(p_remove_listing, false) AND r.reported_listing_id IS NOT NULL THEN
        UPDATE listings SET status = 'removed', removed_reason = 'admin'
        WHERE id = r.reported_listing_id AND seller_id = r.reported_user_id
          AND (status = 'active' OR (status = 'removed' AND removed_reason = 'banned'));
        IF FOUND THEN
            removed := true;
            INSERT INTO admin_actions (admin_id, action, target_user_id, target_listing_id, target_report_id, reason)
            VALUES (admin, 'remove_listing', r.reported_user_id, r.reported_listing_id, p_report, COALESCE(note, 'Confirmed report: ' || r.category));
            PERFORM notify(r.reported_user_id, 'listing_removed', r.reported_listing_id, NULL);
        END IF;
    END IF;

    IF COALESCE(p_ban, false) THEN
        UPDATE profiles SET banned = true WHERE id = r.reported_user_id AND NOT COALESCE(banned, false);
    END IF;

    SELECT banned, warning_count INTO now_banned, warnings FROM profiles WHERE id = r.reported_user_id;
    IF COALESCE(now_banned, false) AND NOT COALESCE(was_banned, false) THEN
        INSERT INTO admin_actions (admin_id, action, target_user_id, target_report_id, reason)
        VALUES (admin, 'ban', r.reported_user_id, p_report,
                CASE WHEN COALESCE(p_ban, false) THEN COALESCE(note, 'Confirmed report: ' || r.category) ELSE 'Automatic: reached 3 warnings' END);
    END IF;

    RETURN jsonb_build_object('warning_count', COALESCE(warnings, 0), 'banned', COALESCE(now_banned, false), 'listing_removed', removed);
END;
$$;

-- Puts a decided report back in the queue. A confirmed one takes its warning back too. A ban or
-- a removed item stays, because each has its own undo.
CREATE OR REPLACE FUNCTION public.admin_reopen_report(p_report uuid, p_reason text DEFAULT NULL)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    r reports;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Only admins can do this.';
    END IF;
    SELECT * INTO r FROM reports WHERE id = p_report FOR UPDATE;
    IF NOT FOUND THEN
        RAISE EXCEPTION 'Report not found.';
    END IF;
    IF r.status = 'pending' THEN
        RAISE EXCEPTION 'This report is already waiting for a decision.';
    END IF;

    PERFORM set_config('goodsmandi.report_note', COALESCE(left(btrim(p_reason), 500), ''), true);
    UPDATE reports SET status = 'pending' WHERE id = p_report;
    PERFORM set_config('goodsmandi.report_note', '', true);

    IF r.status = 'confirmed' THEN
        PERFORM public.enter_trusted_mode();
        UPDATE profiles SET warning_count = GREATEST(COALESCE(warning_count, 0) - 1, 0) WHERE id = r.reported_user_id;
    END IF;
END;
$$;

-- p_status: pending | confirmed | dismissed | all. Waiting reports come soonest deadline first,
-- decided ones latest decision first. p_id fetches a single report, whatever its status.
CREATE OR REPLACE FUNCTION public.admin_list_reports(
    p_status text DEFAULT 'pending',
    p_search text DEFAULT '',
    p_category text DEFAULT NULL,
    p_limit integer DEFAULT 25,
    p_offset integer DEFAULT 0,
    p_id uuid DEFAULT NULL
)
RETURNS TABLE (
    id uuid,
    category text,
    description text,
    status text,
    created_at timestamptz,
    due_at timestamptz,
    from_chat boolean,
    about_message boolean,
    evidence_paths text[],
    chat_context jsonb,
    reported_user_id uuid,
    reported_name text,
    reported_warnings integer,
    reported_banned boolean,
    reported_confirmed bigint,
    reported_waiting bigint,
    reporter_id uuid,
    reporter_name text,
    reporter_total bigint,
    reporter_dismissed bigint,
    listing_id uuid,
    listing_title text,
    listing_status text,
    listing_photo text,
    listing_is_theirs boolean,
    decided_at timestamptz,
    decided_by text,
    decision_note text,
    total_count bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
    term text := btrim(COALESCE(p_search, ''));
    pattern text := '%' || replace(replace(replace(term, '\', '\\'), '%', '\%'), '_', '\_') || '%';
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Only admins can do this.';
    END IF;

    RETURN QUERY
    SELECT r.id, r.category::text, COALESCE(r.description, ''), r.status::text, r.created_at,
           public.report_due_at(r.category::text, r.created_at),
           r.from_chat, r.reported_message_id IS NOT NULL, r.evidence_paths, r.chat_context,
           r.reported_user_id, p.name, COALESCE(p.warning_count, 0), COALESCE(p.banned, false),
           (SELECT count(*) FROM reports x WHERE x.reported_user_id = r.reported_user_id AND x.status = 'confirmed' AND x.id <> r.id),
           (SELECT count(*) FROM reports x WHERE x.reported_user_id = r.reported_user_id AND x.status = 'pending' AND x.id <> r.id),
           r.reporter_id, rp.name,
           (SELECT count(*) FROM reports x WHERE x.reporter_id = r.reporter_id),
           (SELECT count(*) FROM reports x WHERE x.reporter_id = r.reporter_id AND x.status = 'dismissed'),
           l.id, l.title, l.status::text, l.photos[1], COALESCE(l.seller_id = r.reported_user_id, false),
           d.created_at, d.name, d.reason,
           count(*) OVER ()
    FROM reports r
    JOIN profiles p ON p.id = r.reported_user_id
    LEFT JOIN profiles rp ON rp.id = r.reporter_id
    LEFT JOIN listings l ON l.id = r.reported_listing_id
    LEFT JOIN LATERAL (
        SELECT a.created_at, ap.name, a.reason
        FROM admin_actions a LEFT JOIN profiles ap ON ap.id = a.admin_id
        WHERE a.target_report_id = r.id AND a.action IN ('report_confirmed', 'report_dismissed') AND r.status <> 'pending'
        ORDER BY a.created_at DESC LIMIT 1
    ) d ON true
    WHERE CASE WHEN p_id IS NOT NULL THEN r.id = p_id ELSE
          (COALESCE(p_status, 'all') = 'all' OR r.status::text = p_status)
          AND (COALESCE(p_category, '') = '' OR r.category::text = p_category)
          AND (term = '' OR p.name ILIKE pattern OR rp.name ILIKE pattern OR l.title ILIKE pattern OR r.description ILIKE pattern)
          END
    ORDER BY CASE WHEN r.status = 'pending' THEN 0 ELSE 1 END,
             CASE WHEN r.status = 'pending' THEN public.report_due_at(r.category::text, r.created_at) END,
             COALESCE(d.created_at, r.created_at) DESC, r.id
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100)
    OFFSET GREATEST(COALESCE(p_offset, 0), 0);
END;
$$;

------------------------------------------------------------------------------
-- 3. Everything that is waiting, in one list
------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_work_queue(p_limit integer DEFAULT 12)
RETURNS TABLE (
    kind text,
    id uuid,
    title text,
    detail text,
    created_at timestamptz,
    due_at timestamptz,
    total_count bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Only admins can do this.';
    END IF;

    RETURN QUERY
    SELECT q.kind, q.id, q.title, q.detail, q.created_at, q.due_at, count(*) OVER ()
    FROM (
        SELECT 'report'::text AS kind, r.id, r.category::text || ': ' || p.name AS title,
               left(COALESCE(r.description, ''), 140) AS detail, r.created_at,
               public.report_due_at(r.category::text, r.created_at) AS due_at, 1 AS rank
        FROM reports r JOIN profiles p ON p.id = r.reported_user_id
        WHERE r.status = 'pending'
        UNION ALL
        SELECT 'privacy', q.id, COALESCE(p.name, 'Deleted account'), left(q.message, 140), q.created_at, q.due_at, 1
        FROM privacy_requests q LEFT JOIN profiles p ON p.id = q.user_id
        WHERE q.status IN ('open', 'in_progress')
        UNION ALL
        SELECT 'incident', b.id, 'Data incident', left(b.summary, 140), b.discovered_at, NULL, 0
        FROM breach_incidents b WHERE b.status <> 'closed'
        UNION ALL
        SELECT 'flagged', l.id, l.title,
               'Mentions: ' || array_to_string(public.prohibited_words_in(l.title || ' ' || COALESCE(l.description, '')), ', '),
               l.created_at, NULL, 2
        FROM listings l WHERE l.status = 'active' AND l.flagged
    ) q
    ORDER BY q.rank, q.due_at NULLS LAST, q.created_at
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 12), 1), 50);
END;
$$;

------------------------------------------------------------------------------
-- 4. The numbers on the filter buttons
------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_counts()
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Only admins can do this.';
    END IF;
    RETURN jsonb_build_object(
        'users', (
            SELECT jsonb_build_object(
                'all', count(*),
                'new', count(*) FILTER (WHERE p.created_at > now() - interval '7 days'),
                'reported', count(*) FILTER (WHERE EXISTS (SELECT 1 FROM reports r WHERE r.reported_user_id = p.id AND r.status = 'pending')),
                'warned', count(*) FILTER (WHERE p.warning_count > 0),
                'banned', count(*) FILTER (WHERE p.banned),
                'inactive', count(*) FILTER (WHERE COALESCE(u.last_sign_in_at, p.created_at) < now() - interval '30 days'),
                'admins', count(*) FILTER (WHERE p.is_admin))
            FROM profiles p LEFT JOIN auth.users u ON u.id = p.id
        ),
        'listings', (
            SELECT jsonb_build_object(
                'all', count(*),
                'active', count(*) FILTER (WHERE l.status = 'active'),
                'flagged', count(*) FILTER (WHERE l.status = 'active' AND l.flagged),
                'reported', count(*) FILTER (WHERE EXISTS (SELECT 1 FROM reports r WHERE r.reported_listing_id = l.id AND r.status = 'pending')),
                'quiet', count(*) FILTER (WHERE l.status = 'active' AND l.active_since < now() - interval '14 days'
                                          AND NOT EXISTS (SELECT 1 FROM bids b WHERE b.listing_id = l.id)),
                'sold', count(*) FILTER (WHERE l.status = 'sold'),
                'removed', count(*) FILTER (WHERE l.status = 'removed'),
                'expired', count(*) FILTER (WHERE l.status = 'removed' AND l.removed_reason = 'expired'))
            FROM listings l
        ),
        'reports', (
            SELECT jsonb_build_object(
                'all', count(*),
                'pending', count(*) FILTER (WHERE r.status = 'pending'),
                'overdue', count(*) FILTER (WHERE r.status = 'pending' AND public.report_due_at(r.category::text, r.created_at) < now()),
                'confirmed', count(*) FILTER (WHERE r.status = 'confirmed'),
                'dismissed', count(*) FILTER (WHERE r.status = 'dismissed'))
            FROM reports r
        ),
        'admins', COALESCE((SELECT jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name) ORDER BY p.name)
                            FROM profiles p WHERE p.is_admin), '[]'::jsonb)
    );
END;
$$;

------------------------------------------------------------------------------
-- 5. Trends
------------------------------------------------------------------------------
-- p_days: 7 or 30 (one bar per day) or 90 (13 weeks, one bar per week). Days start at midnight
-- in India. Each total comes with the same length of time before it, to compare.
CREATE OR REPLACE FUNCTION public.admin_insights(p_days integer DEFAULT 30)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    span integer := CASE WHEN p_days <= 7 THEN 7 WHEN p_days <= 30 THEN 30 ELSE 91 END;
    step integer := CASE WHEN p_days <= 30 THEN 1 ELSE 7 END;
    first_day date := (now() AT TIME ZONE 'Asia/Kolkata')::date - (span - 1);
    since timestamptz := first_day::timestamp AT TIME ZONE 'Asia/Kolkata';
    before timestamptz := (first_day - span)::timestamp AT TIME ZONE 'Asia/Kolkata';
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Only admins can do this.';
    END IF;

    RETURN (
        WITH events AS (
            SELECT 'signups' AS k, created_at FROM profiles WHERE created_at >= before
            UNION ALL SELECT 'listings', created_at FROM listings WHERE created_at >= before
            UNION ALL SELECT 'offers', created_at FROM bids WHERE created_at >= before
            UNION ALL SELECT 'messages', created_at FROM chat_messages WHERE created_at >= before
        ),
        kinds AS (SELECT unnest(ARRAY['signups', 'listings', 'offers', 'messages']) AS k),
        per_bucket AS (
            SELECT k, ((created_at AT TIME ZONE 'Asia/Kolkata')::date - first_day) / step AS i, count(*) AS n
            FROM events WHERE created_at >= since GROUP BY 1, 2
        ),
        series AS (
            SELECT kinds.k,
                   jsonb_agg(jsonb_build_object('day', first_day + b.i * step, 'n', COALESCE(pb.n, 0)) ORDER BY b.i) AS bars
            FROM kinds
            CROSS JOIN generate_series(0, span / step - 1) AS b(i)
            LEFT JOIN per_bucket pb ON pb.k = kinds.k AND pb.i = b.i
            GROUP BY kinds.k
        ),
        totals AS (
            SELECT kinds.k,
                   count(e.k) FILTER (WHERE e.created_at >= since) AS n,
                   count(e.k) FILTER (WHERE e.created_at < since) AS prev
            FROM kinds LEFT JOIN events e ON e.k = kinds.k GROUP BY kinds.k
        ),
        posted AS (
            SELECT l.id, l.status, EXISTS (SELECT 1 FROM bids b WHERE b.listing_id = l.id) AS has_offer
            FROM listings l WHERE l.created_at >= since
        )
        SELECT jsonb_build_object(
            'days', span,
            'step', step,
            'series', (SELECT jsonb_object_agg(k, bars) FROM series),
            'totals', (SELECT jsonb_object_agg(k, jsonb_build_object('now', n, 'prev', prev)) FROM totals),
            'logged_in', (SELECT count(*) FROM auth.users u JOIN profiles p ON p.id = u.id WHERE u.last_sign_in_at >= since),
            'funnel', (SELECT jsonb_build_object(
                'posted', count(*),
                'got_offer', count(*) FILTER (WHERE has_offer),
                'sold', count(*) FILTER (WHERE status = 'sold')) FROM posted),
            'quiet_listings', (SELECT count(*) FROM listings l
                WHERE l.status = 'active' AND l.active_since < now() - interval '14 days'
                  AND NOT EXISTS (SELECT 1 FROM bids b WHERE b.listing_id = l.id)),
            'unanswered_offers', (SELECT count(*) FROM bids b JOIN listings l ON l.id = b.listing_id
                WHERE b.status = 'pending' AND l.status = 'active' AND b.created_at < now() - interval '3 days'),
            'categories', COALESCE((
                SELECT jsonb_agg(to_jsonb(c) ORDER BY c.active DESC, c.sold DESC, c.category)
                FROM (
                    SELECT CASE WHEN public.is_standard_category(category) THEN category ELSE 'Others' END AS category,
                           count(*) FILTER (WHERE status = 'active') AS active,
                           count(*) FILTER (WHERE status = 'sold') AS sold,
                           round(avg(asking_price) FILTER (WHERE status <> 'removed')) AS avg_price
                    FROM listings GROUP BY 1
                ) c WHERE c.active + c.sold > 0
            ), '[]'::jsonb)
        )
    );
END;
$$;

------------------------------------------------------------------------------
-- 6. Find anything
------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_search(p_query text)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    term text := btrim(left(COALESCE(p_query, ''), 100));
    pattern text := '%' || replace(replace(replace(term, '\', '\\'), '%', '\%'), '_', '\_') || '%';
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Only admins can do this.';
    END IF;
    IF char_length(term) < 2 THEN
        RETURN jsonb_build_object('users', '[]'::jsonb, 'listings', '[]'::jsonb);
    END IF;
    RETURN jsonb_build_object(
        'users', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM (
            SELECT p.id, p.name, p.college_email AS email, COALESCE(p.banned, false) AS banned
            FROM profiles p
            WHERE p.name ILIKE pattern OR p.college_email ILIKE pattern OR p.id::text = lower(term)
            ORDER BY (p.name ILIKE substr(pattern, 2)) DESC, p.name LIMIT 6) x), '[]'::jsonb),
        'listings', COALESCE((SELECT jsonb_agg(to_jsonb(x)) FROM (
            SELECT l.id, l.title, l.status::text AS status, p.name AS seller
            FROM listings l JOIN profiles p ON p.id = l.seller_id
            WHERE l.title ILIKE pattern OR l.id::text = lower(term)
            ORDER BY (l.status = 'active') DESC, l.created_at DESC LIMIT 6) x), '[]'::jsonb)
    );
END;
$$;

------------------------------------------------------------------------------
-- 7. Users and listings: sorting, more filters
------------------------------------------------------------------------------
-- p_filter: all | new | reported (a report is waiting) | warned | banned | inactive (no login for
-- 30 days) | admins.  p_sort: newest | oldest | last_seen | reports | listings | name
DROP FUNCTION IF EXISTS public.admin_list_users(text, text, integer, integer);
CREATE OR REPLACE FUNCTION public.admin_list_users(
    p_search text DEFAULT '',
    p_filter text DEFAULT 'all',
    p_limit integer DEFAULT 25,
    p_offset integer DEFAULT 0,
    p_sort text DEFAULT 'newest'
)
RETURNS TABLE (
    id uuid,
    name text,
    email text,
    year_of_study integer,
    branch_course text,
    created_at timestamptz,
    last_sign_in_at timestamptz,
    banned boolean,
    warning_count integer,
    is_admin boolean,
    rating_avg numeric,
    active_listings bigint,
    items_sold bigint,
    offers_made bigint,
    reports_against bigint,
    reports_waiting bigint,
    total_count bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
    term text := btrim(COALESCE(p_search, ''));
    pattern text := '%' || replace(replace(replace(term, '\', '\\'), '%', '\%'), '_', '\_') || '%';
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Only admins can do this.';
    END IF;

    RETURN QUERY
    SELECT p.id, p.name, p.college_email, p.year_of_study, p.branch_course, p.created_at,
           u.last_sign_in_at, p.banned, p.warning_count, p.is_admin, p.rating_avg,
           ls.active, ls.sold,
           (SELECT count(*) FROM bids b WHERE b.bidder_id = p.id),
           rs.total, rs.waiting,
           count(*) OVER ()
    FROM profiles p
    LEFT JOIN auth.users u ON u.id = p.id
    CROSS JOIN LATERAL (
        SELECT count(*) FILTER (WHERE l.status = 'active') AS active, count(*) FILTER (WHERE l.status = 'sold') AS sold
        FROM listings l WHERE l.seller_id = p.id
    ) ls
    CROSS JOIN LATERAL (
        SELECT count(*) AS total, count(*) FILTER (WHERE r.status = 'pending') AS waiting
        FROM reports r WHERE r.reported_user_id = p.id
    ) rs
    WHERE (term = '' OR p.name ILIKE pattern OR p.college_email ILIKE pattern)
      AND CASE p_filter
              WHEN 'banned' THEN p.banned
              WHEN 'admins' THEN p.is_admin
              WHEN 'warned' THEN p.warning_count > 0
              WHEN 'new' THEN p.created_at > now() - interval '7 days'
              WHEN 'reported' THEN rs.waiting > 0
              WHEN 'inactive' THEN COALESCE(u.last_sign_in_at, p.created_at) < now() - interval '30 days'
              ELSE true
          END
    ORDER BY CASE WHEN p_sort = 'oldest' THEN p.created_at END ASC,
             CASE WHEN p_sort = 'last_seen' THEN u.last_sign_in_at END DESC NULLS LAST,
             CASE WHEN p_sort = 'reports' THEN rs.total END DESC,
             CASE WHEN p_sort = 'listings' THEN ls.active + ls.sold END DESC,
             CASE WHEN p_sort = 'name' THEN lower(p.name) END ASC,
             p.created_at DESC, p.id
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100)
    OFFSET GREATEST(COALESCE(p_offset, 0), 0);
END;
$$;

-- p_filter: all | active | flagged | reported (a report is waiting) | quiet (up for 14 days with no
-- offer) | sold | removed | expired.  p_sort: newest | oldest | price_high | price_low | offers
DROP FUNCTION IF EXISTS public.admin_list_listings(text, text, integer, integer);
CREATE OR REPLACE FUNCTION public.admin_list_listings(
    p_search text DEFAULT '',
    p_filter text DEFAULT 'all',
    p_limit integer DEFAULT 25,
    p_offset integer DEFAULT 0,
    p_sort text DEFAULT 'newest',
    p_category text DEFAULT NULL
)
RETURNS TABLE (
    id uuid,
    title text,
    seller_id uuid,
    seller_name text,
    asking_price numeric,
    category text,
    status text,
    removed_reason text,
    flagged boolean,
    created_at timestamptz,
    offers bigint,
    photo text,
    flagged_words text[],
    reports_waiting bigint,
    total_count bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
    term text := btrim(COALESCE(p_search, ''));
    pattern text := '%' || replace(replace(replace(term, '\', '\\'), '%', '\%'), '_', '\_') || '%';
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Only admins can do this.';
    END IF;

    RETURN QUERY
    SELECT l.id, l.title, l.seller_id, p.name, l.asking_price, l.category, l.status::text,
           l.removed_reason, l.flagged, l.created_at, o.n, l.photos[1],
           CASE WHEN l.flagged THEN public.prohibited_words_in(l.title || ' ' || COALESCE(l.description, '')) ELSE '{}'::text[] END,
           rs.waiting,
           count(*) OVER ()
    FROM listings l
    LEFT JOIN profiles p ON p.id = l.seller_id
    CROSS JOIN LATERAL (SELECT count(*) AS n FROM bids b WHERE b.listing_id = l.id) o
    CROSS JOIN LATERAL (SELECT count(*) AS waiting FROM reports r WHERE r.reported_listing_id = l.id AND r.status = 'pending') rs
    WHERE (term = '' OR l.title ILIKE pattern OR p.name ILIKE pattern)
      AND (COALESCE(p_category, '') = ''
           OR (p_category = 'Others' AND NOT public.is_standard_category(l.category))
           OR l.category = p_category)
      AND CASE p_filter
              WHEN 'active' THEN l.status = 'active'
              WHEN 'sold' THEN l.status = 'sold'
              WHEN 'removed' THEN l.status = 'removed'
              WHEN 'flagged' THEN l.status = 'active' AND l.flagged
              WHEN 'expired' THEN l.status = 'removed' AND l.removed_reason = 'expired'
              WHEN 'reported' THEN rs.waiting > 0
              WHEN 'quiet' THEN l.status = 'active' AND l.active_since < now() - interval '14 days' AND o.n = 0
              ELSE true
          END
    ORDER BY CASE WHEN p_sort = 'oldest' THEN l.created_at END ASC,
             CASE WHEN p_sort = 'price_high' THEN l.asking_price END DESC,
             CASE WHEN p_sort = 'price_low' THEN l.asking_price END ASC,
             CASE WHEN p_sort = 'offers' THEN o.n END DESC,
             l.created_at DESC, l.id
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 25), 1), 100)
    OFFSET GREATEST(COALESCE(p_offset, 0), 0);
END;
$$;

------------------------------------------------------------------------------
-- 8. One item, one student
------------------------------------------------------------------------------
-- Chats stay private: only how many people wrote is shown, never what they wrote
CREATE OR REPLACE FUNCTION public.admin_get_listing(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    result jsonb;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Only admins can do this.';
    END IF;
    SELECT jsonb_build_object(
        'id', l.id, 'title', l.title, 'description', l.description, 'category', l.category,
        'asking_price', l.asking_price, 'product_age', l.product_age, 'photos', COALESCE(l.photos, '{}'),
        'availability_window', l.availability_window, 'status', l.status, 'removed_reason', l.removed_reason,
        'flagged', l.flagged, 'created_at', l.created_at, 'active_since', l.active_since,
        'flagged_words', CASE WHEN l.flagged THEN to_jsonb(public.prohibited_words_in(l.title || ' ' || COALESCE(l.description, ''))) ELSE '[]'::jsonb END,
        'seller', jsonb_build_object(
            'id', p.id, 'name', p.name, 'banned', COALESCE(p.banned, false), 'warning_count', COALESCE(p.warning_count, 0),
            'items_sold', (SELECT count(*) FROM listings x WHERE x.seller_id = p.id AND x.status = 'sold')),
        'people_chatting', (SELECT count(DISTINCT CASE WHEN m.sender_id = l.seller_id THEN m.recipient_id ELSE m.sender_id END)
                            FROM chat_messages m WHERE m.listing_id = l.id),
        'offers', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('id', b.id, 'amount', b.bid_amount, 'status', b.status, 'created_at', b.created_at,
                                                'bidder_id', b.bidder_id, 'bidder_name', bp.name) ORDER BY b.bid_amount DESC, b.created_at)
            FROM (SELECT * FROM bids WHERE listing_id = l.id ORDER BY bid_amount DESC LIMIT 20) b
            LEFT JOIN profiles bp ON bp.id = b.bidder_id), '[]'::jsonb),
        'reports', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('id', r.id, 'category', r.category, 'status', r.status, 'created_at', r.created_at) ORDER BY r.created_at DESC)
            FROM reports r WHERE r.reported_listing_id = l.id), '[]'::jsonb),
        'history', COALESCE((
            SELECT jsonb_agg(jsonb_build_object('id', a.id, 'action', a.action, 'reason', a.reason, 'created_at', a.created_at, 'admin_name', ap.name) ORDER BY a.created_at DESC)
            FROM admin_actions a LEFT JOIN profiles ap ON ap.id = a.admin_id
            WHERE a.target_listing_id = l.id), '[]'::jsonb)
    )
    INTO result
    FROM listings l JOIN profiles p ON p.id = l.seller_id
    WHERE l.id = p_id;

    IF result IS NULL THEN
        RAISE EXCEPTION 'Listing not found.';
    END IF;
    RETURN result;
END;
$$;
-- "History" above looks up actions by listing, and a student's page by person
CREATE INDEX IF NOT EXISTS idx_admin_actions_target_user_created ON public.admin_actions (target_user_id, created_at DESC);

-- As before, plus their offers, the reports they made and their ratings
CREATE OR REPLACE FUNCTION public.admin_get_user(p_id uuid)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
    result jsonb;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Only admins can do this.';
    END IF;

    SELECT jsonb_build_object(
        'profile', jsonb_build_object(
            'id', p.id, 'name', p.name, 'email', p.college_email,
            'year_of_study', p.year_of_study, 'branch_course', p.branch_course,
            'profile_photo_url', p.profile_photo_url, 'created_at', p.created_at,
            'last_sign_in_at', u.last_sign_in_at, 'email_confirmed_at', u.email_confirmed_at, 'banned', p.banned,
            'warning_count', p.warning_count, 'is_admin', p.is_admin,
            'rating_avg', p.rating_avg, 'total_items_sold', p.total_items_sold
        ),
        'counts', jsonb_build_object(
            'active_listings', (SELECT count(*) FROM listings WHERE seller_id = p.id AND status = 'active'),
            'sold_listings', (SELECT count(*) FROM listings WHERE seller_id = p.id AND status = 'sold'),
            'removed_listings', (SELECT count(*) FROM listings WHERE seller_id = p.id AND status = 'removed'),
            'offers_made', (SELECT count(*) FROM bids WHERE bidder_id = p.id),
            'messages_sent', (SELECT count(*) FROM chat_messages WHERE sender_id = p.id),
            'reports_against', (SELECT count(*) FROM reports WHERE reported_user_id = p.id),
            'reports_waiting', (SELECT count(*) FROM reports WHERE reported_user_id = p.id AND status = 'pending'),
            'reports_made', (SELECT count(*) FROM reports WHERE reporter_id = p.id),
            'reports_made_dismissed', (SELECT count(*) FROM reports WHERE reporter_id = p.id AND status = 'dismissed'),
            'ratings', (SELECT count(*) FROM ratings WHERE rated_user_id = p.id)
        ),
        'consent', (SELECT jsonb_build_object('notice_version', c.notice_version, 'accepted_at', c.accepted_at)
                    FROM consent_records c WHERE c.user_id = p.id ORDER BY c.accepted_at DESC LIMIT 1),
        'listings', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', l.id, 'title', l.title, 'status', l.status, 'removed_reason', l.removed_reason,
                'flagged', l.flagged, 'asking_price', l.asking_price, 'created_at', l.created_at
            ) ORDER BY l.created_at DESC)
            FROM (SELECT * FROM listings WHERE seller_id = p.id ORDER BY created_at DESC LIMIT 20) l
        ), '[]'::jsonb),
        'offers', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', b.id, 'amount', b.bid_amount, 'status', b.status, 'created_at', b.created_at,
                'listing_id', b.listing_id, 'listing_title', l.title, 'asking_price', l.asking_price
            ) ORDER BY b.created_at DESC)
            FROM (SELECT * FROM bids WHERE bidder_id = p.id ORDER BY created_at DESC LIMIT 20) b
            JOIN listings l ON l.id = b.listing_id
        ), '[]'::jsonb),
        'reports_against', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', r.id, 'category', r.category, 'status', r.status,
                'description', left(COALESCE(r.description, ''), 300), 'created_at', r.created_at,
                'reporter_name', rp.name
            ) ORDER BY r.created_at DESC)
            FROM (SELECT * FROM reports WHERE reported_user_id = p.id ORDER BY created_at DESC LIMIT 20) r
            LEFT JOIN profiles rp ON rp.id = r.reporter_id
        ), '[]'::jsonb),
        'reports_made', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', r.id, 'category', r.category, 'status', r.status, 'created_at', r.created_at,
                'reported_id', r.reported_user_id, 'reported_name', rp.name
            ) ORDER BY r.created_at DESC)
            FROM (SELECT * FROM reports WHERE reporter_id = p.id ORDER BY created_at DESC LIMIT 20) r
            LEFT JOIN profiles rp ON rp.id = r.reported_user_id
        ), '[]'::jsonb),
        'admin_history', COALESCE((
            SELECT jsonb_agg(jsonb_build_object(
                'id', a.id, 'action', a.action, 'reason', a.reason, 'created_at', a.created_at,
                'admin_name', ap.name
            ) ORDER BY a.created_at DESC)
            FROM (SELECT * FROM admin_actions WHERE target_user_id = p.id ORDER BY created_at DESC LIMIT 50) a
            LEFT JOIN profiles ap ON ap.id = a.admin_id
        ), '[]'::jsonb)
    )
    INTO result
    FROM profiles p
    LEFT JOIN auth.users u ON u.id = p.id
    WHERE p.id = p_id;

    IF result IS NULL THEN
        RAISE EXCEPTION 'User not found.';
    END IF;
    RETURN result;
END;
$$;

------------------------------------------------------------------------------
-- 9. Several at once
------------------------------------------------------------------------------
-- p_action: remove (active items; needs a reason) | clear_flag (flagged items). Items that
-- changed in the meantime are skipped. Returns how many were done.
CREATE OR REPLACE FUNCTION public.admin_bulk_listings(p_ids uuid[], p_action text, p_reason text DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    admin uuid := auth.uid();
    why text := NULLIF(left(btrim(COALESCE(p_reason, '')), 500), '');
    l RECORD;
    done integer := 0;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Only admins can do this.';
    END IF;
    IF p_action IS NULL OR p_action NOT IN ('remove', 'clear_flag') THEN
        RAISE EXCEPTION 'Unknown action.';
    END IF;
    IF COALESCE(cardinality(p_ids), 0) NOT BETWEEN 1 AND 50 THEN
        RAISE EXCEPTION 'Choose between 1 and 50 items.';
    END IF;
    IF p_action = 'remove' AND why IS NULL THEN
        RAISE EXCEPTION 'A reason is needed to remove items.';
    END IF;
    PERFORM public.enter_trusted_mode();

    FOR l IN
        SELECT id, seller_id FROM listings
        WHERE id = ANY (p_ids) AND status = 'active' AND (p_action = 'remove' OR flagged)
        ORDER BY id FOR UPDATE
    LOOP
        IF p_action = 'remove' THEN
            UPDATE listings SET status = 'removed', removed_reason = 'admin' WHERE id = l.id;
            PERFORM notify(l.seller_id, 'listing_removed', l.id, NULL);
        ELSE
            UPDATE listings SET flagged = false WHERE id = l.id;
        END IF;
        INSERT INTO admin_actions (admin_id, action, target_user_id, target_listing_id, reason)
        VALUES (admin, CASE WHEN p_action = 'remove' THEN 'remove_listing' ELSE 'clear_flag' END, l.seller_id, l.id, why);
        done := done + 1;
    END LOOP;
    RETURN done;
END;
$$;

-- The same message to up to 50 students, each as their own notification. Returns how many.
CREATE OR REPLACE FUNCTION public.admin_message_users(p_users uuid[], p_message text)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    target uuid;
    done integer := 0;
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Only admins can do this.';
    END IF;
    IF COALESCE(cardinality(p_users), 0) NOT BETWEEN 1 AND 50 THEN
        RAISE EXCEPTION 'Choose between 1 and 50 students.';
    END IF;
    FOR target IN SELECT p.id FROM profiles p WHERE p.id = ANY (p_users) ORDER BY p.id LOOP
        PERFORM public.admin_send_message(target, p_message, NULL);
        done := done + 1;
    END LOOP;
    RETURN done;
END;
$$;

------------------------------------------------------------------------------
-- 10. Private notes
------------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.admin_add_note(p_user uuid, p_note text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    note text := btrim(COALESCE(p_note, ''));
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Only admins can do this.';
    END IF;
    IF note = '' THEN
        RAISE EXCEPTION 'Write a note first.';
    END IF;
    IF char_length(note) > 500 THEN
        RAISE EXCEPTION 'Keep the note under 500 characters.';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM profiles WHERE id = p_user) THEN
        RAISE EXCEPTION 'User not found.';
    END IF;
    INSERT INTO admin_actions (admin_id, action, target_user_id, reason) VALUES (auth.uid(), 'note', p_user, note);
END;
$$;

------------------------------------------------------------------------------
-- 11. The activity log
------------------------------------------------------------------------------
-- p_from and p_to are days in India, both included
CREATE OR REPLACE FUNCTION public.admin_activity(
    p_actions text[] DEFAULT NULL,
    p_search text DEFAULT '',
    p_admin uuid DEFAULT NULL,
    p_from date DEFAULT NULL,
    p_to date DEFAULT NULL,
    p_limit integer DEFAULT 50,
    p_offset integer DEFAULT 0
)
RETURNS TABLE (
    id uuid,
    action text,
    reason text,
    created_at timestamptz,
    admin_name text,
    target_user_id uuid,
    target_name text,
    target_listing_id uuid,
    listing_title text,
    target_report_id uuid,
    total_count bigint
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path = public
AS $$
#variable_conflict use_column
DECLARE
    term text := btrim(COALESCE(p_search, ''));
    pattern text := '%' || replace(replace(replace(term, '\', '\\'), '%', '\%'), '_', '\_') || '%';
BEGIN
    IF NOT public.is_admin() THEN
        RAISE EXCEPTION 'Only admins can do this.';
    END IF;
    RETURN QUERY
    SELECT a.id, a.action, a.reason, a.created_at, ad.name, a.target_user_id, t.name,
           a.target_listing_id, l.title, a.target_report_id, count(*) OVER ()
    FROM admin_actions a
    LEFT JOIN profiles ad ON ad.id = a.admin_id
    LEFT JOIN profiles t ON t.id = a.target_user_id
    LEFT JOIN listings l ON l.id = a.target_listing_id
    WHERE (p_actions IS NULL OR a.action = ANY (p_actions))
      AND (p_admin IS NULL OR a.admin_id = p_admin)
      AND (p_from IS NULL OR a.created_at >= p_from::timestamp AT TIME ZONE 'Asia/Kolkata')
      AND (p_to IS NULL OR a.created_at < (p_to + 1)::timestamp AT TIME ZONE 'Asia/Kolkata')
      AND (term = '' OR ad.name ILIKE pattern OR t.name ILIKE pattern OR l.title ILIKE pattern OR a.reason ILIKE pattern)
    ORDER BY a.created_at DESC, a.id
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 50), 1), 1000)
    OFFSET GREATEST(COALESCE(p_offset, 0), 0);
END;
$$;

------------------------------------------------------------------------------
-- Permissions
------------------------------------------------------------------------------
DO $$
DECLARE
    f text;
BEGIN
    FOREACH f IN ARRAY ARRAY[
        'admin_decide_report(uuid, text, text, boolean, boolean)',
        'admin_reopen_report(uuid, text)',
        'admin_list_reports(text, text, text, integer, integer, uuid)',
        'admin_work_queue(integer)',
        'admin_counts()',
        'admin_insights(integer)',
        'admin_search(text)',
        'admin_list_users(text, text, integer, integer, text)',
        'admin_list_listings(text, text, integer, integer, text, text)',
        'admin_get_listing(uuid)',
        'admin_get_user(uuid)',
        'admin_bulk_listings(uuid[], text, text)',
        'admin_message_users(uuid[], text)',
        'admin_add_note(uuid, text)',
        'admin_activity(text[], text, uuid, date, date, integer, integer)'
    ] LOOP
        EXECUTE format('REVOKE ALL ON FUNCTION public.%s FROM PUBLIC, anon', f);
        EXECUTE format('GRANT EXECUTE ON FUNCTION public.%s TO authenticated', f);
    END LOOP;
END $$;
