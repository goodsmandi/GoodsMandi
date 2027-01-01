-- Sell page upgrade (20270103120000_sell_page.sql): condition and meet-up fields, and what a
-- seller may still change once there are bids.
-- Run with: supabase test db
BEGIN;
-- Test helpers (repeated in each file, since every file runs on its own and is rolled back)
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE SCHEMA IF NOT EXISTS tests;

CREATE OR REPLACE FUNCTION tests.run_as(uid uuid, q text)
RETURNS text
LANGUAGE plpgsql
AS $$
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    EXECUTE q;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);
    RETURN 'ok';
EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);
    RETURN SQLERRM;
END;
$$;

-- Same, but returns the first column of the first row as text
CREATE OR REPLACE FUNCTION tests.value_as(uid uuid, q text)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
    result text;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated')::text, true);
    SET LOCAL ROLE authenticated;
    EXECUTE q INTO result;
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);
    RETURN result;
EXCEPTION WHEN OTHERS THEN
    RESET ROLE;
    PERFORM set_config('request.jwt.claims', '', true);
    RETURN 'ERROR: ' || SQLERRM;
END;
$$;

-- Users: b seller, c buyer
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-0000-0000-00000000000b', 'seller@stu.upes.ac.in', '{"adult_confirmed":true,"terms_accepted":true,"privacy_notice_version":"test"}'::jsonb),
    ('00000000-0000-0000-0000-00000000000c', 'buyer@stu.upes.ac.in', '{"adult_confirmed":true,"terms_accepted":true,"privacy_notice_version":"test"}'::jsonb);

-- 1: no bids, 2: will get a bid
INSERT INTO public.listings (id, seller_id, title, category, asking_price, product_age, item_condition, status) VALUES
    ('70000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000b', 'Desk lamp', 'Appliances', 500, '1-2 years', 'Good', 'active'),
    ('70000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000b', 'Kettle', 'Appliances', 400, '1-2 years', 'Good', 'active');

SELECT plan(19);

SELECT is(
    tests.run_as('00000000-0000-0000-0000-00000000000b',
        $$INSERT INTO public.listings (seller_id, title, category, asking_price, product_age, item_condition, meetup_spot, availability_window, status)
          VALUES ('00000000-0000-0000-0000-00000000000b', 'Chair', 'Furniture & Room Essentials', 800, '2+ years', 'Fair', 'Library', 'Evenings', 'active')$$),
    'ok', 'a seller can post with a condition and meet-up details');

SELECT isnt(
    tests.run_as('00000000-0000-0000-0000-00000000000b',
        $$INSERT INTO public.listings (seller_id, title, category, asking_price, product_age, item_condition, status)
          VALUES ('00000000-0000-0000-0000-00000000000b', 'Chair', 'Appliances', 800, '2+ years', 'Broken', 'active')$$),
    'ok', 'a condition outside the list is rejected');

SELECT isnt(
    tests.run_as('00000000-0000-0000-0000-00000000000b',
        $$UPDATE public.listings SET meetup_spot = repeat('x', 61) WHERE id = '70000000-0000-0000-0000-000000000001'$$),
    'ok', 'a meet-up spot over 60 characters is rejected');

SELECT isnt(
    tests.run_as('00000000-0000-0000-0000-00000000000b',
        $$UPDATE public.listings SET meetup_spot = '   ' WHERE id = '70000000-0000-0000-0000-000000000001'$$),
    'ok', 'a blank meet-up spot is rejected (the site saves NULL instead)');

SELECT is(
    tests.run_as('00000000-0000-0000-0000-00000000000b',
        $$UPDATE public.listings SET title = 'LED desk lamp', asking_price = 450, item_condition = 'Like new',
          photos = '{}' WHERE id = '70000000-0000-0000-0000-000000000001'$$),
    'ok', 'with no bids, the seller can edit the details');

SELECT is(
    (SELECT title || '|' || asking_price::int || '|' || item_condition FROM public.listings WHERE id = '70000000-0000-0000-0000-000000000001'),
    'LED desk lamp|450|Like new', 'the edit was saved');

SELECT is(
    tests.value_as('00000000-0000-0000-0000-00000000000c',
        $$WITH u AS (UPDATE public.listings SET title = 'Mine now' WHERE id = '70000000-0000-0000-0000-000000000001' RETURNING 1)
          SELECT count(*)::text FROM u$$),
    '0', 'someone else cannot edit the listing');

-- A bid on listing 2
INSERT INTO public.bids (listing_id, bidder_id, bid_amount) VALUES
    ('70000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000c', 350);

SELECT is(
    tests.run_as('00000000-0000-0000-0000-00000000000b',
        $$UPDATE public.listings SET item_condition = 'Like new' WHERE id = '70000000-0000-0000-0000-000000000002'$$),
    'This listing already has bids, so only the meet-up spot and times can be changed.',
    'after a bid, the condition is locked');

SELECT isnt(
    tests.run_as('00000000-0000-0000-0000-00000000000b',
        $$UPDATE public.listings SET asking_price = 900 WHERE id = '70000000-0000-0000-0000-000000000002'$$),
    'ok', 'after a bid, the price is still locked');

SELECT is(
    tests.run_as('00000000-0000-0000-0000-00000000000b',
        $$UPDATE public.listings SET meetup_spot = 'Main gate', availability_window = 'Weekends' WHERE id = '70000000-0000-0000-0000-000000000002'$$),
    'ok', 'after a bid, the seller can still change the meet-up spot and times');

SELECT is(
    (SELECT meetup_spot || '|' || availability_window FROM public.listings WHERE id = '70000000-0000-0000-0000-000000000002'),
    'Main gate|Weekends', 'the meet-up change was saved');

SELECT is(
    tests.value_as('00000000-0000-0000-0000-00000000000c',
        $$SELECT meetup_spot FROM public.listings WHERE id = '70000000-0000-0000-0000-000000000002'$$),
    'Main gate', 'logged-in students can see the meet-up spot');

-- 20270103150000_listing_details.sql
SELECT is(
    tests.run_as('00000000-0000-0000-0000-00000000000b',
        $$UPDATE public.listings SET meetup_spot = 'Beer shop' WHERE id = '70000000-0000-0000-0000-000000000002'$$),
    'Use the meet-up details only for a place and a time.', 'a prohibited word in the meet-up place is refused');
SELECT is(
    tests.run_as('00000000-0000-0000-0000-00000000000b',
        $$UPDATE public.listings SET availability_window = 'After beer' WHERE id = '70000000-0000-0000-0000-000000000002'$$),
    'Use the meet-up details only for a place and a time.', 'and in the meet-up time');
SELECT is(
    tests.run_as('00000000-0000-0000-0000-00000000000b',
        $$UPDATE public.listings SET title = 'Beer mug' WHERE id = '70000000-0000-0000-0000-000000000001'$$),
    'ok', 'the title can still be edited with one');
SELECT ok((SELECT flagged FROM public.listings WHERE id = '70000000-0000-0000-0000-000000000001'), 'and is flagged for review as before');
SELECT is(
    tests.value_as('00000000-0000-0000-0000-00000000000c',
        $$SELECT item_condition FROM search_listings() WHERE id = '70000000-0000-0000-0000-000000000002'$$),
    'Good', 'Browse returns the condition');
SELECT ok(NOT has_function_privilege('anon', 'public.search_listings(text,text,text,integer,integer)', 'EXECUTE'), 'visitors still cannot call search_listings');
UPDATE public.profiles SET is_admin = true WHERE id = '00000000-0000-0000-0000-00000000000c';
SELECT is(
    tests.value_as('00000000-0000-0000-0000-00000000000c',
        $$SELECT (admin_get_listing('70000000-0000-0000-0000-000000000002') ->> 'item_condition') || '|' || (admin_get_listing('70000000-0000-0000-0000-000000000002') ->> 'meetup_spot')$$),
    'Good|Main gate', 'admins see the condition and the meet-up place');

SELECT * FROM finish();
ROLLBACK;
