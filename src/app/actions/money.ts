"use server";

import { refresh } from "next/cache";
import { redirect, RedirectType } from "next/navigation";
import { after } from "next/server";
import { can, requireMemberFromForm } from "@/lib/auth";
import { needsConfirming } from "@/lib/claim-rule";
import { canDecide, closeClaim, confirmClaim, createClaim, getClaim } from "@/lib/claims";
import { closedThrough } from "@/lib/closing";
import { listMembers, saveSettlement } from "@/lib/ledger";
import { orgDb } from "@/lib/org-db";
import { textDeclined, textPayer, textReceiver } from "@/lib/payment-sms";
import { canDeletePayment, changePayment, findSimilarPayment, getPayment } from "@/lib/payments";
import { fmtDay, isValidDate, todayColombo } from "@/lib/time";
import { round2, rs, type ActionState } from "@/lib/types";

const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
const UUID = /^[0-9a-f-]{36}$/;

// ---------------- Settle up ----------------

export async function recordSettlement(_: ActionState, f: FormData): Promise<ActionState> {
  const ctx = await requireMemberFromForm(f);
  const me = ctx.member.id;
  const from = str(f, "from_person");
  const to = str(f, "to_person");
  const amount = round2(Number(str(f, "amount")));
  const paidOn = str(f, "paid_on") || todayColombo();
  const note = str(f, "note") || null;
  if (!UUID.test(from) || !UUID.test(to) || from === to) return { error: "Pick who paid whom" };
  if (!(amount > 0)) return { error: "Enter the amount" };
  if (!isValidDate(paidOn)) return { error: "Pick a date" };
  if (!can(ctx, "settle.record_any") && me !== from && me !== to)
    return { error: "You can only record payments you made or received" };

  const db = orgDb(ctx.org.id);
  const { data: found } = await db.select("members", "id, full_name, profile_id, status").in("id", [from, to]).neq("status", "pending");
  const people = (found ?? []) as { id: string; full_name: string; profile_id: string | null; status: string }[];
  if (people.length !== 2) return { error: "Both people must be in this group" };
  const key = str(f, "client_key");
  const allowDuplicate = f.get("allow_duplicate") === "on";
  /** The same payment was recorded in the last 24 hours: ask before saving another one. */
  const similar = (createdAt?: string): ActionState => {
    const name = (id: string) => people.find((p) => p.id === id)?.full_name.split(" ")[0] ?? "?";
    return { confirm: "duplicate", message: `${name(from)} paid ${name(to)} ${rs(amount)}, recorded ${ago(createdAt)}.` };
  };

  // Recorded by anyone but the person who got the money: it waits for them to confirm it
  // (lib/claims.ts), so nobody's debt goes away on the payer's word alone.
  const receiver = people.find((p) => p.id === to)!;
  const toHasApp = !!receiver.profile_id && receiver.status === "active";
  if (needsConfirming({ to, by: me, paidOn, today: todayColombo(), toHasApp, byRecordsAny: can(ctx, "settle.record_any") })) {
    const same = allowDuplicate ? null : await findSimilarPayment(ctx.org.id, { from, to, amount });
    if (same) return similar(same.createdAt);
    const claimed = await createClaim(ctx.org.id, { from, to, amount, paidOn, note, by: me, key: UUID.test(key) ? key : null });
    if (claimed.error) return { error: claimed.error };
    const ref = claimed.id;
    if (ref) after(() => textReceiver(ctx, { ref, from, to, amount, paidOn, by: me, waits: true }));
    refresh();
    redirect(`${ctx.base}?claimed=${to}&amt=${amount}`, RedirectType.replace);
  }

  // A date the books are closed for: save it today and keep the real date in its label.
  const through = await closedThrough(ctx.org.id);
  const closed = !!through && paidOn <= through;

  const saved = await saveSettlement(ctx.org.id, {
    from,
    to,
    amount,
    paidOn: closed ? todayColombo() : paidOn,
    note: closed ? `${note ?? "Payment"} · paid ${longDay(paidOn)}` : note,
    by: me,
    key: UUID.test(key) ? key : null,
    allowDuplicate,
  });
  if (saved.error !== undefined) return { error: saved.error };
  if (saved.status === "duplicate") return similar(saved.createdAt);
  if (saved.status === "deleted")
    return { error: "This payment was recorded and then deleted. Refresh the page to record a new one, or restore it on Payments." };
  const ref = saved.status === "saved" ? saved.id : undefined;
  if (ref) {
    const payment = { ref, from, to, amount, paidOn, by: me };
    after(() => Promise.all([textPayer(ctx, payment), textReceiver(ctx, { ...payment, waits: false })]));
  }
  // "exists": this same form was already saved (a second tap), so just show the result.
  // refresh() drops cached pages (Back would show the old balance); replace takes the filled-in
  // form out of history, so Back can't land on it and send the payment again.
  refresh();
  // When I paid someone, Home offers a "Tell them" message.
  redirect(`${ctx.base}?settled=1${me === from ? `&paid=${to}&amt=${amount}` : ""}`, RedirectType.replace);
}

/** "just now", "12 min ago", "3 h ago" */
function ago(ts?: string) {
  const mins = ts ? Math.round((Date.now() - Date.parse(ts)) / 60000) : 0;
  return mins < 1 ? "just now" : mins < 60 ? `${mins} min ago` : `${Math.round(mins / 60)} h ago`;
}

/** "5 Nov 2026", as the database writes it (confirm_settlement_claim). */
function longDay(d: string) {
  return new Date(`${d}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
}

/** A payment waiting to be confirmed: confirm / decline (the confirmer) or cancel (whoever recorded it). */
export async function decideClaim(f: FormData) {
  const ctx = await requireMemberFromForm(f);
  const me = ctx.member.id;
  const decision = str(f, "decision");
  const claim = await getClaim(ctx.org.id, str(f, "id"));
  if (claim?.status === "pending") {
    if (decision === "cancel") {
      if (claim.recorded_by === me) await closeClaim(ctx.org.id, claim.id, me, "cancelled");
    } else if (decision === "confirm" || decision === "decline") {
      const people = await listMembers(ctx.org.id, { includeInactive: true });
      const map = new Map(people.map((p) => [p.id, { id: p.id, registered: p.registered, status: p.status }]));
      if (canDecide(claim, me, can(ctx, "settle.record_any"), map)) {
        const payment = { from: claim.from_person, to: claim.to_person, amount: claim.amount, paidOn: claim.paid_on, by: me };
        if (decision === "confirm") {
          const ref = await confirmClaim(ctx.org.id, claim.id, me);
          if (ref) after(() => textPayer(ctx, { ...payment, ref }));
        } else if (await closeClaim(ctx.org.id, claim.id, me, "declined")) {
          after(() => textDeclined(ctx, { ...payment, ref: claim.id }));
        }
      }
    }
  }
  refresh();
}

/**
 * Delete a payment recorded by mistake, or put it back (Undo / Restore). It is only marked as
 * deleted; balances and what it paid for follow from the ledger. The database repeats these checks.
 */
export async function deletePayment(f: FormData): Promise<ActionState> {
  return changePaymentFromForm(f, "delete");
}

export async function restorePayment(f: FormData): Promise<ActionState> {
  return changePaymentFromForm(f, "restore");
}

async function changePaymentFromForm(f: FormData, change: "delete" | "restore"): Promise<ActionState> {
  const ctx = await requireMemberFromForm(f);
  const me = ctx.member.id;
  const gone = "That payment isn't in this group. Refresh the page.";
  const notAllowed = `Only the person who recorded this payment, the person who got it, or an admin can ${change} it`;

  const p = await getPayment(ctx.org.id, str(f, "id"));
  if (!p) return { error: gone };
  if (!canDeletePayment(p, me, can(ctx, "settle.record_any"))) return { error: notAllowed };

  const status = await changePayment(ctx.org.id, p.id, me, change);
  switch (status) {
    case "deleted":
    case "restored":
    case "already": // a second tap, or someone else did it first
      refresh();
      return { ok: true, message: change === "delete" ? "Payment deleted" : "Payment restored" };
    case "closed": {
      const through = await closedThrough(ctx.org.id);
      refresh();
      return {
        error: `This payment is in closed books${through ? ` (closed up to ${fmtDay(through)})` : ""}, so it can't be ${change}d. Balances people were already told would change. Ask an owner to reopen the books first.`,
      };
    }
    case "paid_again": {
      const { data } = await orgDb(ctx.org.id).select("members", "id, full_name").in("id", [p.from, p.to]);
      const name = (id: string) =>
        ((data ?? []) as { id: string; full_name: string }[]).find((x) => x.id === id)?.full_name.split(" ")[0] ?? "Someone";
      refresh();
      return {
        error: `${name(p.from)} paid ${name(p.to)} again after this was deleted, so what it paid for is already paid. Delete the newer payment first if this is the right one.`,
      };
    }
    case "not_found":
      return { error: gone };
    case "forbidden":
      return { error: notAllowed };
    default:
      return { error: `Couldn't ${change} the payment. Try again in a moment.` };
  }
}

// ---------------- Budgets ----------------

export async function saveBudget(_: ActionState, f: FormData): Promise<ActionState> {
  const ctx = await requireMemberFromForm(f);
  if (!ctx.settings.budgets_enabled) return { error: "Budgets are turned off for this group" };
  const id = str(f, "id") || null;
  const name = str(f, "name");
  const limitRaw = str(f, "limit_amount");
  const limit = limitRaw ? round2(Number(limitRaw)) : null;
  const startsOn = str(f, "starts_on") || null;
  const endsOn = str(f, "ends_on") || null;
  if (!name) return { error: "Give the budget a name" };
  if (limit !== null && !(limit > 0)) return { error: "Limit must be more than 0, or leave it empty" };
  if ((startsOn && !isValidDate(startsOn)) || (endsOn && !isValidDate(endsOn))) return { error: "Check the dates" };
  if (startsOn && endsOn && endsOn < startsOn) return { error: "End date is before the start date" };

  const db = orgDb(ctx.org.id);
  const row = {
    name,
    description: str(f, "description") || null,
    limit_amount: limit,
    starts_on: startsOn,
    ends_on: endsOn,
    closed: f.get("closed") === "on",
  };
  if (id) {
    if (!UUID.test(id)) return { error: "Budget not found" };
    const { data: b } = await db.select("budgets", "created_by").eq("id", id).maybeSingle();
    if (!b) return { error: "Budget not found" };
    if (!can(ctx, "budgets.manage") && (b as { created_by: string }).created_by !== ctx.member.id)
      return { error: "Only the creator or someone who manages budgets can edit this" };
    const { error } = await db.update("budgets", row).eq("id", id);
    if (error) return { error: error.message };
    refresh();
    return { ok: true, message: "Budget saved" };
  }
  if (!can(ctx, "expense.add")) return { error: "Your role can't create budgets in this group" };
  const { data, error } = await db.insert("budgets", { ...row, created_by: ctx.member.id }).select("id").single();
  if (error || !data) return { error: error?.message ?? "Couldn't create" };
  refresh();
  redirect(`${ctx.base}/budgets/${(data as { id: string }).id}`);
}
