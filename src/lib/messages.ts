import { rs } from "@/lib/types";

const first = (name: string) => name.trim().split(" ")[0];

/** A friendly nudge to someone who owes you, ready for WhatsApp or any chat. */
export function remindText(v: { to: string; group: string; amount: number; payDetails?: string; link?: string }) {
  return [
    `Hi ${first(v.to)}, a small reminder: ${rs(v.amount)} for ${v.group} is still open on Kotasa.`,
    v.payDetails && `You can send it to: ${v.payDetails}`,
    v.link ? `Paid already? Record it here: ${v.link}` : "Paid already? Tell me and I'll mark it.",
    "Thanks!",
  ]
    .filter(Boolean)
    .join("\n");
}

/** "I've paid you" note: for after recording a payment, or for a guest who can't record one. */
export function paidText(v: { to: string; from: string; group: string; amount: number; recorded: boolean }) {
  return v.recorded
    ? `Hi ${first(v.to)}, I sent you ${rs(v.amount)} for ${v.group} and recorded it on Kotasa. Have a look when you can. Thanks!`
    : `Hi ${first(v.to)}, I sent you ${rs(v.amount)} for ${v.group}. Can you mark it as received on Kotasa? Thanks! - ${first(v.from)}`;
}

/** After recording a payment: ask the person who got it to confirm it on Kotasa. */
export function confirmText(v: { to: string; group: string; amount: number; day: string; link: string }) {
  return `Hi ${first(v.to)}, I recorded the ${rs(v.amount)} I paid you on ${v.day} for ${v.group} on Kotasa. Can you confirm you got it? It's on your Home: ${v.link}`;
}

/**
 * SMS to the person who got the money, when someone else marks a payment to them as paid.
 * `waits`: "me" = they confirm it in the app, "admin" = an admin confirms it for them (no app),
 * "no" = it already counts.
 */
export function markedSms(v: {
  app: string;
  group: string;
  payer: string;
  by: string;
  byIsPayer: boolean;
  amount: number;
  /** set when it was paid before today */
  day?: string;
  waits: "me" | "admin" | "no";
}) {
  const by = first(v.by);
  const who = v.byIsPayer ? `${by} says they` : `${by} says ${first(v.payer)}`;
  const next = {
    me: "Got it? Confirm here:",
    admin: "An admin will confirm it. Didn't get it? Tell them.",
    no: `Didn't get it? Tell ${by}.`,
  }[v.waits];
  return `${v.app}: ${who} paid you ${rs(v.amount)}${v.day ? ` on ${v.day}` : ""} (${v.group}). ${next}`;
}

/** SMS to the person who paid, once the payment is marked as received. `open` = what they still owe that person (minus = that person owes them). */
export function receivedSms(v: { app: string; group: string; receiver: string; amount: number; open: number }) {
  const to = first(v.receiver);
  const left =
    v.open > 0 ? `You still owe ${to} ${rs(v.open)}.` : v.open < 0 ? `${to} now owes you ${rs(-v.open)}.` : `You're settled with ${to}.`;
  return `${v.app}: Your ${rs(v.amount)} to ${to} is marked as received (${v.group}). ${left}`;
}

/** SMS to the person who said they paid, when it is marked as not received. */
export function declinedSms(v: {
  app: string;
  group: string;
  receiver: string;
  by: string;
  byIsReceiver: boolean;
  amount: number;
  /** set when it was paid before today */
  day?: string;
}) {
  const by = first(v.by);
  const who = v.byIsReceiver ? `${by} says they` : `${by} says ${first(v.receiver)}`;
  return `${v.app}: ${who} didn't get your ${rs(v.amount)}${v.day ? ` from ${v.day}` : ""} (${v.group}), so it isn't counted. Talk to ${by}.`;
}
