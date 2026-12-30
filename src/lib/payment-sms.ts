import "server-only";
// Payment SMS (Kavi, 2026-12-24): when someone marks a payment as paid, the person who got the money
// gets an SMS; when it is marked as received or not received, the person who paid gets one. Whoever did it never gets
// one about their own tap. People with the app who turned notifications on get a notification instead
// of the SMS (Kavi, 2026-12-28), whatever the group's SMS settings; the SMS is for everyone else, and for
// when no notification could be delivered. No SMS fee. Counted in the group's monthly limit, credits when prepaid.
// Best effort, called from after(): the payment itself never waits for, or fails with, an SMS.
import { appUrl, BRAND } from "@/lib/brand";
import { getPairs } from "@/lib/ledger";
import { declinedSms, markedSms, receivedSms } from "@/lib/messages";
import { orgDb } from "@/lib/org-db";
import { pushKey, pushTo } from "@/lib/push";
import { pushBody } from "@/lib/push-rule";
import { sendSms, sentThisMonth, SMS_MAX_CHARS, smsParts, type SmsGroup } from "@/lib/sms";
import { chargeSms, giveBackCredits } from "@/lib/sms-credits";
import { fmtDay, todayColombo } from "@/lib/time";
import type { Member, OrgSettings } from "@/lib/types";

/** Most payment SMS one person's taps can send the same person in 24 hours (record, cancel, record…). */
const MAX_PER_PAIR = 6;

/** Does this group send them? Missing column (before the migration) = no. */
export const paymentSmsOn = (s: OrgSettings) => s.sms_enabled && s.payment_sms === true;

type Payment = {
  /** the waiting payment's id, or the saved payment's */
  ref: string;
  from: string;
  to: string;
  amount: number;
  paidOn: string;
  /** who marked or confirmed it */
  by: string;
};
type Person = Pick<Member, "id" | "full_name" | "phone" | "profile_id" | "status" | "view_token">;

/** Marked as paid: tell the person who got the money. `waits` = it only counts once confirmed. */
export async function textReceiver(g: SmsGroup, p: Payment & { waits: boolean }) {
  if (nobodyToTell(g) || p.by === p.to) return;
  const people = await getPeople(g, p);
  const to = people.get(p.to);
  const payer = people.get(p.from);
  const by = people.get(p.by);
  if (!to || !payer || !by) return;
  const text = markedSms({
    app: BRAND.name,
    group: g.org.name,
    payer: payer.full_name,
    by: by.full_name,
    byIsPayer: p.by === p.from,
    amount: p.amount,
    day: p.paidOn < todayColombo() ? fmtDay(p.paidOn) : undefined,
    waits: !p.waits ? "no" : hasApp(to) ? "me" : "admin",
  });
  // The link is where they confirm, so it always goes with that one.
  await send(g, "marked", p, to, text, p.waits && hasApp(to) ? `${text} ${linkFor(g, to)}` : withLink(text, linkFor(g, to)));
}

/** Marked as received (or recorded by the person who got it): tell the person who paid. */
export async function textPayer(g: SmsGroup, p: Payment) {
  if (nobodyToTell(g) || p.by === p.from) return;
  const [people, pairs] = await Promise.all([getPeople(g, p), getPairs(g.org.id)]);
  const payer = people.get(p.from);
  const to = people.get(p.to);
  if (!payer || !to) return;
  const owes = (a: string, b: string) => pairs.find((x) => x.debtor === a && x.creditor === b)?.amount ?? 0;
  const open = owes(p.from, p.to) - owes(p.to, p.from);
  const text = receivedSms({ app: BRAND.name, group: g.org.name, receiver: to.full_name, amount: p.amount, open });
  await send(g, "received", p, payer, text, withLink(text, linkFor(g, payer)));
}

/** Marked as not received: tell the person who said they paid, so they can sort it out. */
export async function textDeclined(g: SmsGroup, p: Payment) {
  if (nobodyToTell(g) || p.by === p.from) return;
  const people = await getPeople(g, p);
  const payer = people.get(p.from);
  const to = people.get(p.to);
  const by = people.get(p.by);
  if (!payer || !to || !by) return;
  const text = declinedSms({
    app: BRAND.name,
    group: g.org.name,
    receiver: to.full_name,
    by: by.full_name,
    byIsReceiver: p.by === p.to,
    amount: p.amount,
    day: p.paidOn < todayColombo() ? fmtDay(p.paidOn) : undefined,
  });
  await send(g, "declined", p, payer, text, withLink(text, linkFor(g, payer)));
}

/** Group SMS off and notifications not set up: skip the lookups. */
const nobodyToTell = (g: SmsGroup) => !paymentSmsOn(g.settings) && !pushKey();

const hasApp = (m: Person) => !!m.profile_id && m.status === "active";

/** The group's Home for people with the app, their own bill for everyone else. */
const linkFor = (g: SmsGroup, m: Person) => `${appUrl()}${hasApp(m) ? `/g/${g.org.slug}` : `/b/${m.view_token}`}`;

/** Add a link that is only nice to have, unless it would make the SMS cost more. */
const withLink = (text: string, link: string) => (smsParts(`${text} ${link}`) > smsParts(text) ? text : `${text} ${link}`);

async function getPeople(g: SmsGroup, p: Payment) {
  const { data } = await orgDb(g.org.id)
    .select("members", "id, full_name, phone, profile_id, status, view_token")
    .in("id", [p.from, p.to, p.by]);
  return new Map(((data ?? []) as Person[]).map((m) => [m.id, m]));
}

const TITLES = { marked: "Payment to you", received: "Payment received", declined: "Payment not received" };

/** `text` is the message without a link (the notification opens the page itself), `message` the SMS. */
async function send(g: SmsGroup, kind: keyof typeof TITLES, p: Payment, to: Person, text: string, message: string) {
  const canSms = paymentSmsOn(g.settings) && !!to.phone && message.length <= SMS_MAX_CHARS;
  const canPush = !!pushKey() && hasApp(to);
  if (!canSms && !canPush) return;
  const { org, settings } = g;
  const db = orgDb(org.id);
  const { count } = await db
    .select("payment_sms_logs", "id", { count: "exact", head: true })
    .eq("person_id", to.id)
    .eq("by_person", p.by)
    .gte("created_at", new Date(Date.now() - 86400_000).toISOString());
  if ((count ?? 0) >= MAX_PER_PAIR) return;

  // Saved first: the unique index lets one request through, so nobody gets the same SMS twice.
  const { data, error } = await db
    .insert("payment_sms_logs", { person_id: to.id, by_person: p.by, kind, ref_id: p.ref, phone: to.phone, message, status: "sending" })
    .select("id")
    .single();
  if (error) return;
  const done = (status: "pushed" | "sent" | "failed" | "skipped", response: string) =>
    db.update("payment_sms_logs", { status, provider_response: response }).eq("id", (data as { id: string }).id);

  const pushed =
    canPush &&
    (await pushTo(to.profile_id, {
      title: `${TITLES[kind]} · ${org.name}`,
      body: pushBody(text, BRAND.name),
      url: `/g/${org.slug}`,
      tag: `${kind}:${p.ref}`,
    }));
  if (pushed) return done("pushed", "Sent as a notification");
  // No device to notify, or none that works any more: the SMS, as for everyone else.
  if (!canSms || !to.phone) return db.delete("payment_sms_logs").eq("id", (data as { id: string }).id);

  if ((await sentThisMonth(org.id)) >= settings.sms_monthly_cap) return done("skipped", "The monthly SMS limit is reached");
  const charge = await chargeSms(org, settings, smsParts(message), "Payment SMS");
  if (!charge.ok) return done("skipped", "No SMS credits left");
  const res = await sendSms(to.phone, message);
  if (!res.ok && charge.taken) await giveBackCredits(org.id, charge.taken, "Payment SMS failed");
  return done(res.ok ? "sent" : "failed", res.response);
}
