-- Lets people who aren't logged in look at items for sale.
--
-- The listings table and search_listings() stay closed to them. They can only call
-- public_listings(), which returns the photos, title, price and category of active
-- listings. It never returns the seller, the description or who made offers.
--
-- Listings used to be shown only to logged-in students, so an item becomes public only
-- once its seller has agreed to the Privacy Notice that says so (version 2026-12-30-2,
-- PRIVACY_NOTICE_VERSION in src/lib/legal.ts) or a later one.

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
