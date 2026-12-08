-- Database tests (pgTAP). Run with:  supabase test db
-- Everything runs inside a transaction and is rolled back at the end.
begin;
create extension if not exists pgtap with schema extensions;
select plan(35);

-- ---------- test data (created as the postgres superuser) ----------
insert into auth.users (id, email, aud, role)
values ('11111111-1111-1111-1111-111111111111', 'tester@example.com', 'authenticated', 'authenticated');

insert into devices (id, name, key_hash)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'Test box',
        encode(extensions.digest('secret-key', 'sha256'), 'hex'));
insert into device_config (device_id) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa');

insert into telemetry (device_id, ts, force_g100, max_force_g100, peak_g100, ax, ay, az, status)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now() - interval '20 days', 100, 100, 100, 0, 0, 100, 'N'),
       ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now(), 102, 130, 412, 0, -20, 100, 'N');

-- ---------- 1. schema constraints ----------
select throws_ok(
  $$ update device_config set warn_g100 = 300, acc_g100 = 250 $$,
  '23514', null, 'accident threshold must be above warning threshold');
select throws_ok(
  $$ update device_config set stream_div = 0 $$,
  '23514', null, 'stream_div must be 1..100');
select throws_ok(
  $$ insert into telemetry (device_id, ts, status) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', now() - interval '1 s', 'X') $$,
  '23514', null, 'telemetry status must be N/W/A/S');
select throws_ok(
  $$ insert into telemetry (device_id, ts, status) select device_id, ts, status from telemetry where force_g100 = 102 $$,
  '23505', null, 'duplicate telemetry (same device + ts) is rejected');
select throws_ok(
  $$ insert into commands (device_id, type, payload) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'config', '{"warn_g100":200}') $$,
  'P0001', null, 'config command with incomplete payload is rejected');
select throws_ok(
  $$ insert into commands (device_id, type, payload) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'dump', '{}') $$,
  'P0001', null, 'dump command without fpga_event_id is rejected');

-- ---------- 2. device functions ----------
select ok(device_auth('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', encode(extensions.digest('secret-key', 'sha256'), 'hex')),
          'device_auth accepts the right key');
select ok(not device_auth('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', encode(extensions.digest('wrong', 'sha256'), 'hex')),
          'device_auth rejects a wrong key');
select isnt((select last_seen from devices where id = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa'), null,
            'device_auth updates last_seen');

select is(
  device_ingest_event('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 3, '2026-12-08T08:30:01Z', 'A', 412, 85, 120, 2, 2, 200,
                      array[1,2,3,4], array[1,2,3,4], array[1,2,3,4], array[100,412,300,100]),
  device_ingest_event('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 3, '2026-12-08T08:30:01Z', 'A', 412, 85, 120, 2, 2, 200,
                      array[1,2,3,4], array[1,2,3,4], array[1,2,3,4], array[100,412,300,100]),
  'event upload is idempotent (same id twice)');
select is((select count(*)::int from events), 1, 'only one event row after two uploads');
select is((select array_length(force, 1) from event_samples), 4, 'waveform stored');

-- old pending command expires, fresh one is delivered
insert into commands (device_id, type, payload, created_at)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'buzzer_test', '{}', now() - interval '10 minutes');
insert into commands (device_id, type, payload)
values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'clear', null);
select is((select count(*)::int from device_claim_commands('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')), 1,
          'only the fresh command is delivered');
select is((select result from commands where type = 'buzzer_test'), 'expired', 'old command marked expired');
select is((select status from commands where type = 'clear'), 'sent', 'delivered command marked sent');
select is((select payload from commands where type = 'clear'), '{}'::jsonb, 'null payload stored as {}');
select is((select count(*)::int from device_claim_commands('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa')), 0,
          'a sent command is not delivered twice');
select is(device_complete_command('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', (select id from commands where type = 'clear'), 'done', 'OK,C'),
          'ok', 'complete command');
select is(device_complete_command('bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb', (select id from commands where type = 'clear'), 'done', 'OK,C'),
          'not_found', 'another device cannot complete this command');

-- "applied" logic: only the newest config command sets applied_at
update device_config set applied_at = null;
insert into commands (device_id, type, payload) values
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'config', '{"warn_g100":200,"acc_g100":300,"buzzer_enabled":true,"rollover_enabled":true,"freefall_enabled":true,"stream_div":10}'),
  ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'config', '{"warn_g100":250,"acc_g100":350,"buzzer_enabled":true,"rollover_enabled":true,"freefall_enabled":true,"stream_div":10}');
select is(device_complete_command('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  (select min(id) from commands where type = 'config'), 'done', 'OK,T'), 'ok', 'older config command completed');
select is((select applied_at from device_config), null, 'older config command does not set applied_at');
select is(device_complete_command('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
  (select max(id) from commands where type = 'config'), 'done', 'OK,T'), 'ok', 'newest config command completed');
select isnt((select applied_at from device_config), null, 'newest config command sets applied_at');
select is((select updated_at <= applied_at from device_config), true,
          'setting applied_at does not bump updated_at');

-- accident count view
select is((select accidents_since_clear from device_accident_count), 0,
          'accident before the last CLEAR is not counted');

-- retention
select is(delete_old_telemetry(14), 1::bigint, 'retention deletes the 20-day-old row only');

-- ---------- 3. anon (not logged in) can do nothing ----------
set local role anon;
select throws_ok($$ select * from telemetry $$, '42501', null, 'anon cannot read telemetry');
select throws_ok($$ select id from devices $$, '42501', null, 'anon cannot read devices');
select throws_ok($$ insert into commands (device_id, type) values ('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'ping') $$,
                 '42501', null, 'anon cannot insert commands');
select throws_ok($$ select device_auth('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 'x') $$,
                 '42501', null, 'anon cannot call device functions');
reset role;

-- ---------- 4. logged-in user ----------
set local role authenticated;
set local request.jwt.claims = '{"sub":"11111111-1111-1111-1111-111111111111","role":"authenticated"}';

select is((select count(*)::int from telemetry), 1, 'logged-in user reads telemetry');
select throws_ok($$ select key_hash from devices $$, '42501', null, 'logged-in user cannot read key_hash');
select throws_ok($$ update device_config set applied_at = now() $$, '42501', null,
                 'logged-in user cannot fake applied_at');
select throws_ok($$ update events set peak_g100 = 1 $$, '42501', null,
                 'logged-in user cannot change event measurements');
select lives_ok($$ select save_device_config('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa', 210, 320, true, false, true, 10) $$,
                'logged-in user saves settings (config + command)');

reset role;
select * from finish();
rollback;
