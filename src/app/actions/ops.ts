"use server";

import { refresh } from "next/cache";
import {
  addGreetingOptout,
  cancelCampaign,
  createAnnouncement,
  decideTopup,
  endAnnouncement,
  giveCredits,
  opsAdmin,
  savePlatformSettings,
  scheduleCampaign,
  setPrepaid,
} from "@/lib/ops";
import { appUrl } from "@/lib/brand";
import { renderGreeting } from "@/lib/greeting";
import { normalizePhone } from "@/lib/phone";
import { sendSms } from "@/lib/sms";
import { linkKind } from "@/lib/announcements";
import type { ActionState } from "@/lib/types";

// /ops actions. Each one checks the platform admin again: a hidden field never decides who may.

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const UUID = /^[0-9a-f-]{36}$/;
const NOT_ALLOWED: ActionState = { error: "Only the Kotasa admin can do that" };

const done = (r: { error?: string }, message: string): ActionState => {
  if (r.error) return { error: r.error };
  refresh();
  return { ok: true, message };
};

export async function decideTopupAction(_: ActionState, f: FormData): Promise<ActionState> {
  const admin = await opsAdmin();
  if (!admin) return NOT_ALLOWED;
  const id = str(f, "id");
  const decision = str(f, "decision");
  const note = str(f, "note");
  if (!UUID.test(id)) return { error: "That request doesn't exist" };
  if (decision !== "approve" && decision !== "decline") return { error: "Pick add or not received" };
  if (note.length > 200) return { error: "Keep the note under 200 characters" };
  const approve = decision === "approve";
  return done(await decideTopup(admin, id, approve, note), approve ? "Credits added" : "Marked as not received");
}

export async function giveCreditsAction(_: ActionState, f: FormData): Promise<ActionState> {
  const admin = await opsAdmin();
  if (!admin) return NOT_ALLOWED;
  const org = str(f, "org_id");
  const credits = Number(str(f, "credits"));
  const note = str(f, "note");
  if (!UUID.test(org)) return { error: "That group doesn't exist" };
  if (!Number.isInteger(credits) || credits === 0 || Math.abs(credits) > 100000)
    return { error: "Enter a whole number of credits (a minus number takes them back)" };
  if (!note) return { error: "Add a note saying why, for the log" };
  if (note.length > 200) return { error: "Keep the note under 200 characters" };
  return done(await giveCredits(admin, org, credits, note), credits > 0 ? `${credits} credits added` : `${-credits} credits taken back`);
}

export async function setPrepaidAction(_: ActionState, f: FormData): Promise<ActionState> {
  const admin = await opsAdmin();
  if (!admin) return NOT_ALLOWED;
  const org = str(f, "org_id");
  if (!UUID.test(org)) return { error: "That group doesn't exist" };
  const prepaid = str(f, "prepaid") === "on";
  return done(await setPrepaid(admin, org, prepaid), prepaid ? "SMS now needs credits" : "SMS is free for this group");
}

export async function savePlatformSettingsAction(_: ActionState, f: FormData): Promise<ActionState> {
  const admin = await opsAdmin();
  if (!admin) return NOT_ALLOWED;
  const priceText = str(f, "sms_credit_price");
  const price = priceText ? Number(priceText) : null;
  if (price !== null && (!Number.isFinite(price) || price <= 0 || price > 1000))
    return { error: "Price per credit must be more than 0 (or empty to stop sales)" };
  const pay = str(f, "pay_details");
  if (pay.length > 300) return { error: "Keep the bank details under 300 characters" };
  return done(await savePlatformSettings(admin, price === null ? null : Math.round(price * 100) / 100, pay || null), "Saved");
}

export async function createAnnouncementAction(_: ActionState, f: FormData): Promise<ActionState> {
  const admin = await opsAdmin();
  if (!admin) return NOT_ALLOWED;
  const title = str(f, "title");
  const body = str(f, "body");
  const link = str(f, "link");
  const days = str(f, "days");
  if (!title || title.length > 120) return { error: "Give the update a title (up to 120 characters)" };
  if (body.length > 600) return { error: "Keep the text under 600 characters" };
  if (link && (link.length > 300 || !linkKind(link)))
    return { error: "A link starts with https:// or / (a page in Kotasa)" };
  const n = days ? Number(days) : null;
  if (n !== null && (!Number.isInteger(n) || n < 1 || n > 365)) return { error: "Show it for 1 to 365 days, or leave it empty" };
  const endsAt = n ? new Date(Date.now() + n * 86_400_000).toISOString() : null;
  return done(
    await createAnnouncement(admin, { title, body: body || null, link: link || null, ends_at: endsAt }),
    "Posted. Everyone sees it the next time they open Kotasa.",
  );
}

export async function endAnnouncementAction(_: ActionState, f: FormData): Promise<ActionState> {
  const admin = await opsAdmin();
  if (!admin) return NOT_ALLOWED;
  const id = str(f, "id");
  if (!UUID.test(id)) return { error: "That update doesn't exist" };
  return done(await endAnnouncement(admin, id), "Ended");
}

// ---------------- Greeting SMS ----------------

const readGreeting = (f: FormData): { message: string } | { error: string } => {
  const message = str(f, "message").replace(/\r\n/g, "\n");
  if (!message) return { error: "Write the message" };
  if (message.length > 400) return { error: "Keep the message under 400 characters" };
  return { message };
};

/** The greeting to the platform admin's own number only, exactly as people will get it. */
export async function testGreetingAction(_: ActionState, f: FormData): Promise<ActionState> {
  const admin = await opsAdmin();
  if (!admin) return NOT_ALLOWED;
  const g = readGreeting(f);
  if ("error" in g) return g;
  if (!admin.phone) return { error: "Your account has no mobile number. Add one in Me › Settings first." };
  const res = await sendSms(admin.phone, renderGreeting(g.message, { name: admin.full_name, link: appUrl() }));
  return res.ok ? { ok: true, message: "Test sent to your number" } : { error: `The SMS provider said no: ${res.response}` };
}

export async function scheduleGreetingAction(_: ActionState, f: FormData): Promise<ActionState> {
  const admin = await opsAdmin();
  if (!admin) return NOT_ALLOWED;
  const g = readGreeting(f);
  if ("error" in g) return g;
  const name = str(f, "name");
  if (!name || name.length > 60) return { error: "Give the greeting a name (up to 60 characters)" };
  const at = str(f, "send_at");
  const when = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(at) ? Date.parse(`${at}:00+05:30`) : NaN;
  if (Number.isNaN(when)) return { error: "Pick a date and time" };
  if (when < Date.now() - 3600_000) return { error: "That time has passed. Pick a later one." };
  const r = await scheduleCampaign(admin, { name, message: g.message, send_at: new Date(when).toISOString() });
  return done(r, "Scheduled. It goes out by itself at that time.");
}

export async function cancelGreetingAction(_: ActionState, f: FormData): Promise<ActionState> {
  const admin = await opsAdmin();
  if (!admin) return NOT_ALLOWED;
  const id = str(f, "id");
  if (!UUID.test(id)) return { error: "That greeting doesn't exist" };
  return done(await cancelCampaign(admin, id), "Cancelled");
}

export async function greetingOptoutAction(_: ActionState, f: FormData): Promise<ActionState> {
  const admin = await opsAdmin();
  if (!admin) return NOT_ALLOWED;
  const phone = normalizePhone(str(f, "phone"));
  if (!phone) return { error: "Enter a mobile number like 0771234567" };
  return done(await addGreetingOptout(admin, phone), "Saved. That number gets no more greetings.");
}
