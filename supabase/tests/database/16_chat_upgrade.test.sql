-- Chat upgrade: replies, edits, reactions, meet-ups, pin/mute/archive, blocking, the chat list
-- and who may join a chat's live channel.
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

-- Users: b seller, c buyer, d another student
INSERT INTO auth.users (id, email, raw_user_meta_data) VALUES
    ('00000000-0000-0000-0000-00000000000b', 'seller@stu.upes.ac.in', '{"adult_confirmed":true,"terms_accepted":true,"privacy_notice_version":"test"}'::jsonb),
    ('00000000-0000-0000-0000-00000000000c', 'buyer@stu.upes.ac.in', '{"adult_confirmed":true,"terms_accepted":true,"privacy_notice_version":"test"}'::jsonb),
    ('00000000-0000-0000-0000-00000000000d', 'other@stu.upes.ac.in', '{"adult_confirmed":true,"terms_accepted":true,"privacy_notice_version":"test"}'::jsonb);

-- Short names for the two people and the item
CREATE FUNCTION tests.b() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT '00000000-0000-0000-0000-00000000000b'::uuid $$;
CREATE FUNCTION tests.c() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT '00000000-0000-0000-0000-00000000000c'::uuid $$;
CREATE FUNCTION tests.d() RETURNS uuid LANGUAGE sql IMMUTABLE AS $$ SELECT '00000000-0000-0000-0000-00000000000d'::uuid $$;
-- Sends a message as a signed-in person, with any extra columns
CREATE FUNCTION tests.send(p_id text, p_from uuid, p_to uuid, p_text text, p_cols text DEFAULT '', p_vals text DEFAULT '')
RETURNS text LANGUAGE sql AS $$
    SELECT tests.run_as(p_from, format(
        'INSERT INTO chat_messages (id, listing_id, sender_id, recipient_id, message_text%s) VALUES (%L, %L, %L, %L, %L%s)',
        p_cols, '61000000-0000-0000-0000-0000000000' || p_id, '60000000-0000-0000-0000-000000000001', p_from, p_to, p_text, p_vals));
$$;

SELECT plan(77);

INSERT INTO public.listings (id, seller_id, title, category, asking_price, product_age) VALUES
    ('60000000-0000-0000-0000-000000000001', tests.b(), 'Desk lamp', 'Appliances', 500, '1-2 years'),
    ('60000000-0000-0000-0000-000000000002', tests.b(), 'Kettle', 'Appliances', 800, '1-2 years');

------------------------------------------------------------------------------
-- New messages
------------------------------------------------------------------------------
SELECT is(tests.send('01', tests.c(), tests.b(), 'Is it available?', ', created_at, edited_at, reactions, deleted_at',
    $$, '2020-01-01', now(), '{"x":"👍"}', now()$$), 'ok', 'a buyer can write to the seller');
SELECT ok((SELECT created_at = now() AND edited_at IS NULL AND deleted_at IS NULL AND reactions = '{}'::jsonb
    FROM chat_messages WHERE id = '61000000-0000-0000-0000-000000000001'), 'nobody can fake the time, an edit or reactions');
SELECT is(tests.send('02', tests.b(), tests.c(), 'Yes it is', ', reply_to', $$, '61000000-0000-0000-0000-000000000001'$$), 'ok', 'a message can reply to another one');
INSERT INTO chat_messages (id, listing_id, sender_id, recipient_id, message_text, created_at) VALUES
    ('61000000-0000-0000-0000-0000000000a1', '60000000-0000-0000-0000-000000000002', tests.d(), tests.b(), 'Kettle?', now() - interval '1 day');
SELECT matches(tests.send('03', tests.b(), tests.c(), 'Look', ', reply_to', $$, '61000000-0000-0000-0000-0000000000a1'$$),
    'only reply to a message in this chat', 'but not to one from a different chat');

------------------------------------------------------------------------------
-- Editing
------------------------------------------------------------------------------
SELECT is(tests.run_as(tests.c(), $$SELECT edit_chat_message('61000000-0000-0000-0000-000000000001', '  Is it still available? ')$$), 'ok', 'you can edit your message');
SELECT is((SELECT message_text FROM chat_messages WHERE id = '61000000-0000-0000-0000-000000000001'), 'Is it still available?', 'the new text is saved');
SELECT ok((SELECT edited_at IS NOT NULL FROM chat_messages WHERE id = '61000000-0000-0000-0000-000000000001'), 'and it is marked as edited');
SELECT matches(tests.run_as(tests.b(), $$SELECT edit_chat_message('61000000-0000-0000-0000-000000000001', 'Hacked')$$), 'only edit messages you sent', 'the other person cannot edit it');
SELECT matches(tests.run_as(tests.d(), $$SELECT edit_chat_message('61000000-0000-0000-0000-000000000001', 'Hacked')$$), 'no longer exists', 'a stranger is not even told it exists');
SELECT matches(tests.run_as(tests.c(), $$SELECT edit_chat_message('61000000-0000-0000-0000-000000000001', '  ')$$), 'between 1 and 1000', 'an edit cannot be empty');
SELECT matches(tests.run_as(tests.d(), $$SELECT edit_chat_message('61000000-0000-0000-0000-0000000000a1', 'Later')$$), '15 minutes', 'old messages cannot be edited');
SELECT isnt(tests.run_as(tests.c(), $$UPDATE chat_messages SET message_text = 'x' WHERE id = '61000000-0000-0000-0000-000000000002'$$) ||
    (SELECT message_text FROM chat_messages WHERE id = '61000000-0000-0000-0000-000000000002'), 'okx', 'messages cannot be changed directly');

------------------------------------------------------------------------------
-- Reactions
------------------------------------------------------------------------------
SELECT is(tests.run_as(tests.b(), $$SELECT react_to_message('61000000-0000-0000-0000-000000000001', '👍')$$), 'ok', 'you can react to a message');
SELECT is(tests.run_as(tests.c(), $$SELECT react_to_message('61000000-0000-0000-0000-000000000001', '🙏')$$), 'ok', 'both people can react');
SELECT is((SELECT reactions FROM chat_messages WHERE id = '61000000-0000-0000-0000-000000000001'),
    jsonb_build_object(tests.b()::text, '👍', tests.c()::text, '🙏'), 'each person has one reaction');
SELECT is(tests.run_as(tests.b(), $$SELECT react_to_message('61000000-0000-0000-0000-000000000001', NULL)$$), 'ok', 'a reaction can be taken off');
SELECT is((SELECT reactions FROM chat_messages WHERE id = '61000000-0000-0000-0000-000000000001'),
    jsonb_build_object(tests.c()::text, '🙏'), 'and only yours goes');
SELECT matches(tests.run_as(tests.b(), $$SELECT react_to_message('61000000-0000-0000-0000-000000000001', 'rude words')$$), 'isn''t available', 'only the listed reactions work');
SELECT matches(tests.run_as(tests.d(), $$SELECT react_to_message('61000000-0000-0000-0000-000000000001', '👍')$$), 'no longer exists', 'a stranger cannot react');

------------------------------------------------------------------------------
-- Meet-ups
------------------------------------------------------------------------------
SELECT is(tests.send('10', tests.c(), tests.b(), 'anything', ', meetup_place, meetup_at, meetup_status', $$, '  Main   library ', now() + interval '1 day', 'accepted'$$), 'ok', 'you can suggest a meet-up');
SELECT is((SELECT meetup_place || '/' || meetup_status FROM chat_messages WHERE id = '61000000-0000-0000-0000-000000000010'), 'Main library/proposed', 'it always starts as a suggestion');
SELECT matches((SELECT message_text FROM chat_messages WHERE id = '61000000-0000-0000-0000-000000000010'), 'Meet-up: Main library, .*[AP]M', 'and its text says where and when');
SELECT matches(tests.send('11', tests.c(), tests.b(), 'x', ', meetup_place, meetup_at', $$, 'Gate', now() - interval '1 hour'$$), 'next 30 days', 'a meet-up cannot be in the past');
SELECT matches(tests.send('11', tests.c(), tests.b(), 'x', ', meetup_place, meetup_at', $$, 'Gate', now() + interval '31 days'$$), 'next 30 days', 'or far in the future');
SELECT matches(tests.send('11', tests.c(), tests.b(), 'x', ', meetup_at', $$, now() + interval '1 day'$$), 'where to meet', 'a meet-up needs a place');
SELECT matches(tests.run_as(tests.c(), $$SELECT answer_meetup('61000000-0000-0000-0000-000000000010', 'accepted')$$), 'person who was asked', 'you cannot accept your own suggestion');
SELECT matches(tests.run_as(tests.b(), $$SELECT answer_meetup('61000000-0000-0000-0000-000000000010', 'cancelled')$$), 'take it back', 'the other person declines instead of cancelling');
SELECT matches(tests.run_as(tests.d(), $$SELECT answer_meetup('61000000-0000-0000-0000-000000000010', 'accepted')$$), 'no longer exists', 'a stranger cannot answer');
SELECT is(tests.run_as(tests.b(), $$SELECT answer_meetup('61000000-0000-0000-0000-000000000010', 'accepted')$$), 'ok', 'the other person can say yes');
SELECT is((SELECT count(*)::int FROM notifications WHERE user_id = tests.c() AND kind = 'meetup_update'), 1, 'the person who asked is told');
SELECT matches(tests.run_as(tests.c(), $$SELECT delete_chat_message('61000000-0000-0000-0000-000000000010')$$), 'Cancel it first', 'an agreed meet-up cannot quietly disappear');
SELECT matches(tests.run_as(tests.c(), $$SELECT edit_chat_message('61000000-0000-0000-0000-000000000010', 'New place')$$), 'can''t be edited', 'or be edited');
SELECT is(tests.send('12', tests.b(), tests.c(), 'x', ', meetup_place, meetup_at', $$, 'Food court', now() + interval '2 days'$$), 'ok', 'a new time can be suggested');
SELECT is(tests.run_as(tests.c(), $$SELECT answer_meetup('61000000-0000-0000-0000-000000000012', 'accepted')$$), 'ok', 'and agreed');
SELECT is((SELECT meetup_status FROM chat_messages WHERE id = '61000000-0000-0000-0000-000000000010'), 'cancelled', 'which replaces the older plan');
SELECT is(tests.value_as(tests.b(), $$SELECT meetup_place FROM get_my_chats() WHERE other_user_id = '00000000-0000-0000-0000-00000000000c'$$), 'Food court', 'the chat list shows the agreed plan');
SELECT is(tests.run_as(tests.c(), $$SELECT answer_meetup('61000000-0000-0000-0000-000000000012', 'cancelled')$$), 'ok', 'either person can call off an agreed plan');
SELECT matches(tests.run_as(tests.b(), $$SELECT answer_meetup('61000000-0000-0000-0000-000000000012', 'cancelled')$$), 'no longer open', 'a cancelled plan is final');
SELECT is(tests.run_as(tests.b(), $$SELECT delete_chat_message('61000000-0000-0000-0000-000000000012')$$), 'ok', 'then the message can be deleted');
SELECT ok((SELECT meetup_place IS NULL AND meetup_at IS NULL AND meetup_status IS NULL FROM chat_messages WHERE id = '61000000-0000-0000-0000-000000000012'), 'and its place and time go too');

------------------------------------------------------------------------------
-- Pin, mute, archive, unread
------------------------------------------------------------------------------
-- Reads the seller's chat with c as "pinned,muted,archived,marked,unread,blocked"
CREATE FUNCTION tests.flags() RETURNS text LANGUAGE sql AS $$
    SELECT tests.value_as(tests.b(), $q$SELECT concat_ws(',', pinned, muted, archived, marked_unread, unread_count, blocked) FROM get_my_chats() WHERE other_user_id = '00000000-0000-0000-0000-00000000000c'$q$);
$$;
CREATE FUNCTION tests.pref(p text) RETURNS text LANGUAGE sql AS $$
    SELECT tests.run_as(tests.b(), format('SELECT set_chat_pref(''60000000-0000-0000-0000-000000000001'', ''00000000-0000-0000-0000-00000000000c'', %s)', p));
$$;
SELECT is(tests.flags(), 'f,f,f,f,2,f', 'a new chat has no marks, and two unread messages');
SELECT is(tests.value_as(tests.b(), 'SELECT get_unread_chat_count()'), '3', 'the badge counts every chat');
SELECT is(tests.pref('p_pinned => true'), 'ok', 'a chat can be pinned');
SELECT is(tests.pref('p_muted => true'), 'ok', 'and muted');
SELECT is(tests.flags(), 't,t,f,f,2,f', 'one choice does not undo the other');
SELECT is(tests.value_as(tests.b(), 'SELECT get_unread_chat_count()'), '1', 'the badge leaves out muted chats');
SELECT is(tests.value_as(tests.b(), 'SELECT other_user_id FROM get_my_chats() LIMIT 1'), tests.c()::text, 'pinned chats come first');
DELETE FROM notifications;
SELECT is(tests.send('20', tests.c(), tests.b(), 'Hello?'), 'ok', 'people can still write to a muted chat');
SELECT is((SELECT count(*)::int FROM notifications WHERE user_id = tests.b()), 0, 'but it makes no notification');
SELECT is(tests.run_as(tests.b(), $$SELECT mark_chat_read('60000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000c')$$), 'ok', 'the chat is read');
SELECT is(tests.pref('p_muted => false, p_unread => true'), 'ok', 'and marked as unread again');
SELECT is(tests.value_as(tests.b(), 'SELECT get_unread_chat_count()'), '2', 'which counts as one in the badge');
SELECT is(tests.run_as(tests.b(), $$SELECT mark_chat_read('60000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000c')$$), 'ok', 'opening it');
SELECT is(tests.pref('p_archived => true'), 'ok', 'then archiving it');
SELECT is(tests.flags(), 't,f,t,f,0,f', 'clears the unread mark and files it away');
INSERT INTO chat_messages (listing_id, sender_id, recipient_id, message_text, created_at)
VALUES ('60000000-0000-0000-0000-000000000001', tests.c(), tests.b(), 'Still there?', now() + interval '1 second');
SELECT is(tests.flags(), 't,f,f,f,1,f', 'a new message brings an archived chat back');
SELECT is(tests.value_as(tests.c(), 'SELECT count(*) FROM chat_prefs'), '0', 'the other person cannot see these choices');
SELECT matches(tests.run_as(tests.d(), $$SELECT set_chat_pref('60000000-0000-0000-0000-000000000001', '00000000-0000-0000-0000-00000000000b', true)$$), 'no messages yet', 'only chats that exist can be changed');

------------------------------------------------------------------------------
-- Live channel
------------------------------------------------------------------------------
CREATE FUNCTION tests.topic(p_uid uuid, p_topic text) RETURNS text LANGUAGE sql AS $$
    SELECT tests.value_as(p_uid, format('SELECT is_my_chat_topic(%L)', p_topic));
$$;
SELECT is(tests.topic(tests.b(), 'chat-live:60000000-0000-0000-0000-000000000001:' || tests.b() || ':' || tests.c()), 'true', 'the two people can join their live channel');
SELECT is(tests.topic(tests.d(), 'chat-live:60000000-0000-0000-0000-000000000001:' || tests.b() || ':' || tests.c()), 'false', 'a stranger cannot');
SELECT is(tests.topic(tests.b(), 'chat-live:x:nonsense:' || tests.b()), 'false', 'and a made-up name is refused');

------------------------------------------------------------------------------
-- Blocking
------------------------------------------------------------------------------
SELECT isnt(tests.run_as(tests.d(), $$INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000c')$$), 'ok', 'nobody can block for someone else');
SELECT is(tests.run_as(tests.b(), $$INSERT INTO user_blocks (blocker_id, blocked_id) VALUES ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000c')$$), 'ok', 'you can block someone');
SELECT matches(tests.send('30', tests.c(), tests.b(), 'Why?'), 'row-level security', 'they can no longer write to you');
SELECT matches(tests.send('31', tests.b(), tests.c(), 'Bye'), 'row-level security', 'and you cannot write to them');
SELECT matches(tests.run_as(tests.c(), $$SELECT react_to_message('61000000-0000-0000-0000-000000000002', '👍')$$), 'can''t send', 'reactions stop too');
SELECT matches(tests.run_as(tests.c(), $$INSERT INTO bids (listing_id, bidder_id, bid_amount) VALUES ('60000000-0000-0000-0000-000000000002', '00000000-0000-0000-0000-00000000000c', 700)$$), 'can''t make an offer', 'and so do offers');
SELECT is(tests.topic(tests.c(), 'chat-live:60000000-0000-0000-0000-000000000001:' || tests.b() || ':' || tests.c()), 'false', 'and the live channel');
SELECT is(tests.value_as(tests.c(), 'SELECT count(*) FROM user_blocks'), '0', 'they are not told about the block');
SELECT is(tests.flags(), 't,f,f,f,1,t', 'your chat list shows it as blocked');
SELECT ok(tests.value_as(tests.b(), $$SELECT export_my_data()->'blocked_people'->0->>'blocked_id'$$) = tests.c()::text
    AND tests.value_as(tests.b(), $$SELECT jsonb_array_length(export_my_data()->'chat_choices')$$) = '1', 'your data download has your blocks and chat choices');
SELECT is(tests.run_as(tests.b(), $$DELETE FROM user_blocks WHERE blocked_id = '00000000-0000-0000-0000-00000000000c'$$), 'ok', 'a block can be lifted');
SELECT is(tests.send('32', tests.c(), tests.b(), 'Hi again'), 'ok', 'and the chat works again');

------------------------------------------------------------------------------
-- Settings and reports
------------------------------------------------------------------------------
SELECT is(tests.run_as(tests.b(), $$INSERT INTO user_settings (user_id, share_activity, chat_quick_replies) VALUES ('00000000-0000-0000-0000-00000000000b', false, ARRAY['On my way'])$$), 'ok', 'saved replies and the activity choice are stored');
SELECT isnt(tests.run_as(tests.b(), $$UPDATE user_settings SET chat_quick_replies = ARRAY['a','b','c','d','e','f','g','h','i']$$), 'ok', 'at most eight saved replies');
SELECT is(tests.run_as(tests.b(), $$INSERT INTO reports (reporter_id, reported_user_id, reported_message_id, category, description) VALUES ('00000000-0000-0000-0000-00000000000b', '00000000-0000-0000-0000-00000000000c', '61000000-0000-0000-0000-000000000001', 'Harassment', 'Rude')$$), 'ok', 'an edited message can be reported');
SELECT is((SELECT x->>'edited' FROM reports, jsonb_array_elements(chat_context) x WHERE (x->>'reported')::boolean), 'true', 'and moderators see that it was edited');

SELECT * FROM finish();
ROLLBACK;
