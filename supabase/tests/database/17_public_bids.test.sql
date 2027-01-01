-- Public bids: who sees them, limits, outbid notifications.
-- Run with: supabase test db
BEGIN;
-- Test helpers (repeated in each file, since every file runs on its own and is rolled back)
CREATE EXTENSION IF NOT EXISTS pgtap WITH SCHEMA extensions;
CREATE SCHEMA IF NOT EXISTS tests;

-- Runs a statement as a signed-in user (role authenticated + their JWT), then
-- switches back. Returns 'ok', or the error message if it failed.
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


-- The same for someone who isn't logged in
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

-- Users: a admin, b seller, c d e buyers
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-0000-0000-00000000000a', 'admin@stu.upes.ac.in', '{"adult_confirmed":true,"terms_accepted":true,"privacy_notice_version":"2026-12-30-2"}'::jsonb),
    ('00000000-0000-0000-0000-00000000000b', 'seller@stu.upes.ac.in', '{"adult_confirmed":true,"terms_accepted":true,"privacy_notice_version":"2026-12-30-2"}'::jsonb),
    ('00000000-0000-0000-0000-00000000000c', 'buyer@stu.upes.ac.in', '{"adult_confirmed":true,"terms_accepted":true,"privacy_notice_version":"2026-12-30-2"}'::jsonb),
    ('00000000-0000-0000-0000-00000000000d', 'buyer2@stu.upes.ac.in', '{"adult_confirmed":true,"terms_accepted":true,"privacy_notice_version":"2026-12-30-2"}'::jsonb),
    ('00000000-0000-0000-0000-00000000000e', 'buyer3@stu.upes.ac.in', '{"adult_confirmed":true,"terms_accepted":true,"privacy_notice_version":"2026-12-30-2"}'::jsonb);
UPDATE public.profiles SET name = n FROM (VALUES
    ('00000000-0000-0000-0000-00000000000b'::uuid, 'Bina'), ('00000000-0000-0000-0000-00000000000c', 'Chitra'), ('00000000-0000-0000-0000-00000000000d', 'Dev'), ('00000000-0000-0000-0000-00000000000e', 'Esha')
) v(uid, n) WHERE id = uid;

SELECT plan(58);

INSERT INTO public.listings (id, seller_id, title, category, asking_price, product_age) VALUES
    ('50000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000b', 'Cycle', 'Cycles & Transport', 1000, '1-2 years'),
    ('50000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000b', 'Lamp', 'Appliances', 100, '1-2 years');

-- Everyone logged in sees every bid, with names
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000c',
    $$INSERT INTO bids (listing_id, bidder_id, bid_amount) VALUES ('50000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000c', 800)$$),
    'ok', 'a bid under the price is fine');
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000d',
    $$INSERT INTO bids (listing_id, bidder_id, bid_amount) VALUES ('50000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000d', 750)$$),
    'ok', 'a bid does not have to beat the highest one');
SELECT is((SELECT count(*)::int FROM notifications WHERE user_id = '00000000-0000-0000-0000-00000000000c' AND kind = 'outbid' AND read_at IS NULL), 0, 'a lower bid does not notify the leader');
SELECT is(tests.value_as('00000000-0000-0000-0000-00000000000e',
    $$SELECT string_agg(bidder_name || ' ' || amount::int, ', ') FROM listing_bids('50000000-0000-0000-0000-000000000001')$$),
    'Chitra 800, Dev 750', 'a student who has not bid sees all bids and names, highest first');
SELECT is(tests.value_as('00000000-0000-0000-0000-00000000000d',
    $$SELECT count(*) FROM listing_bids('50000000-0000-0000-0000-000000000001')$$),
    '2', 'a bidder sees the other bids too');
SELECT is(tests.value_as('00000000-0000-0000-0000-00000000000b',
    $$SELECT count(*) FROM listing_bids('50000000-0000-0000-0000-000000000001')$$),
    '2', 'so does the seller');
SELECT is(tests.value_as('00000000-0000-0000-0000-00000000000e',
    $$SELECT count(*) FROM bids$$),
    '0', 'the bids table itself stays closed');
SELECT is(tests.value_as('00000000-0000-0000-0000-00000000000e',
    $$SELECT bid_count || ' ' || highest_bid::int FROM search_listings() WHERE id = '50000000-0000-0000-0000-000000000001'$$),
    '2 800', 'Browse shows the number of bids and the highest');
SELECT is(tests.value_as('00000000-0000-0000-0000-00000000000e',
    $$SELECT bid_count || ' ' || COALESCE(highest_bid::text, 'none') FROM search_listings() WHERE id = '50000000-0000-0000-0000-000000000002'$$),
    '0 none', 'items without bids are still listed');
SELECT is(tests.value_as('00000000-0000-0000-0000-00000000000e',
    $$SELECT string_agg(title, ',') FROM search_listings('', NULL, 'price_low')$$),
    'Lamp,Cycle', 'sorting still works');

-- Visitors
SELECT is(tests.value_as_visitor(
    $$SELECT bid_count || ' ' || highest_bid::int FROM public_listings(p_id => '50000000-0000-0000-0000-000000000001')$$),
    '2 800', 'visitors see the number of bids and the highest');
SELECT ok(NOT has_function_privilege('anon', 'public.listing_bids(uuid)', 'EXECUTE'), 'visitors cannot list the bids');
SELECT ok(NOT has_function_privilege('anon', 'public.bid_summary(uuid)', 'EXECUTE'), 'visitors cannot call bid_summary directly');

-- Outbid notifications
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000d',
    $$UPDATE bids SET bid_amount = 850 WHERE listing_id = '50000000-0000-0000-0000-000000000001' AND bidder_id = '00000000-0000-0000-0000-00000000000d'$$),
    'ok', 'a bidder can go above the highest');
SELECT is((SELECT count(*)::int FROM notifications WHERE user_id = '00000000-0000-0000-0000-00000000000c' AND kind = 'outbid' AND read_at IS NULL), 1, 'the previous leader is told');
SELECT is((SELECT count(*)::int FROM notifications WHERE user_id = '00000000-0000-0000-0000-00000000000d' AND kind = 'outbid' AND read_at IS NULL), 0, 'the new leader is not');
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000d',
    $$UPDATE bids SET bid_amount = 900 WHERE listing_id = '50000000-0000-0000-0000-000000000001' AND bidder_id = '00000000-0000-0000-0000-00000000000d'$$),
    'ok', 'the leader can raise their own bid');
SELECT is((SELECT count(*)::int FROM notifications WHERE user_id = '00000000-0000-0000-0000-00000000000c' AND kind = 'outbid' AND read_at IS NULL), 1, 'that does not notify the others again');
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000c',
    $$UPDATE bids SET bid_amount = 950 WHERE listing_id = '50000000-0000-0000-0000-000000000001' AND bidder_id = '00000000-0000-0000-0000-00000000000c'$$),
    'ok', 'the first bidder takes the lead back');
SELECT is((SELECT count(*)::int FROM notifications WHERE user_id = '00000000-0000-0000-0000-00000000000d' AND kind = 'outbid' AND read_at IS NULL), 1, 'and now the other one is told');
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000d',
    $$UPDATE bids SET bid_amount = 1000 WHERE listing_id = '50000000-0000-0000-0000-000000000001' AND bidder_id = '00000000-0000-0000-0000-00000000000d'$$),
    'ok', 'and back again');
SELECT is((SELECT count(*)::int FROM notifications WHERE user_id = '00000000-0000-0000-0000-00000000000c' AND kind = 'outbid' AND read_at IS NULL), 1, 'still one unread notification per item');
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000c',
    $$INSERT INTO user_settings (muted_notifications) VALUES (ARRAY['outbid'])$$),
    'ok', 'outbid notifications can be turned off');
UPDATE notifications SET read_at = now() WHERE kind = 'outbid';
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000e',
    $$INSERT INTO bids (listing_id, bidder_id, bid_amount) VALUES ('50000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000e', 1100)$$),
    'ok', 'a third bidder takes the lead');
SELECT is((SELECT count(*)::int FROM notifications WHERE user_id = '00000000-0000-0000-0000-00000000000d' AND kind = 'outbid' AND read_at IS NULL), 1, 'the leader is told');
SELECT is((SELECT count(*)::int FROM notifications WHERE user_id = '00000000-0000-0000-0000-00000000000c' AND kind = 'outbid' AND read_at IS NULL), 0, 'someone who was not leading is not');

-- Limits
SELECT matches(tests.run_as('00000000-0000-0000-0000-00000000000e',
    $$UPDATE bids SET bid_amount = 600 WHERE listing_id = '50000000-0000-0000-0000-000000000001' AND bidder_id = '00000000-0000-0000-0000-00000000000e'$$),
    'at least 70%', '70% is still the lowest');
SELECT matches(tests.run_as('00000000-0000-0000-0000-00000000000e',
    $$UPDATE bids SET bid_amount = 3001 WHERE listing_id = '50000000-0000-0000-0000-000000000001' AND bidder_id = '00000000-0000-0000-0000-00000000000e'$$),
    '3 times the price', 'joke bids are refused');
SELECT matches(tests.run_as('00000000-0000-0000-0000-00000000000a',
    $$INSERT INTO bids (listing_id, bidder_id, bid_amount) VALUES ('50000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 99999)$$),
    '3 times the price', 'also for a first bid');
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000d',
    $$UPDATE bids SET bid_amount = 990 WHERE listing_id = '50000000-0000-0000-0000-000000000001' AND bidder_id = '00000000-0000-0000-0000-00000000000d'$$),
    'ok', 'a bid can go down too');
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000d',
    $$UPDATE bids SET bid_amount = 980 WHERE listing_id = '50000000-0000-0000-0000-000000000001' AND bidder_id = '00000000-0000-0000-0000-00000000000d'$$),
    'ok', 'a fifth change is allowed');
SELECT matches(tests.run_as('00000000-0000-0000-0000-00000000000d',
    $$UPDATE bids SET bid_amount = 970 WHERE listing_id = '50000000-0000-0000-0000-000000000001' AND bidder_id = '00000000-0000-0000-0000-00000000000d'$$),
    'already changed your bid 5 times', 'a sixth is not');
SELECT is(tests.value_as('00000000-0000-0000-0000-00000000000e',
    $$SELECT changes FROM listing_bids('50000000-0000-0000-0000-000000000001') WHERE bidder_id = '00000000-0000-0000-0000-00000000000d'$$),
    '5', 'the number of changes is shown');
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000c',
    $$UPDATE bids SET bid_amount = 980 WHERE listing_id = '50000000-0000-0000-0000-000000000001' AND bidder_id = '00000000-0000-0000-0000-00000000000c'$$),
    'ok', 'two bids can be equal');
UPDATE bids SET amount_set_at = now() - interval '1 hour' WHERE bidder_id = '00000000-0000-0000-0000-00000000000d';
SELECT is(tests.value_as('00000000-0000-0000-0000-00000000000a',
    $$SELECT string_agg(bidder_name, ',') FROM listing_bids('50000000-0000-0000-0000-000000000001')$$),
    'Esha,Dev,Chitra', 'of two equal bids, the earlier one comes first');

-- Live signal
SELECT ok(to_regclass('realtime.messages') IS NULL OR EXISTS (SELECT 1 FROM pg_policies WHERE schemaname = 'realtime' AND policyname = 'bids_live_receive'), 'logged-in people can listen for changes');
SELECT is((SELECT count(*)::int FROM pg_policies WHERE schemaname = 'realtime' AND cmd = 'INSERT' AND policyname LIKE 'bids%'), 0, 'nobody can send fake signals');

-- Banned bidders, withdrawals and sold items
UPDATE profiles SET banned = true WHERE id = '00000000-0000-0000-0000-00000000000e';
SELECT is(tests.value_as('00000000-0000-0000-0000-00000000000a',
    $$SELECT string_agg(bidder_name, ',') FROM listing_bids('50000000-0000-0000-0000-000000000001')$$),
    'Dev,Chitra', 'a banned bidder drops off the list');
SELECT is(tests.value_as('00000000-0000-0000-0000-00000000000a',
    $$SELECT bid_count || ' ' || highest_bid::int FROM search_listings() WHERE id = '50000000-0000-0000-0000-000000000001'$$),
    '2 980', 'and out of the highest bid');
UPDATE profiles SET banned = false WHERE id = '00000000-0000-0000-0000-00000000000e';
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000a',
    $$INSERT INTO bids (listing_id, bidder_id, bid_amount) VALUES ('50000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 700)$$),
    'ok', 'another bid comes in');
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000a',
    $$SELECT withdraw_offer('50000000-0000-0000-0000-000000000001')$$),
    'ok', 'a bid can be withdrawn');
SELECT is(tests.value_as('00000000-0000-0000-0000-00000000000a',
    $$SELECT count(*) FROM listing_bids('50000000-0000-0000-0000-000000000001')$$),
    '2', 'a withdrawn bid is gone from the list');
SELECT is(tests.value_as('00000000-0000-0000-0000-00000000000a',
    $$SELECT bid_attempts FROM bid_withdrawals WHERE listing_id = '50000000-0000-0000-0000-000000000001'$$),
    '1', 'the number of bids is remembered');
SELECT is(tests.value_as('00000000-0000-0000-0000-00000000000c',
    $$SELECT count(*) FROM bid_withdrawals$$),
    '0', 'others cannot see who withdrew');
SELECT matches(tests.run_as('00000000-0000-0000-0000-00000000000a',
    $$DELETE FROM bid_withdrawals WHERE listing_id = '50000000-0000-0000-0000-000000000001'$$),
    'permission denied', 'and the bidder cannot clear it');
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000a',
    $$INSERT INTO bids (listing_id, bidder_id, bid_amount) VALUES ('50000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 700)$$),
    'ok', 'bidding again is allowed');
SELECT is(tests.value_as('00000000-0000-0000-0000-00000000000a',
    $$SELECT changes FROM listing_bids('50000000-0000-0000-0000-000000000001') WHERE bidder_id = '00000000-0000-0000-0000-00000000000a'$$),
    '1', 'but counts as a change');
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000a',
    $$UPDATE bids SET bid_amount = 710 WHERE listing_id = '50000000-0000-0000-0000-000000000001' AND bidder_id = '00000000-0000-0000-0000-00000000000a'$$),
    'ok', 'change 2');
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000a',
    $$UPDATE bids SET bid_amount = 720 WHERE listing_id = '50000000-0000-0000-0000-000000000001' AND bidder_id = '00000000-0000-0000-0000-00000000000a'$$),
    'ok', 'change 3');
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000a',
    $$UPDATE bids SET bid_amount = 730 WHERE listing_id = '50000000-0000-0000-0000-000000000001' AND bidder_id = '00000000-0000-0000-0000-00000000000a'$$),
    'ok', 'change 4');
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000a',
    $$SELECT withdraw_offer('50000000-0000-0000-0000-000000000001')$$),
    'ok', 'withdrawn again');
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000a',
    $$INSERT INTO bids (listing_id, bidder_id, bid_amount) VALUES ('50000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 740)$$),
    'ok', 'bidding again is the fifth change');
SELECT matches(tests.run_as('00000000-0000-0000-0000-00000000000a',
    $$UPDATE bids SET bid_amount = 750 WHERE listing_id = '50000000-0000-0000-0000-000000000001' AND bidder_id = '00000000-0000-0000-0000-00000000000a'$$),
    'already changed your bid 5 times', 'no sixth change');
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000a',
    $$SELECT withdraw_offer('50000000-0000-0000-0000-000000000001')$$),
    'ok', 'the last bid can still be withdrawn');
SELECT matches(tests.run_as('00000000-0000-0000-0000-00000000000a',
    $$INSERT INTO bids (listing_id, bidder_id, bid_amount) VALUES ('50000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000a', 760)$$),
    'used all 5 changes', 'and no new bid after that');
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000b',
    $$SELECT accept_offer((SELECT id FROM bids WHERE bidder_id = '00000000-0000-0000-0000-00000000000c'))$$),
    'ok', 'the seller can accept a bid that is not first');
SELECT is(tests.value_as('00000000-0000-0000-0000-00000000000c',
    $$SELECT string_agg(bidder_name || ' ' || accepted, ',') FROM listing_bids('50000000-0000-0000-0000-000000000001')$$),
    'Esha false,Dev false,Chitra true', 'the buyer still sees the bids and which was accepted');
SELECT is(tests.value_as('00000000-0000-0000-0000-00000000000e',
    $$SELECT count(*) FROM listing_bids('50000000-0000-0000-0000-000000000001')$$),
    '0', 'nobody else sees the bids on a sold item');

SELECT * FROM finish();
ROLLBACK;
