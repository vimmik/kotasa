// Notifications (lib/push-rule.ts), the greeting SMS (lib/greeting.ts), the New Year dates, and
// their tables (20261228000000).
import assert from "node:assert/strict";
import { test } from "node:test";
import { freshDb, group } from "./db.mjs";

const { pushBody, readSubscription } = await import("@/lib/push-rule");
const { greetingAudience, NEW_YEAR, renderGreeting } = await import("@/lib/greeting");
const { smsParts } = await import("@/lib/sms-parts");
const { isNewYearSeason } = await import("@/lib/season");
const { markedSms } = await import("@/lib/messages");
const db = await freshDb();

test("only real push services are accepted", () => {
  const keys = { p256dh: "B".repeat(87), auth: "a".repeat(22) };
  const ok = (endpoint) => !!readSubscription({ endpoint, keys });
  assert.ok(ok("https://fcm.googleapis.com/fcm/send/abc"));
  assert.ok(ok("https://web.push.apple.com/abc"));
  assert.ok(ok("https://updates.push.services.mozilla.com/wpush/v2/abc"));
  assert.ok(ok("https://wns2-pn1p.notify.windows.com/w/?token=abc"));
  for (const bad of ["http://fcm.googleapis.com/x", "https://localhost/x", "https://fcm.googleapis.com.evil.com/x", "https://evilpush.apple.com/x",
    "https://169.254.169.254/x", "https://fcm.googleapis.com:8443/x", "https://u@fcm.googleapis.com/x", "nope", null])
    assert.equal(ok(bad), false, String(bad));
  assert.equal(readSubscription({ endpoint: "https://web.push.apple.com/a" }), null);
  assert.equal(readSubscription(null), null);
});

test("a payment notification reads well without the link", () => {
  const sms = markedSms({ app: "Kotasa", group: "Office", payer: "Mahesh P", by: "Mahesh P", byIsPayer: true, amount: 1200, waits: "me" });
  assert.match(pushBody(sms, "Kotasa"), /^Mahesh says they paid you .*Got it\? Tap to confirm\.$/);
});

test("the New Year SMS is one part, with and without a name", () => {
  const link = "https://kotasa.vimmik.com";
  const named = renderGreeting(NEW_YEAR.message, { name: "Kavishka Dinajara", link });
  assert.match(named, /^Happy New Year 2027, Kavishka! /);
  assert.ok(named.endsWith(link));
  assert.equal(smsParts(named), 1, `${named.length}`);
  for (const name of [null, "කවිෂ්ක", "Wickramasinghearachchige"]) {
    const t = renderGreeting(NEW_YEAR.message, { name, link });
    assert.equal(smsParts(t), 1, t);
    assert.doesNotMatch(t, /[{}]/);
  }
  assert.match(renderGreeting(NEW_YEAR.message, { name: null, link }), /^Happy New Year 2027! /);
});

test("one greeting per number, none to bad numbers or people who opted out", () => {
  const list = greetingAudience(
    [{ phone: "94771234567", name: "Kavi" }, { phone: "94771234567", name: "Kavi (office)" }, { phone: null, name: "x" },
      { phone: "0771", name: "x" }, { phone: "94770000000", name: "out" }, { phone: "94712345678", name: "Mahesh" }],
    new Set(["94770000000"]),
  );
  assert.deepEqual(list, [{ phone: "94771234567", name: "Kavi" }, { phone: "94712345678", name: "Mahesh" }]);
});

test("decorations run from 1 to 5 January", () => {
  assert.deepEqual(["2026-12-31", "2027-01-01", "2027-01-05", "2027-01-06"].map((d) => isNewYearSeason(d)), [false, true, true, false]);
});

test("one greeting waiting at a time, one row per number", async () => {
  const add = () => db.query("insert into sms_campaigns (name, message, send_at) values ('NY', 'x', now()) returning id");
  const id = (await add()).rows[0].id;
  await assert.rejects(add(), /sms_campaigns_one_waiting_idx/);
  const msg = () => db.query("insert into sms_campaign_messages (campaign_id, phone, message) values ($1, '94771234567', 'x')", [id]);
  await msg();
  await assert.rejects(msg(), /duplicate key/);
  await db.query("update sms_campaigns set status = 'done' where id = $1", [id]);
  await add();
});

test("notifications: logged without a number, not counted as SMS, one per person and period, closed to browsers", async () => {
  const g = await group(db);
  await db.query("insert into payment_sms_logs (org_id, person_id, kind, ref_id, message, status) values ($1, $2, 'marked', gen_random_uuid(), 'x', 'pushed')", [g.org, g.kavi]);
  assert.equal(await g.one("select sms_this_month from ops_group_usage(now() - interval '1 hour') where org_id = $1", [g.org]), 0);
  const log = () => db.query("insert into push_logs (org_id, person_id, key) values ($1, $2, 'balance:2026-12-28')", [g.org, g.kavi]);
  await log();
  await assert.rejects(log(), /push_logs_once_idx/);
  for (const t of ["push_subscriptions", "push_logs", "sms_campaigns", "sms_campaign_messages", "sms_greeting_optouts"]) {
    assert.equal(await g.one(`select has_table_privilege('authenticated', '${t}', 'select')`), false, t);
    assert.equal(await g.one("select relrowsecurity from pg_class where relname = $1", [t]), true, t);
  }
  await db.query("select merge_members($1, $2, $3)", [g.org, g.vishwa, g.mahesh]);
});
