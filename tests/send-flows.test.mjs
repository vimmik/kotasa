// Who gets an SMS and who gets a notification, end to end through the app's own code (fake-app.mjs).
import assert from "node:assert/strict";
import { beforeEach, test } from "node:test";
import { freshDb, group } from "./db.mjs";
import { fakeApp } from "./fake-app.mjs";

const db = await freshDb();
let out = fakeApp(db);
const { textPayer, textReceiver } = await import("@/lib/payment-sms");
const { sendWeeklySms } = await import("@/lib/sms");
const { sendReportSms } = await import("@/lib/report-sms");
const { runDueCampaign } = await import("@/lib/campaigns");
const { todayColombo, weekStart } = await import("@/lib/time");
beforeEach(() => (out = fakeApp(db)));

let phones = 0;
/** A group with SMS on; Kavi and Mahesh have the app, Mahesh has notifications on; Pramila is a guest. */
async function office({ sms = true } = {}) {
  const g = await group(db);
  await db.query("update org_settings set sms_enabled = $2, sms_fee = 5, collector_id = $3, sms_monthly_cap = 100 where org_id = $1", [g.org, sms, g.kavi]);
  const maheshP = await g.one("insert into profiles (full_name) values ('Mahesh') returning id");
  await db.query("update members set profile_id = $2 where id = $1", [g.mahesh, maheshP]);
  const phone = {};
  for (const m of ["kavi", "mahesh", "pramila"]) {
    phone[m] = `9477${String(++phones).padStart(7, "0")}`;
    await db.query("update members set phone = $2 where id = $1", [g[m], phone[m]]);
  }
  await db.query("insert into push_subscriptions (profile_id, endpoint, p256dh, auth) values ($1, $2, 'k', 'a')", [maheshP, `https://fcm.googleapis.com/${g.org}`]);
  const org = (await db.query("select * from orgs where id = $1", [g.org])).rows[0];
  const settings = (await db.query("select * from org_settings where org_id = $1", [g.org])).rows[0];
  return { ...g, phone, maheshP, ctx: { org, settings } };
}
const payment = (from, to, by) => ({ ref: crypto.randomUUID(), from, to, amount: 400, paidOn: todayColombo(), by });
const logs = async (g) => (await db.query("select status from payment_sms_logs where org_id = $1", [g.org])).rows.map((r) => r.status);

test("payment: a notification instead of the SMS for someone who has them on", async () => {
  const g = await office();
  const p = payment(g.kavi, g.mahesh, g.kavi);
  await textReceiver(g.ctx, { ...p, waits: true });
  await textReceiver(g.ctx, { ...p, waits: true }); // the same one again: nothing
  assert.equal(out.sms.length, 0);
  assert.equal(out.pushes.length, 1);
  assert.match(out.pushes[0].title, /^Payment to you/);
  assert.match(out.pushes[0].body, /Tap to confirm\.$/);
  assert.equal(out.pushes[0].url, `/g/${g.ctx.org.slug}`);
  assert.deepEqual(await logs(g), ["pushed"]);
});

test("payment: the SMS for everyone else (app without notifications, guest)", async () => {
  const g = await office();
  await textReceiver(g.ctx, { ...payment(g.mahesh, g.kavi, g.mahesh), waits: true });
  await textPayer(g.ctx, payment(g.pramila, g.kavi, g.kavi));
  assert.deepEqual(out.sms.map((s) => s.to), [g.phone.kavi, g.phone.pramila]);
  assert.equal(out.pushes.length, 0);
});

test("payment: a dead device is forgotten and the SMS goes out", async () => {
  const g = await office();
  out.pushStatus = 410;
  await textReceiver(g.ctx, { ...payment(g.kavi, g.mahesh, g.kavi), waits: true });
  assert.deepEqual(out.sms.map((s) => s.to), [g.phone.mahesh]);
  assert.deepEqual(await logs(g), ["sent"]);
  assert.equal(await g.one("select count(*)::int from push_subscriptions where profile_id = $1", [g.maheshP]), 0);
});

test("payment: a group with SMS off still notifies, and never texts", async () => {
  const g = await office({ sms: false });
  await textReceiver(g.ctx, { ...payment(g.kavi, g.mahesh, g.kavi), waits: true });
  await textPayer(g.ctx, payment(g.pramila, g.kavi, g.kavi));
  assert.equal(out.pushes.length, 1);
  assert.equal(out.sms.length, 0);
  assert.deepEqual(await logs(g), ["pushed"]);
});

test("payment: without notification keys everything is as before", async () => {
  const g = await office();
  delete process.env.VAPID_PRIVATE_KEY;
  await textReceiver(g.ctx, { ...payment(g.kavi, g.mahesh, g.kavi), waits: true });
  assert.equal(out.sms.length, 1);
  assert.equal(out.pushes.length, 0);
});

test("weekly: SMS and notification, once, however often the cron runs", async () => {
  const g = await office();
  await g.expense(g.kavi, { [g.mahesh]: 1000, [g.pramila]: 500 });
  const run = () => sendWeeklySms({ weekStart: weekStart(todayColombo()), group: g.ctx, trigger: "schedule" });
  const s = await run();
  assert.equal(s.sent, 2);
  assert.equal(s.pushed, 1);
  assert.deepEqual(out.sms.map((x) => x.to).sort(), [g.phone.mahesh, g.phone.pramila].sort());
  assert.match(out.pushes[0].title, /you owe Rs\.1,000$/);
  assert.match(out.pushes[0].body, /^Rs\.1,000 to Kavi \+ Rs\.5 SMS fee$/);
  await run();
  assert.equal(out.sms.length, 2);
  assert.equal(out.pushes.length, 1);
});

test("weekly: no number, or a failing SMS, still means one notification", async () => {
  const g = await office();
  await g.expense(g.kavi, { [g.mahesh]: 1000 });
  out.smsOk = false;
  const run = () => sendWeeklySms({ weekStart: weekStart(todayColombo()), group: g.ctx, trigger: "schedule" });
  await run();
  await db.query("update members set phone = null where id = $1", [g.mahesh]);
  await run();
  assert.equal(out.pushes.length, 1);
  assert.equal(out.pushes[0].body, "Rs.1,000 to Kavi");
});

test("reports: SMS and notification, once", async () => {
  const g = await office();
  await g.expense(g.kavi, { [g.mahesh]: 1000 });
  for (const kind of ["weekly", "monthly"]) {
    const run = () => sendReportSms({ group: g.ctx, kind, date: todayColombo(), trigger: "schedule" });
    await run();
    await run();
  }
  assert.equal(out.sms.filter((s) => s.to === g.phone.mahesh).length, 2);
  assert.equal(out.pushes.length, 2);
  assert.match(out.pushes[0].url, /\/report\?week=/);
});

test("greeting: everyone once, even with two runs at the same time, and never before its time", async () => {
  await db.query("update members set phone = null");
  const g = await office();
  await db.query("update members set status = 'inactive' where id = $1", [g.pramila]);
  await db.query("update profiles set phone = $2 where id = $1", [g.maheshP, g.phone.mahesh]); // account and member: one SMS
  for (let i = 0; i < 12; i++)
    await db.query("insert into members (org_id, full_name, role_key, phone) values ($1, 'Guest', 'member', $2)", [g.org, `94711${String(i).padStart(6, "0")}`]);
  await db.query("insert into sms_greeting_optouts values ('94711000000')");
  const { rows } = await db.query("insert into sms_campaigns (name, message, send_at) values ('NY', 'Hi {name}! {link}', now() + interval '1 day') returning id");
  const far = Date.now() + 60_000;
  assert.equal(await runDueCampaign(far), null);
  await db.query("update sms_campaigns set send_at = now() - interval '1 minute' where id = $1", [rows[0].id]);

  await runDueCampaign(0); // no time left: queued, nothing sent
  assert.equal(out.sms.length, 0);
  await Promise.all([runDueCampaign(far), runDueCampaign(far)]);
  await runDueCampaign(far);
  const to = out.sms.map((s) => s.to);
  assert.equal(new Set(to).size, to.length);
  assert.equal(to.length, 13); // Kavi, Mahesh and 11 guests
  assert.ok(!to.includes("94711000000") && !to.includes(g.phone.pramila));
  assert.ok(out.sms.some((s) => s.message === "Hi Mahesh! https://kotasa.example"));
  assert.equal(await g.one("select status from sms_campaigns where id = $1", [rows[0].id]), "done");
  assert.equal(await g.one("select count(*)::int from sms_logs where org_id = $1", [g.org]), 0);
});
