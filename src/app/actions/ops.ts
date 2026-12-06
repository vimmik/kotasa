"use server";

import { refresh } from "next/cache";
import {
  createAnnouncement,
  decideTopup,
  endAnnouncement,
  giveCredits,
  opsAdmin,
  savePlatformSettings,
  setPrepaid,
} from "@/lib/ops";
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
