-- Sell page upgrade: condition and meet-up details on listings.
-- Sellers could already edit an active listing with no bids (protect_listing). This adds
-- the two new fields, keeps condition locked once there are bids like the other details,
-- and leaves the meet-up spot and times (availability_window) editable at any time.

ALTER TABLE public.listings
    ADD COLUMN IF NOT EXISTS item_condition text,
    ADD COLUMN IF NOT EXISTS meetup_spot text;

ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS listings_item_condition_check;
ALTER TABLE public.listings
    ADD CONSTRAINT listings_item_condition_check
    CHECK (item_condition IS NULL OR item_condition IN ('Like new', 'Good', 'Fair', 'Needs repair'));

ALTER TABLE public.listings DROP CONSTRAINT IF EXISTS listings_meetup_spot_length;
ALTER TABLE public.listings
    ADD CONSTRAINT listings_meetup_spot_length
    CHECK (meetup_spot IS NULL OR char_length(btrim(meetup_spot)) BETWEEN 1 AND 60);

COMMENT ON COLUMN public.listings.item_condition IS 'Like new, Good, Fair or Needs repair. NULL on listings made before Jan 2027.';
COMMENT ON COLUMN public.listings.meetup_spot IS 'Where the seller hands the item over, e.g. Library. Editable even after bids.';
COMMENT ON COLUMN public.listings.availability_window IS 'When the seller can meet, e.g. Weekdays after 4 pm. Editable even after bids.';

-- As in 20261113120000, plus item_condition among the details locked once there are bids
CREATE OR REPLACE FUNCTION public.protect_listing()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
DECLARE
    uid uuid := auth.uid();
    has_offers boolean;
    p text;
BEGIN
    IF uid IS NULL THEN
        RETURN NEW;
    END IF;

    -- Photos must be the seller's own uploads
    IF TG_OP = 'INSERT' OR NEW.photos IS DISTINCT FROM OLD.photos THEN
        IF COALESCE(array_length(NEW.photos, 1), 0) > 5 THEN
            RAISE EXCEPTION 'A listing can have at most 5 photos.';
        END IF;
        FOREACH p IN ARRAY COALESCE(NEW.photos, '{}'::text[]) LOOP
            IF NOT public.is_own_storage_url(p, 'listing-photos', NEW.seller_id) THEN
                RAISE EXCEPTION 'Listing photos must be uploaded through GoodsMandi.';
            END IF;
        END LOOP;
    END IF;

    IF TG_OP = 'INSERT' THEN
        IF NEW.status IS DISTINCT FROM 'active'
            OR NEW.selected_bidder_id IS NOT NULL
            OR NEW.backup_bidder_id IS NOT NULL
        THEN
            RAISE EXCEPTION 'New listings must start active, with no buyer chosen.';
        END IF;
        NEW.removed_reason := NULL;
        NEW.active_since := now();
        RETURN NEW;
    END IF;

    -- UPDATE
    IF NEW.id IS DISTINCT FROM OLD.id
        OR NEW.seller_id IS DISTINCT FROM OLD.seller_id
        OR NEW.created_at IS DISTINCT FROM OLD.created_at
    THEN
        RAISE EXCEPTION 'Listing ownership cannot be changed.';
    END IF;

    IF NEW.removed_reason IS DISTINCT FROM OLD.removed_reason
        OR NEW.flagged IS DISTINCT FROM OLD.flagged
        OR NEW.active_since IS DISTINCT FROM OLD.active_since
    THEN
        RAISE EXCEPTION 'These listing fields are managed by GoodsMandi.';
    END IF;

    IF NEW.selected_bidder_id IS DISTINCT FROM OLD.selected_bidder_id
        OR NEW.backup_bidder_id IS DISTINCT FROM OLD.backup_bidder_id
    THEN
        RAISE EXCEPTION 'Choose buyers with the Accept and Make backup buttons.';
    END IF;

    IF NEW.status IS DISTINCT FROM OLD.status THEN
        -- The only status change a seller makes directly: taking an active listing down
        IF OLD.status = 'active' AND NEW.status = 'removed' THEN
            IF public.is_banned(uid)
                AND (to_jsonb(NEW) - 'status') IS DISTINCT FROM (to_jsonb(OLD) - 'status')
            THEN
                RAISE EXCEPTION 'Your account is restricted, so you can only remove your listings.';
            END IF;
            NEW.removed_reason := 'seller';
            RETURN NEW;
        END IF;
        RAISE EXCEPTION 'Use the Accept, Relist or Renew buttons to change a listing''s status.';
    END IF;

    -- Any other edit
    IF public.is_banned(uid) THEN
        RAISE EXCEPTION 'Your account is restricted, so you can only remove your listings.';
    END IF;
    IF OLD.status <> 'active' THEN
        RAISE EXCEPTION 'This listing is closed and can''t be changed.';
    END IF;
    IF NEW.title IS DISTINCT FROM OLD.title
        OR NEW.description IS DISTINCT FROM OLD.description
        OR NEW.asking_price IS DISTINCT FROM OLD.asking_price
        OR NEW.category IS DISTINCT FROM OLD.category
        OR NEW.product_age IS DISTINCT FROM OLD.product_age
        OR NEW.item_condition IS DISTINCT FROM OLD.item_condition
        OR NEW.photos IS DISTINCT FROM OLD.photos
    THEN
        SELECT EXISTS (SELECT 1 FROM bids WHERE listing_id = NEW.id) INTO has_offers;
        IF has_offers THEN
            RAISE EXCEPTION 'This listing already has bids, so only the meet-up spot and times can be changed.';
        END IF;
    END IF;

    RETURN NEW;
END;
$$;
