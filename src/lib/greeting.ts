import { isUnicode, smsParts } from "@/lib/sms-parts";

// The greeting SMS from Kotasa to everyone (sent from /ops). Pure: also used by the form's preview.

export const NEW_YEAR = {
  name: "New Year 2027",
  message:
    "Happy New Year 2027, {name}! May it bring good company, full plates and zero pending balances. Share it. Settle it. {link}",
  /** Colombo time */
  sendAt: "2027-01-01T00:00",
};

/**
 * One person's greeting. The name is left out (", {name}" and all) when there is none, when it isn't
 * in plain letters (one Sinhala name would turn the whole SMS into unicode), or when it would make
 * the SMS cost another part.
 */
export function renderGreeting(tpl: string, v: { name: string | null; link: string }) {
  const fill = (name: string | null) =>
    (name ? tpl.replaceAll("{name}", name) : tpl.replace(/,?[ ]?\{name\}/g, "")).replaceAll("{link}", v.link).trim();
  const first = v.name?.trim().split(/\s+/)[0] || null;
  const plain = fill(null);
  if (!first || (isUnicode(first) && !isUnicode(plain))) return plain;
  const named = fill(first);
  return smsParts(named) > smsParts(plain) ? plain : named;
}

export type GreetingPerson = { phone: string | null; name: string | null };

/** One entry per mobile number (first one wins), without bad numbers and people who opted out. */
export function greetingAudience(people: GreetingPerson[], optedOut: Set<string>) {
  const out = new Map<string, string | null>();
  for (const p of people) {
    if (!p.phone || !/^947\d{8}$/.test(p.phone) || optedOut.has(p.phone) || out.has(p.phone)) continue;
    out.set(p.phone, p.name);
  }
  return [...out].map(([phone, name]) => ({ phone, name }));
}
