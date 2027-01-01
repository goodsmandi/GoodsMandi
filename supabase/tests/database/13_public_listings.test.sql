-- Listings for people who aren't logged in: only what public_listings() returns, and only
-- from sellers who agreed to the Privacy Notice that says items are public.
-- Run with: supabase test db
BEGIN;
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE SCHEMA IF NOT EXISTS tests;

-- Runs a query as a signed-out visitor. Returns the first column of the first row, or the error.
CREATE OR REPLACE FUNCTION tests.value_as_visitor(q text)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
    result text;
BEGIN
    PERFORM set_config('request.jwt.claims', '{"role":"anon"}', true);
    SET LOCAL ROLE anon;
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

-- Sellers: a agreed to the new notice, b only to an older one, c is banned
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-0000-0000-00000000000a', 'new@stu.upes.ac.in', '{"adult_confirmed":true,"terms_accepted":true,"privacy_notice_version":"2026-12-30-2"}'::jsonb),
    ('00000000-0000-0000-0000-00000000000b', 'old@stu.upes.ac.in', '{"adult_confirmed":true,"terms_accepted":true,"privacy_notice_version":"2026-12-30"}'::jsonb),
    ('00000000-0000-0000-0000-00000000000c', 'banned@stu.upes.ac.in', '{"adult_confirmed":true,"terms_accepted":true,"privacy_notice_version":"2026-12-30-2"}'::jsonb);

INSERT INTO public.listings (id, seller_id, title, description, category, asking_price, product_age, status) VALUES
    ('40000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 'Desk lamp', 'Secretword inside', 'Appliances', 500, '1-2 years', 'active'),
    ('40000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000a', 'Sold kettle', NULL, 'Appliances', 300, '1-2 years', 'removed'),
    ('40000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-00000000000b', 'Old cycle', NULL, 'Cycles & Transport', 2000, '2+ years', 'active'),
    ('40000000-0000-0000-0000-000000000004', '00000000-0000-0000-0000-00000000000c', 'Banned chair', NULL, 'Furniture & Room Essentials', 700, '2+ years', 'active');
UPDATE public.profiles SET banned = true WHERE id = '00000000-0000-0000-0000-00000000000c';

SELECT plan(10);

SELECT is(tests.value_as_visitor($$SELECT string_agg(title, ',') FROM public.public_listings()$$),
    'Desk lamp', 'visitors see only active items from sellers who agreed and are not banned');
SELECT is(tests.value_as_visitor($$SELECT count(*) FROM public.public_listings(p_id => '40000000-0000-0000-0000-000000000001')$$),
    '1', 'visitors can open one of those items');
SELECT is(tests.value_as_visitor($$SELECT count(*) FROM public.public_listings(p_id => '40000000-0000-0000-0000-000000000003')$$),
    '0', 'an item stays private until its seller agrees to the new notice');
SELECT is(tests.value_as_visitor($$SELECT count(*) FROM public.public_listings('LAMP desk')$$), '1', 'search finds words in the title');
SELECT is(tests.value_as_visitor($$SELECT count(*) FROM public.public_listings('secretword')$$), '0', 'search does not reveal the description');
SELECT is(tests.value_as_visitor($$SELECT count(*) FROM public.public_listings('', 'Cycles & Transport')$$), '0', 'the category filter applies');
SELECT is(tests.value_as_visitor($$SELECT string_agg(k, ',' ORDER BY k) FROM (SELECT jsonb_object_keys(to_jsonb(x)) AS k FROM public.public_listings() x) keys$$),
    'asking_price,bid_count,category,highest_bid,id,photos,title,total_count', 'nothing about the seller or the bidders is returned');
SELECT is(tests.value_as_visitor($$SELECT count(*) FROM public.listings$$), '0', 'visitors still cannot read the listings table');
SELECT ok(NOT has_function_privilege('anon', 'public.search_listings(text, text, text, integer, integer)', 'EXECUTE'),
    'visitors still cannot call search_listings');

INSERT INTO public.consent_records (user_id, notice_version, adult_confirmed, terms_accepted, accepted_at)
VALUES ('00000000-0000-0000-0000-00000000000b', '2026-12-30-2', true, true, now() + interval '1 second');
SELECT is(tests.value_as_visitor($$SELECT count(*) FROM public.public_listings(p_id => '40000000-0000-0000-0000-000000000003')$$),
    '1', 'the item becomes public once the seller agrees');

SELECT * FROM finish();
ROLLBACK;
