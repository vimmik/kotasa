import type { Metadata } from "next";
import { auditLog, requireOpsAdmin } from "@/lib/ops";

export const metadata: Metadata = { title: "Log" };

const ACTIONS: Record<string, string> = {
  "topup.approve": "Added bought credits",
  "topup.decline": "Marked a payment not received",
  "credits.give": "Gave credits",
  "credits.take": "Took credits back",
  "sms.prepaid_on": "Made SMS need credits",
  "sms.prepaid_off": "Made SMS free",
  "settings.save": "Changed settings",
  "update.post": "Posted an update",
  "update.end": "Ended an update",
};

/** "Sat, 6 Dec, 14:05" in Sri Lanka time. */
const when = (ts: string) =>
  new Date(ts).toLocaleString("en-GB", {
    timeZone: "Asia/Colombo",
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });

/** What a log row's details say, in a few words. */
function detail(d: Record<string, unknown> | null) {
  if (!d) return "";
  const bits = [
    typeof d.credits === "number" && `${d.credits} credits`,
    typeof d.amount === "number" && `Rs. ${d.amount}`,
    typeof d.title === "string" && `“${d.title}”`,
    typeof d.note === "string" && d.note,
    d.sms_credit_price !== undefined && `price ${d.sms_credit_price ?? "not set"}`,
  ].filter(Boolean);
  return bits.join(" · ");
}

export default async function OpsLog() {
  await requireOpsAdmin();
  const rows = await auditLog();
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Log</h1>
        <p className="text-sm text-muted">Every change made from here, newest first.</p>
      </div>
      {rows.length === 0 ? (
        <p className="card text-sm text-muted">Nothing yet.</p>
      ) : (
        <ul className="card divide-y divide-line py-1 text-sm">
          {rows.map((r) => (
            <li key={r.id} className="py-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span>
                  <b>{ACTIONS[r.action] ?? r.action}</b>
                  {r.org_name && <> · {r.org_name}</>}
                </span>
                <span className="text-xs text-muted">{when(r.created_at)}</span>
              </div>
              {detail(r.details) && <p className="text-xs text-muted">{detail(r.details)}</p>}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
