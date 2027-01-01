-- Follow-up to 20270103120000: condition on the Browse cards, the new fields in the admin
-- panel, and the prohibited-word check on the meet-up details.
-- The site works with or without this, so it can run before or after the site is updated.

-- As in 20261113120000, plus the meet-up details
CREATE OR REPLACE FUNCTION public.flag_listing()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
    IF auth.uid() IS NULL AND TG_OP = 'UPDATE' THEN
        RETURN NEW;   -- trusted code (e.g. an admin clearing the flag) decides
    END IF;
    IF TG_OP = 'INSERT'
        OR NEW.title IS DISTINCT FROM OLD.title
        OR NEW.description IS DISTINCT FROM OLD.description
    THEN
        NEW.flagged := cardinality(prohibited_words_in(NEW.title || ' ' || COALESCE(NEW.description, ''))) > 0;
    END IF;
    -- These two stay editable after bids and have no review queue, so they are refused, not flagged
    IF (TG_OP = 'INSERT'
            OR NEW.meetup_spot IS DISTINCT FROM OLD.meetup_spot
            OR NEW.availability_window IS DISTINCT FROM OLD.availability_window)
        AND cardinality(prohibited_words_in(COALESCE(NEW.meetup_spot, '') || ' ' || COALESCE(NEW.availability_window, ''))) > 0
    THEN
        RAISE EXCEPTION 'Use the meet-up details only for a place and a time.';
    END IF;
    RETURN NEW;
END;
$$;

-- As in 20270102150000, plus item_condition
DROP FUNCTION IF EXISTS public.search_listings(text, text, text, integer, integer);
CREATE FUNCTION public.search_listings(
    p_query text DEFAULT '',
    p_category text DEFAULT NULL,
    p_sort text DEFAULT 'newest',
    p_limit integer DEFAULT 24,
    p_offset integer DEFAULT 0
)
RETURNS TABLE (
    id uuid,
    title text,
    description text,
    asking_price numeric,
    category text,
    product_age text,
    item_condition text,
    photos text[],
    status text,
    created_at timestamptz,
    seller_id uuid,
    seller jsonb,
    bid_count integer,
    highest_bid numeric,
    total_count bigint
)
LANGUAGE sql
STABLE
SET search_path = public
AS $$
    WITH words AS (
        SELECT array_remove(regexp_split_to_array(lower(btrim(COALESCE(p_query, ''))), '\s+'), '') AS w
    ),
    matches AS (
        SELECT l.*
        FROM listings l, words
        WHERE l.status = 'active'
          AND (
              p_category IS NULL OR p_category = '' OR p_category = 'All'
              OR (p_category = 'Others' AND NOT public.is_standard_category(l.category))
              OR l.category = p_category
          )
          AND NOT EXISTS (
              SELECT 1 FROM unnest(words.w) AS word
              WHERE strpos(public.listing_search_text(l.title, l.description, l.category), word) = 0
          )
          AND (
              cardinality(words.w) = 0
              OR public.listing_search_text(l.title, l.description, l.category)
                 LIKE '%' || replace(replace(replace(words.w[1], '\', '\\'), '%', '\%'), '_', '\_') || '%'
          )
    ),
    page AS (
    SELECT m.id, m.title, m.description, m.asking_price, m.category, m.product_age, m.item_condition, m.photos,
           m.status::text AS status, m.created_at, m.seller_id,
           jsonb_build_object(
               'id', p.id, 'name', p.name,
               'profile_photo_url', p.profile_photo_url, 'rating_avg', p.rating_avg
           ) AS seller,
           count(*) OVER () AS total_count,
           row_number() OVER (ORDER BY
               CASE WHEN p_sort = 'price_low' THEN m.asking_price END ASC,
               CASE WHEN p_sort = 'price_high' THEN m.asking_price END DESC,
               m.created_at DESC,
               m.id
           ) AS place
    FROM matches m
    LEFT JOIN profiles p ON p.id = m.seller_id
    ORDER BY place
    LIMIT LEAST(GREATEST(COALESCE(p_limit, 24), 1), 100)
    OFFSET GREATEST(COALESCE(p_offset, 0), 0)
    )
    SELECT g.id, g.title, g.description, g.asking_price, g.category, g.product_age, g.item_condition, g.photos,
           g.status, g.created_at, g.seller_id, g.seller, b.bid_count, b.highest_bid, g.total_count
    FROM page g, LATERAL public.bid_summary(g.id) b
    ORDER BY g.place;
$$;
REVOKE ALL ON FUNCTION public.search_listings(text, text, text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.search_listings(text, text, text, integer, integer) TO authenticated;

-- As in 20270101160000, plus item_condition and meetup_spot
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
        'item_condition', l.item_condition, 'meetup_spot', l.meetup_spot,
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

-- The API reads the new function shape straight away
NOTIFY pgrst, 'reload schema';
