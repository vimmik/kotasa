// Payments wait for the person who got the money (lib/claim-rule.ts, confirm_settlement_claim), and
// the payment SMS (lib/messages.ts, payment_sms_logs).
import assert from "node:assert/strict";
import { test } from "node:test";
import { DAY, freshDb, group } from "./db.mjs";

const { needsConfirming } = await import("@/lib/claim-rule");
const { declinedSms, markedSms, receivedSms } = await import("@/lib/messages");
const db = await freshDb();

const claim = (g, from, to, amount, { by = from, date = DAY(0) } = {}) =>
  g.one("insert into settlement_claims (org_id, from_person, to_person, amount, paid_on, recorded_by) values ($1, $2, $3, $4, $5, $6) returning id", [
    g.org, from, to, amount, date, by,
  ]);
const confirm = async (g, id, by) =>
  (await db.query("select * from confirm_settlement_claim($1, $2, $3, $4)", [g.org, id, by, DAY(0)])).rows[0];

test("who has to confirm", () => {
  const today = "2026-12-24";
  const wait = (o) => needsConfirming({ to: "kavi", by: "mahesh", paidOn: today, today, toHasApp: true, byRecordsAny: false, ...o });
  assert.equal(wait({}), true, "payer says they paid today");
  assert.equal(wait({ paidOn: "2026-12-20" }), true, "payer says they paid earlier");
  assert.equal(wait({ byRecordsAny: true }), true, "an admin's word isn't the receiver's");
  assert.equal(wait({ by: "kavi" }), false, "the receiver recorded it");
  assert.equal(wait({ by: "kavi", paidOn: "2026-12-20" }), false, "the receiver recorded it, earlier date");
  assert.equal(wait({ toHasApp: false }), true, "a member paying a guest waits for an admin");
  assert.equal(wait({ toHasApp: false, byRecordsAny: true }), false, "an admin recording a payment to a guest today");
  assert.equal(wait({ toHasApp: false, byRecordsAny: true, paidOn: "2026-12-20" }), true, "earlier: another admin, as before");
});

test("a payment waiting to be confirmed changes no balance until it is, and then once", async () => {
  const g = await group(db);
  await g.expense(g.kavi, { [g.mahesh]: 1000 });
  const before = await g.balances();
  const id = await claim(g, g.mahesh, g.kavi, 400);
  assert.deepEqual(await g.balances(), before);

  const first = await confirm(g, id, g.kavi);
  const again = await confirm(g, id, g.kavi);
  assert.equal(first.status, "confirmed");
  assert.equal(again.settlement_id, first.settlement_id);
  assert.deepEqual(await g.balances(), [{ debtor: g.mahesh, creditor: g.kavi, amount: 600 }]);
});

test("merging two member rows keeps a payment that is still waiting", async () => {
  const g = await group(db);
  const waiting = await claim(g, g.vishwa, g.kavi, 250);
  const toSelf = await claim(g, g.vishwa, g.mahesh, 10);
  await db.query("insert into payment_sms_logs (org_id, person_id, by_person, kind, ref_id, phone, message, status) values ($1, $2, $3, 'marked', $4, '94770000000', 'x', 'sent')", [
    g.org, g.kavi, g.vishwa, waiting,
  ]);
  await db.query("select merge_members($1, $2, $3)", [g.org, g.vishwa, g.mahesh]);
  const { rows } = await db.query("select id, from_person, recorded_by, status from settlement_claims where org_id = $1", [g.org]);
  assert.deepEqual(rows, [{ id: waiting, from_person: g.mahesh, recorded_by: g.mahesh, status: "pending" }]);
  assert.ok(toSelf);
  assert.equal(await g.one("select by_person from payment_sms_logs where org_id = $1", [g.org]), g.mahesh);
});

test("one SMS per payment and person, counted in /ops, closed to browsers", async () => {
  const g = await group(db);
  const ref = crypto.randomUUID();
  const log = (kind, person) =>
    db.query("insert into payment_sms_logs (org_id, person_id, kind, ref_id, phone, message, status) values ($1, $2, $3, $4, '94770000000', 'x', 'sent')", [g.org, person, kind, ref]);
  await log("marked", g.kavi);
  await log("received", g.mahesh);
  await log("declined", g.mahesh);
  await assert.rejects(log("marked", g.kavi), /payment_sms_logs_once_idx/);
  await assert.rejects(log("other", g.kavi), /payment_sms_logs_kind_check/);
  assert.equal(await g.one("select sms_this_month from ops_group_usage(now() - interval '1 hour') where org_id = $1", [g.org]), 3);
  assert.equal(await g.one("select has_table_privilege('authenticated', 'payment_sms_logs', 'select')"), false);
  assert.equal(await g.one("select relrowsecurity from pg_class where relname = 'payment_sms_logs'"), true);
  assert.equal(await g.one("select payment_sms from org_settings where org_id = $1", [g.org]), true);
});

test("what the SMS say, in one part each", () => {
  const link = " https://kotasa.vimmik.com/g/office";
  const base = { app: "Kotasa", group: "Office", payer: "Mahesh Perera", by: "Mahesh Perera", byIsPayer: true, amount: 1200 };
  const texts = [
    markedSms({ ...base, waits: "me" }) + link,
    markedSms({ ...base, by: "Kavi D", byIsPayer: false, day: "Mon 21 Dec", waits: "me" }) + link,
    markedSms({ ...base, waits: "admin" }),
    markedSms({ ...base, waits: "no" }),
    receivedSms({ app: "Kotasa", group: "Office", receiver: "Kavi D", amount: 1200, open: 0 }) + link,
    receivedSms({ app: "Kotasa", group: "Office", receiver: "Kavi D", amount: 1200, open: 300.5 }) + link,
    receivedSms({ app: "Kotasa", group: "Office", receiver: "Kavi D", amount: 1200, open: -50 }) + link,
    declinedSms({ app: "Kotasa", group: "Office", receiver: "Kavi D", by: "Kavi D", byIsReceiver: true, amount: 1200 }) + link,
    declinedSms({ app: "Kotasa", group: "Office", receiver: "Mahima G", by: "Kavi D", byIsReceiver: false, amount: 1200, day: "Mon 21 Dec" }),
  ];
  for (const t of texts) {
    assert.match(t, /^[\x20-\x7E]+$/);
    assert.ok(t.length <= 160, `${t.length}: ${t}`);
  }
  assert.match(texts[0], /^Kotasa: Mahesh says they paid you Rs\.\s?1,200(\.00)? \(Office\)\. Got it\? Confirm here: https/);
  assert.match(texts[1], /Kavi says Mahesh paid you .* on Mon 21 Dec/);
  assert.match(texts[4], /You're settled with Kavi\./);
  assert.match(texts[5], /You still owe Kavi Rs\.\s?300\.50\./);
  assert.match(texts[7], /Kavi says they didn't get your Rs\.\s?1,200(\.00)? \(Office\), so it isn't counted\. Talk to Kavi\./);
  assert.match(texts[8], /Kavi says Mahima didn't get your .* from Mon 21 Dec/);
  assert.match(texts[6], /Kavi now owes you Rs\.\s?50\b/);
});
