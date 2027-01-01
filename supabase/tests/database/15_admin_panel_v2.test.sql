-- Admin panel v2: deadlines, report decisions, work queue, search, bulk actions, notes, activity.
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

-- Users: a admin, b seller, c buyer, d second buyer, e second admin
INSERT INTO auth.users (id, email, raw_user_meta_data)
SELECT ('00000000-0000-0000-0000-00000000000' || x)::uuid, n || '@stu.upes.ac.in', '{"adult_confirmed":true,"terms_accepted":true,"privacy_notice_version":"test"}'::jsonb
FROM (VALUES ('a', 'admin'), ('b', 'seller'), ('c', 'buyer'), ('d', 'buyer2'), ('e', 'admin2')) v(x, n);
UPDATE public.profiles SET is_admin = true WHERE id IN ('00000000-0000-0000-0000-00000000000a', '00000000-0000-0000-0000-00000000000e');

-- Short names for the people below
CREATE OR REPLACE FUNCTION tests.u(x text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('00000000-0000-0000-0000-00000000000' || x)::uuid $$;
CREATE OR REPLACE FUNCTION tests.l(x text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('60000000-0000-0000-0000-00000000000' || x)::uuid $$;
CREATE OR REPLACE FUNCTION tests.r(x text) RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT ('50000000-0000-0000-0000-00000000000' || x)::uuid $$;
GRANT USAGE ON SCHEMA tests TO authenticated;
GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA tests TO authenticated;

INSERT INTO public.listings (id, seller_id, title, description, category, asking_price, product_age, photos) VALUES
  (tests.l('1'), tests.u('b'), 'Desk lamp', 'Works', 'Appliances', 100, 'new', '{}'),
  (tests.l('2'), tests.u('b'), 'Beer mugs set', 'Six mugs', 'Appliances', 200, 'new', '{}'),
  (tests.l('3'), tests.u('b'), 'Old knife block', NULL, 'Kitchen things', 600, 'new', '{}'),
  (tests.l('4'), tests.u('c'), 'Quiet chair', NULL, 'Furniture & Room Essentials', 50, 'new', '{}');
UPDATE public.listings SET active_since = now() - interval '20 days' WHERE id = tests.l('4');
INSERT INTO public.bids (listing_id, bidder_id, bid_amount) VALUES (tests.l('1'), tests.u('c'), 90);

INSERT INTO public.reports (id, reporter_id, reported_user_id, reported_listing_id, category, description, created_at) VALUES
  (tests.r('1'), tests.u('c'), tests.u('b'), tests.l('1'), 'No-show', 'Did not come', now() - interval '3 days'),
  (tests.r('2'), tests.u('d'), tests.u('b'), tests.l('2'), 'Scam', 'Asked for money first', now() - interval '2 days'),
  (tests.r('3'), tests.u('d'), tests.u('b'), NULL, 'Other', 'Rude', now()),
  (tests.r('4'), tests.u('b'), tests.u('c'), tests.l('1'), 'Harassment', 'Kept writing', now()),
  (tests.r('5'), tests.u('b'), tests.u('a'), NULL, 'Other', 'About an admin', now()),
  (tests.r('6'), tests.u('c'), tests.u('b'), tests.l('3'), 'Fake/Prohibited item', 'A weapon', now());

SELECT plan(67);

-- Only admins, on every new or changed function
SELECT matches(tests.run_as(tests.u('b'), q), 'Only admins', 'admin-only: ' || q)
FROM unnest(ARRAY[
  $$SELECT admin_decide_report(tests.r('1'), 'confirmed')$$, $$SELECT admin_reopen_report(tests.r('1'))$$,
  $$SELECT * FROM admin_list_reports()$$, $$SELECT * FROM admin_work_queue()$$, $$SELECT admin_counts()$$,
  $$SELECT admin_insights(30)$$, $$SELECT admin_search('lamp')$$, $$SELECT * FROM admin_list_users()$$,
  $$SELECT * FROM admin_list_listings()$$, $$SELECT admin_get_listing(tests.l('1'))$$, $$SELECT admin_get_user(tests.u('c'))$$,
  $$SELECT admin_bulk_listings(ARRAY[tests.l('1')], 'remove', 'x')$$, $$SELECT admin_message_users(ARRAY[tests.u('c')], 'x')$$,
  $$SELECT admin_add_note(tests.u('c'), 'x')$$, $$SELECT * FROM admin_activity()$$
]) AS q;
SELECT is((SELECT count(*)::int FROM pg_proc p WHERE p.pronamespace = 'public'::regnamespace AND p.proname LIKE 'admin\_%' AND has_function_privilege('anon', p.oid, 'EXECUTE')),
  0, 'signed-out visitors cannot call any admin function');
SELECT ok(NOT has_function_privilege('authenticated', 'public.report_due_at(text, timestamptz)', 'EXECUTE'), 'report_due_at is internal');
SELECT is((SELECT count(*)::int FROM pg_proc WHERE pronamespace = 'public'::regnamespace AND proname IN ('admin_list_users', 'admin_list_listings')), 2, 'the older versions of the lists are gone, so calls are not ambiguous');

-- Deadlines
SELECT is(public.report_due_at('Inappropriate photo', '2027-01-01 00:00+00'), '2027-01-01 02:00+00'::timestamptz, 'photos: 2 hours');
SELECT is(public.report_due_at('Threats', '2027-01-01 00:00+00'), '2027-01-02 12:00+00'::timestamptz, 'threats: 36 hours');
SELECT is(public.report_due_at('No-show', '2027-01-01 00:00+00'), '2027-01-08 00:00+00'::timestamptz, 'no-shows: 7 days');

-- Queue, lists and counts before any decision
SELECT is(tests.value_as(tests.u('a'), $$SELECT kind || '/' || id::text || '/' || total_count FROM admin_work_queue(1)$$), 'report/' || tests.r('2') || '/8', 'the late scam report is first; 6 reports and 2 flagged items wait');
SELECT is(tests.value_as(tests.u('a'), $$SELECT detail FROM admin_work_queue() WHERE kind = 'flagged' AND title LIKE 'Beer%'$$), 'Mentions: beer', 'flagged items show the word');
SELECT is(tests.value_as(tests.u('a'), $$SELECT string_agg(right(id::text, 1), '') FROM admin_list_reports()$$), '246135', 'waiting reports: nearest deadline first');
SELECT is(tests.value_as(tests.u('a'), $$SELECT count(*)::text FROM admin_list_reports('pending', 'money')$$), '1', 'reports: search in the text');
SELECT is(tests.value_as(tests.u('a'), $$SELECT count(*)::text FROM admin_list_reports('pending', '', 'Other')$$), '2', 'reports: by reason');
SELECT is(tests.value_as(tests.u('a'), $$SELECT listing_is_theirs::text FROM admin_list_reports(p_id => tests.r('4'))$$), 'false', 'a reported buyer is not shown as the seller');
SELECT is(tests.value_as(tests.u('a'), $$SELECT (admin_counts()->'reports'->>'pending') || '/' || (admin_counts()->'reports'->>'overdue') || '/' || (admin_counts()->'users'->>'reported') || '/' || (admin_counts()->'listings'->>'quiet') || '/' || jsonb_array_length(admin_counts()->'admins')$$), '6/1/3/1/2', 'counts');

-- Decisions
SELECT matches(tests.run_as(tests.u('a'), $$SELECT admin_decide_report(tests.r('1'), 'maybe')$$), 'confirm or dismiss', 'unknown decisions are refused');
SELECT matches(tests.run_as(tests.u('a'), $$SELECT admin_decide_report(tests.r('1'), 'dismissed', NULL, true)$$), 'Confirm the report', 'a dismissed report cannot remove an item');
SELECT matches(tests.run_as(tests.u('a'), $$SELECT admin_decide_report(tests.r('5'), 'dismissed')$$), 'about you', 'an admin cannot decide a report about themselves');
SELECT is(tests.value_as(tests.u('a'), $$SELECT admin_decide_report(tests.r('2'), 'confirmed', ' Chat shows it ', true)$$), '{"banned": false, "warning_count": 1, "listing_removed": true}', 'confirm, warn and take the item down in one step');
SELECT is((SELECT status::text || '/' || removed_reason FROM listings WHERE id = tests.l('2')), 'removed/admin', 'the item is down');
SELECT is((SELECT string_agg(action || ':' || reason, ',' ORDER BY action) FROM admin_actions WHERE target_report_id = tests.r('2') AND admin_id = tests.u('a')), 'remove_listing:Chat shows it,report_confirmed:Chat shows it', 'both steps are logged with who and why');
SELECT matches(tests.run_as(tests.u('e'), $$SELECT admin_decide_report(tests.r('2'), 'confirmed')$$), 'already decided', 'a second admin cannot decide it again');
SELECT is(tests.value_as(tests.u('e'), $$SELECT decided_by || '/' || decision_note FROM admin_list_reports('confirmed')$$), 'admin/Chat shows it', 'the decision shows who and why');
SELECT is(tests.value_as(tests.u('a'), $$SELECT admin_decide_report(tests.r('4'), 'confirmed', NULL, true)$$), '{"banned": false, "warning_count": 1, "listing_removed": false}', 'a report about a buyer never takes the seller''s item down');
SELECT is((SELECT status::text FROM listings WHERE id = tests.l('1')), 'active', 'the seller''s item stays');
SELECT is((SELECT count(*)::int FROM notifications WHERE user_id = tests.u('b') AND kind = 'warning_received'), 1, 'the person is told about the warning');

-- Undo
SELECT is(tests.run_as(tests.u('a'), $$SELECT admin_reopen_report(tests.r('4'), 'Mistake')$$), 'ok', 'reopen a confirmed report');
SELECT is((SELECT warning_count FROM profiles WHERE id = tests.u('c')), 0, 'its warning is taken back');
SELECT matches(tests.run_as(tests.u('a'), $$SELECT admin_reopen_report(tests.r('4'))$$), 'already waiting', 'a waiting report cannot be reopened');
SELECT is(tests.value_as(tests.u('a'), $$SELECT status || COALESCE(decided_by, '') FROM admin_list_reports(p_id => tests.r('4'))$$), 'pending', 'a reopened report shows no decision');
SELECT is(tests.run_as(tests.u('a'), $$SELECT admin_decide_report(tests.r('4'), 'dismissed')$$), 'ok', 'and can be decided again');

-- Third warning bans, and the log still knows the admin
SELECT is(tests.run_as(tests.u('a'), $$SELECT admin_decide_report(tests.r('1'), 'confirmed')$$), 'ok', 'second warning');
SELECT is(tests.value_as(tests.u('a'), $$SELECT admin_decide_report(tests.r('6'), 'confirmed', NULL, true)$$), '{"banned": true, "warning_count": 3, "listing_removed": true}', 'the third warning bans');
SELECT is((SELECT reason FROM admin_actions WHERE action = 'ban' AND admin_id = tests.u('a')), 'Automatic: reached 3 warnings', 'the automatic ban is logged');
SELECT is((SELECT removed_reason FROM listings WHERE id = tests.l('3')), 'admin', 'the reported item is marked as removed by a moderator, so lifting the ban does not bring it back');
SELECT is((SELECT count(*)::int FROM admin_actions WHERE action = 'report_confirmed' AND admin_id IS NULL), 0, 'no decision is logged without its admin');
SELECT is(tests.run_as(tests.u('a'), $$SELECT admin_set_ban(tests.u('b'), false)$$), 'ok', 'lift the ban');
SELECT is((SELECT string_agg(title || ':' || status, ',' ORDER BY title) FROM listings WHERE seller_id = tests.u('b')), 'Beer mugs set:removed,Desk lamp:active,Old knife block:removed', 'only the unreported item comes back');
-- The older website changes reports directly
SELECT is(tests.run_as(tests.u('e'), $$UPDATE reports SET status = 'dismissed' WHERE id = tests.r('5')$$), 'ok', 'a direct change still works');
SELECT ok(EXISTS (SELECT 1 FROM admin_actions WHERE action = 'report_dismissed' AND target_report_id = tests.r('5') AND admin_id = tests.u('e')), 'and is logged too');

-- Search, sorting, filters, one item
SELECT is(tests.value_as(tests.u('a'), $$SELECT (admin_search('lamp')->'listings'->0->>'title') || jsonb_array_length(admin_search('buyer')->'users') || jsonb_array_length(admin_search('%%')->'users')$$), 'Desk lamp20', 'search finds items and people, and % is not a wildcard');
SELECT is(tests.value_as(tests.u('a'), $$SELECT name FROM admin_list_users(p_sort => 'reports') LIMIT 1$$), 'seller', 'users: most reported first');
SELECT is(tests.value_as(tests.u('a'), $$SELECT string_agg(name, ',') FROM admin_list_users('', 'reported')$$), 'seller', 'users: with a report waiting');
SELECT is(tests.value_as(tests.u('a'), $$SELECT title FROM admin_list_listings(p_sort => 'price_high') LIMIT 1$$), 'Old knife block', 'items: highest price first');
SELECT is(tests.value_as(tests.u('a'), $$SELECT string_agg(title, ',') FROM admin_list_listings('', 'quiet')$$) || '/' || tests.value_as(tests.u('a'), $$SELECT string_agg(title, ',') FROM admin_list_listings(p_category => 'Others')$$), 'Quiet chair/Old knife block', 'items: no offers, and own categories under Others');
SELECT is(tests.value_as(tests.u('a'), $$SELECT (admin_get_listing(tests.l('2'))->>'status') || (admin_get_listing(tests.l('1'))->'offers'->0->>'bidder_name')$$), 'removedbuyer', 'one item: also when removed, with its offers');
SELECT is(tests.value_as(tests.u('a'), $$SELECT (admin_insights(90)->>'step') || '/' || jsonb_array_length(admin_insights(90)->'series'->'offers') || '/' || jsonb_array_length(admin_insights(7)->'series'->'signups') || '/' || (admin_insights(30)->'totals'->'signups'->>'now') || '/' || (admin_insights(30)->'funnel'->>'got_offer')$$), '7/13/7/5/1', 'trends: weeks for 90 days, days for 7, and the totals');

-- Several at once, notes, activity
UPDATE public.listings SET flagged = true WHERE id = tests.l('1');
SELECT is(tests.value_as(tests.u('a'), $$SELECT admin_bulk_listings(ARRAY[tests.l('1'), tests.l('4')], 'clear_flag')$$) || tests.value_as(tests.u('a'), $$SELECT admin_bulk_listings(ARRAY[tests.l('1'), tests.l('2'), tests.l('4')], 'remove', 'Duplicate')$$), '12', 'several at once, skipping items that do not qualify');
SELECT matches(tests.run_as(tests.u('a'), $$SELECT admin_bulk_listings(ARRAY[tests.l('1')], 'remove', ' ')$$), 'reason is needed', 'removing needs a reason');
SELECT is(tests.value_as(tests.u('a'), $$SELECT admin_message_users(ARRAY[tests.u('c'), tests.u('d'), tests.u('d')], 'Hello')$$), '2', 'message several people at once');
SELECT is((SELECT count(*)::int FROM notifications WHERE kind = 'moderator_message' AND message = 'Hello'), 2, 'one message each, even if picked twice');
SELECT is(tests.run_as(tests.u('a'), $$SELECT admin_add_note(tests.u('c'), 'Called, sorted out')$$), 'ok', 'an admin adds a note');
SELECT is(tests.value_as(tests.u('a'), $$SELECT reason || '/' || target_name || '/' || total_count FROM admin_activity(ARRAY['note'], 'sorted', tests.u('a'), (now() AT TIME ZONE 'Asia/Kolkata')::date, (now() AT TIME ZONE 'Asia/Kolkata')::date)$$), 'Called, sorted out/buyer/1', 'activity: by kind, words, admin and day');
SELECT is(tests.value_as(tests.u('c'), $$SELECT count(*)::text FROM admin_actions$$), '0', 'students cannot see notes or the log');

SELECT * FROM finish();
ROLLBACK;
