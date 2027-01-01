-- Settings: notification choices, Seen, public items, logins. Who can change them and what they do.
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

-- Same as value_as, but with a login (session) id in the token
CREATE OR REPLACE FUNCTION tests.value_in_session(uid uuid, session uuid, q text)
RETURNS text
LANGUAGE plpgsql
AS $$
DECLARE
    result text;
BEGIN
    PERFORM set_config('request.jwt.claims', json_build_object('sub', uid, 'role', 'authenticated', 'session_id', session)::text, true);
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

-- Users: b seller, c buyer, d someone else. They agreed to the notice that makes items public.
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-0000-0000-00000000000b', 'seller@stu.upes.ac.in', '{"adult_confirmed":true,"terms_accepted":true,"privacy_notice_version":"2026-12-30-2"}'::jsonb),
    ('00000000-0000-0000-0000-00000000000c', 'buyer@stu.upes.ac.in', '{"adult_confirmed":true,"terms_accepted":true,"privacy_notice_version":"2026-12-30-2"}'::jsonb),
    ('00000000-0000-0000-0000-00000000000d', 'other@stu.upes.ac.in', '{"adult_confirmed":true,"terms_accepted":true,"privacy_notice_version":"2026-12-30-2"}'::jsonb);
INSERT INTO public.listings (id, seller_id, title, category, asking_price, product_age) VALUES
    ('70000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000b', 'Desk lamp', 'Appliances', 500, '1-2 years');
INSERT INTO auth.sessions (id, user_id, created_at, updated_at, user_agent) VALUES
    ('80000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000b', now(), now(), 'Mozilla/5.0 (Windows NT 10.0)'),
    ('80000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000b', now(), now(), 'node'),
    ('80000000-0000-0000-0000-000000000003', '00000000-0000-0000-0000-00000000000c', now(), now(), 'Mozilla/5.0 (iPhone)');

SELECT plan(36);

SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000b', $$INSERT INTO user_settings (muted_notifications) VALUES (ARRAY['new_offer']) ON CONFLICT (user_id) DO UPDATE SET muted_notifications = EXCLUDED.muted_notifications$$), 'ok', 'you can turn a notification off');
SELECT matches(tests.run_as('00000000-0000-0000-0000-00000000000b', $$INSERT INTO user_settings (muted_notifications) VALUES (ARRAY['offer_accepted']) ON CONFLICT (user_id) DO UPDATE SET muted_notifications = EXCLUDED.muted_notifications$$), 'violates check', 'accepted offers cannot be turned off');
SELECT matches(tests.run_as('00000000-0000-0000-0000-00000000000b', $$INSERT INTO user_settings (muted_notifications) VALUES (ARRAY['warning_received']) ON CONFLICT (user_id) DO UPDATE SET muted_notifications = EXCLUDED.muted_notifications$$), 'violates check', 'warnings cannot be turned off');
SELECT matches(tests.run_as('00000000-0000-0000-0000-00000000000b', $$INSERT INTO user_settings (muted_notifications) VALUES (ARRAY[NULL]::text[]) ON CONFLICT (user_id) DO UPDATE SET muted_notifications = EXCLUDED.muted_notifications$$), 'violates check', 'empty entries are refused');
SELECT matches(tests.run_as('00000000-0000-0000-0000-00000000000c', $$INSERT INTO user_settings (user_id, show_listings_publicly) VALUES ('00000000-0000-0000-0000-00000000000d', false)$$), 'row-level security', 'you cannot create settings for someone else');
SELECT is(tests.value_as('00000000-0000-0000-0000-00000000000c', $$SELECT count(*) FROM user_settings$$), '0', 'you cannot read someone else''s settings');
SELECT is(tests.value_as('00000000-0000-0000-0000-00000000000c', $$WITH u AS (UPDATE user_settings SET show_listings_publicly = false RETURNING 1) SELECT count(*) FROM u$$), '0', 'you cannot change someone else''s settings');
SELECT ok(NOT has_table_privilege('anon', 'public.user_settings', 'SELECT'), 'visitors cannot read settings');
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000c', $$INSERT INTO bids (listing_id, bidder_id, bid_amount) VALUES ('70000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000c', 400)$$), 'ok', 'an offer still goes through when its notification is off');
SELECT is((SELECT count(*)::int FROM notifications WHERE user_id = '00000000-0000-0000-0000-00000000000b' AND kind = 'new_offer'), 0, 'no notification is created for a kind that is off');
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000c', $$UPDATE bids SET bid_amount = 450 WHERE listing_id = '70000000-0000-0000-0000-000000000001' AND bidder_id = '00000000-0000-0000-0000-00000000000c'$$), 'ok', 'the buyer changes the offer');
SELECT is((SELECT count(*)::int FROM notifications WHERE user_id = '00000000-0000-0000-0000-00000000000b' AND kind = 'offer_changed'), 1, 'kinds that are on still arrive');
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000c', $$INSERT INTO chat_messages (listing_id, sender_id, recipient_id, message_text) VALUES ('70000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000c', '00000000-0000-0000-0000-00000000000b', 'Is it available?')$$), 'ok', 'the buyer writes');
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000b', $$SELECT mark_chat_read('70000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000c')$$), 'ok', 'the seller reads it');
SELECT is(tests.value_as('00000000-0000-0000-0000-00000000000c', $$SELECT last_message_seen FROM get_my_conversations()$$), 'true', 'the buyer sees Seen by default');
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000b', $$INSERT INTO user_settings (share_read_receipts) VALUES (false) ON CONFLICT (user_id) DO UPDATE SET share_read_receipts = EXCLUDED.share_read_receipts$$), 'ok', 'the seller turns Seen off');
SELECT is(tests.value_as('00000000-0000-0000-0000-00000000000c', $$SELECT count(*) FROM chat_reads WHERE user_id = '00000000-0000-0000-0000-00000000000b'$$), '0', 'the buyer no longer gets the seller''s read marks');
SELECT isnt(tests.value_as('00000000-0000-0000-0000-00000000000c', $$SELECT last_message_seen FROM get_my_conversations()$$), 'true', 'nor the Seen tick');
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000b', $$INSERT INTO chat_messages (listing_id, sender_id, recipient_id, message_text) VALUES ('70000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000c', 'Yes it is')$$), 'ok', 'the seller replies');
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000c', $$SELECT mark_chat_read('70000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000b')$$), 'ok', 'the buyer reads it');
SELECT is(tests.value_as('00000000-0000-0000-0000-00000000000b', $$SELECT count(*) FROM chat_reads WHERE user_id = '00000000-0000-0000-0000-00000000000c'$$), '0', 'someone who turned Seen off does not see other people''s either');
SELECT is(tests.value_as('00000000-0000-0000-0000-00000000000b', $$SELECT get_unread_chat_count()$$), '0', 'unread counts still work with Seen off');
SELECT is((SELECT count(*)::int FROM public.public_listings()), 1, 'items are public by default');
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000b', $$INSERT INTO user_settings (show_listings_publicly) VALUES (false) ON CONFLICT (user_id) DO UPDATE SET show_listings_publicly = EXCLUDED.show_listings_publicly$$), 'ok', 'the seller hides items from visitors');
SELECT is((SELECT count(*)::int FROM public.public_listings()), 0, 'visitors no longer see them');
SELECT is(tests.value_as('00000000-0000-0000-0000-00000000000c', $$SELECT count(*) FROM listings WHERE id = '70000000-0000-0000-0000-000000000001'$$), '1', 'logged-in students still do');
SELECT is(tests.run_as('00000000-0000-0000-0000-00000000000b', $$INSERT INTO user_settings (default_description) VALUES ('Can meet near the library after 4 pm.') ON CONFLICT (user_id) DO UPDATE SET default_description = EXCLUDED.default_description$$), 'ok', 'a default description is saved');
SELECT matches(tests.run_as('00000000-0000-0000-0000-00000000000b', $$INSERT INTO user_settings (default_description) VALUES (repeat('x', 121)) ON CONFLICT (user_id) DO UPDATE SET default_description = EXCLUDED.default_description$$), 'violates check', 'but not one that is too long');
SELECT is(tests.value_as('00000000-0000-0000-0000-00000000000b', $$SELECT export_my_data() -> 'settings' ->> 'show_listings_publicly'$$), 'false', 'the data download includes settings');
SELECT is(tests.value_as('00000000-0000-0000-0000-00000000000b', $$SELECT count(*) FROM my_sessions()$$), '2', 'you see your own logins only');
SELECT is(tests.value_in_session('00000000-0000-0000-0000-00000000000b', '80000000-0000-0000-0000-000000000001', $$SELECT id FROM my_sessions() WHERE is_current$$), '80000000-0000-0000-0000-000000000001', 'the device in use is marked');
SELECT matches(tests.value_in_session('00000000-0000-0000-0000-00000000000b', '80000000-0000-0000-0000-000000000001', $$SELECT end_my_session('80000000-0000-0000-0000-000000000001')$$), 'Use Log out', 'you cannot end the login in use');
SELECT is(tests.value_in_session('00000000-0000-0000-0000-00000000000b', '80000000-0000-0000-0000-000000000001', $$SELECT end_my_session('80000000-0000-0000-0000-000000000003')$$), 'false', 'you cannot end someone else''s login');
SELECT is(tests.value_in_session('00000000-0000-0000-0000-00000000000b', '80000000-0000-0000-0000-000000000001', $$SELECT end_my_session('80000000-0000-0000-0000-000000000002')$$), 'true', 'you can end your other login');
SELECT is((SELECT string_agg(id::text, ',' ORDER BY id) FROM auth.sessions WHERE id IN ('80000000-0000-0000-0000-000000000001', '80000000-0000-0000-0000-000000000002', '80000000-0000-0000-0000-000000000003')), '80000000-0000-0000-0000-000000000001' || ',' || '80000000-0000-0000-0000-000000000003', 'only that login is gone');
SELECT ok(NOT has_function_privilege('anon', 'public.my_sessions()', 'EXECUTE') AND NOT has_function_privilege('anon', 'public.end_my_session(uuid)', 'EXECUTE'), 'visitors cannot call the login functions');

SELECT * FROM finish();
ROLLBACK;
