import type { Metadata } from "next";
import { requireOpsAdmin } from "@/lib/ops";
import { platformSettings } from "@/lib/sms-credits";
import { PlatformSettingsForm } from "@/components/ops-forms";

export const metadata: Metadata = { title: "Settings" };

export default async function OpsSettings() {
  await requireOpsAdmin();
  const s = await platformSettings();
  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-2xl font-semibold tracking-tight">Settings</h1>
        <p className="text-sm text-muted">How groups buy SMS credits from you.</p>
      </div>
      {s ? (
        <PlatformSettingsForm price={s.sms_credit_price} payDetails={s.pay_details} />
      ) : (
        <p className="card text-sm text-muted">These need the latest database update (20261206000300_platform_ops).</p>
      )}
      <section className="card space-y-1 text-sm text-muted">
        <h2 className="font-semibold text-ink">How SMS credits work</h2>
        <p>A group set to prepaid uses 1 credit for each SMS part it sends (long SMS: 2 to 4). With none left, nothing goes out.</p>
        <p>Its admin buys credits on Admin › SMS: pays you, then sends a request with the bank reference. You add the credits under Credit requests.</p>
        <p>Groups made before this change send SMS free until you switch them in Groups. New groups need credits from the start.</p>
        <p>The SMS fee inside a group (what members owe its collector) doesn&apos;t change.</p>
      </section>
    </div>
  );
}
