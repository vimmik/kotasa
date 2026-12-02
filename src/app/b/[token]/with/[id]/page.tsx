import Link from "next/link";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { PaperPlaneTilt } from "@phosphor-icons/react/ssr";
import { memberByViewToken } from "@/lib/accounts";
import { buckets, explainMoves, walkEntries } from "@/lib/between";
import { closedThrough } from "@/lib/closing";
import { getAllBetween, getDirectPairs, getPairs, listMembers, summarize } from "@/lib/ledger";
import { paidText } from "@/lib/messages";
import { expenseIconMap } from "@/lib/org-config";
import { payDetailsFor } from "@/lib/pay-details";
import { round2 } from "@/lib/types";
import { BetweenView } from "@/components/between-view";
import { BillShell } from "@/components/bill-shell";
import { DevelopedBy } from "@/components/brand";
import { PayTo, ShareButton } from "@/components/share";

export const metadata: Metadata = { title: "Your bill", robots: { index: false, follow: false } };

// Public, read-only "you and X" for someone without the app (from the bill link in the SMS): the
// same explanation members see in the group, scoped to the bill owner's own lines and group.
export default function BillWithPage(props: PageProps<"/b/[token]/with/[id]">) {
  return (
    <BillShell>
      <BillWith params={props.params} />
    </BillShell>
  );
}

async function BillWith({ params }: { params: PageProps<"/b/[token]/with/[id]">["params"] }) {
  const { token, id } = await params;
  if (!/^[0-9a-f]{24}$/.test(token) || !/^[0-9a-f-]{36}$/.test(id)) notFound();
  const found = await memberByViewToken(token);
  if (!found || found.member.status !== "active" || found.member.id === id) notFound();
  const { member: me, org } = found;

  // Everything below is scoped to the member's own group.
  const [people, pairs, directPairs, rows, through, payTo] = await Promise.all([
    listMembers(org.id, { includeInactive: true }),
    getPairs(org.id),
    getDirectPairs(org.id),
    getAllBetween(org.id, me.id, id),
    closedThrough(org.id),
    payDetailsFor(org.id),
  ]);
  const other = people.find((p) => p.id === id);
  if (!other) notFound();
  const first = other.full_name.split(" ")[0];
  const names = new Map(people.map((p) => [p.id, p.full_name]));
  const icons = await expenseIconMap(org.id, [...new Set(rows.filter((r) => r.source === "expense").map((r) => r.ref_id))]);

  const b = summarize(me.id, pairs);
  const settle = round2((b.owed.find((o) => o.personId === id)?.amount ?? 0) - (b.owes.find((o) => o.personId === id)?.amount ?? 0));
  const moves = explainMoves(me.id, id, directPairs, pairs);
  const entries = walkEntries(rows, me.id);

  return (
    <div className="space-y-5">
      <BetweenView
        me={me.id}
        other={other}
        orgName={org.name}
        settle={settle}
        direct={round2(settle - moves.moved)}
        moves={moves}
        entries={entries}
        totals={buckets(entries)}
        through={through}
        myNet={b.net}
        names={names}
        icons={icons}
        personHref={(pid) => `/b/${token}/with/${pid}`}
        actions={
          <>
            {settle < -0.004 && payTo.get(id) && <PayTo details={payTo.get(id)!} className="text-sm" />}
            <div className="flex flex-wrap gap-2">
              {settle < -0.004 && (
                <ShareButton
                  className="btn-primary"
                  text={paidText({ to: other.full_name, from: me.full_name, group: org.name, amount: -settle, recorded: false })}
                >
                  <PaperPlaneTilt size={16} aria-hidden="true" /> Paid? Tell {first}
                </ShareButton>
              )}
              <Link href={`/b/${token}`} className="btn-ghost">
                Back to your bill
              </Link>
            </div>
          </>
        }
      />
      <DevelopedBy />
    </div>
  );
}
