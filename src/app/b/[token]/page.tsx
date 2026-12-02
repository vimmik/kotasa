import Link from "next/link";
import { CaretRight, FileText, PaperPlaneTilt } from "@phosphor-icons/react/ssr";
import { notFound } from "next/navigation";
import type { Metadata } from "next";
import { memberByViewToken } from "@/lib/accounts";
import { getCounterparts, getLedgerFor, getPairs, listMembers, summarize } from "@/lib/ledger";
import { BRAND } from "@/lib/brand";
import { closedThrough } from "@/lib/closing";
import { payDetailsFor } from "@/lib/pay-details";
import { expenseIconMap, getPayNote } from "@/lib/org-config";
import { addDays, fmtDay, todayColombo } from "@/lib/time";
import { paidText } from "@/lib/messages";
import { rs } from "@/lib/types";
import { PayTo, ShareButton } from "@/components/share";
import { ActivityList } from "@/components/activity";
import { PeopleBalances, personLines } from "@/components/people-balances";
import { Avatar, Money, PayNote } from "@/components/bits";
import { DevelopedBy } from "@/components/brand";
import { BillShell } from "@/components/bill-shell";

export const metadata: Metadata = { title: "Your bill", robots: { index: false, follow: false } };

// Read-only bill for people who don't use the app (linked from the weekly SMS).
export default function BillPage(props: PageProps<"/b/[token]">) {
  return (
    <BillShell>
      <Bill params={props.params} />
    </BillShell>
  );
}

async function Bill({ params }: { params: PageProps<"/b/[token]">["params"] }) {
  const { token } = await params;
  if (!/^[0-9a-f]{24}$/.test(token)) notFound();
  const found = await memberByViewToken(token);
  if (!found || found.member.status !== "active") notFound();
  const { member: me, org } = found;

  // Everything below is scoped to the member's own group.
  const [people, pairs, rows, through, payNote, payTo, shared] = await Promise.all([
    listMembers(org.id, { includeInactive: true }),
    getPairs(org.id),
    getLedgerFor(org.id, me.id, { from: addDays(todayColombo(), -45), limit: 150 }),
    closedThrough(org.id),
    getPayNote(org.id),
    payDetailsFor(org.id),
    getCounterparts(org.id, me.id),
  ]);
  const names = new Map(people.map((p) => [p.id, p.full_name]));
  const b = summarize(me.id, pairs);
  const how = (id: string) => `/b/${token}/with/${id}`;
  const icons = await expenseIconMap(org.id, rows.filter((r) => r.source === "expense").map((r) => r.ref_id));

  return (
    <div className="space-y-5">
      <section className="card p-5">
        <div className="flex items-center gap-3">
          <Avatar name={me.full_name} size={44} />
          <div>
            <p className="text-sm text-muted">{org.name} · bill for</p>
            <h1 className="text-xl font-semibold">{me.full_name}</h1>
          </div>
        </div>
        <p className="mt-4 text-3xl font-semibold tracking-tight">
          {b.totalOwe > 0 ? (
            <>
              You owe <span className="text-danger">{rs(b.totalOwe)}</span>
            </>
          ) : (
            "Nothing to pay"
          )}
        </p>
        {b.totalOwed > 0 && <p className="mt-1 text-sm text-muted">Others owe you {rs(b.totalOwed)}.</p>}
        {through && (
          <p className="mt-1 text-xs text-muted">Amounts up to {fmtDay(through)} are closed and carried forward as they were.</p>
        )}
      </section>

      {(b.owes.length > 0 || b.owed.length > 0) && (
        <section className="card py-1">
          <ul className="divide-y divide-line">
            {b.owes.map((o) => (
              <li key={`o-${o.personId}`} className="flex items-center gap-3 py-2.5">
                <Avatar name={names.get(o.personId) ?? "?"} size={32} />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">Pay {names.get(o.personId)}</span>
                  <HowLink href={how(o.personId)} />
                  {payTo.get(o.personId) && <PayTo details={payTo.get(o.personId)!} prefix="" className="mt-0.5" />}
                  <ShareButton
                    className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-brand"
                    text={paidText({ to: names.get(o.personId) ?? "", from: me.full_name, group: org.name, amount: o.amount, recorded: false })}
                  >
                    <PaperPlaneTilt size={13} aria-hidden="true" /> Paid? Tell {(names.get(o.personId) ?? "them").split(" ")[0]}
                  </ShareButton>
                </span>
                <Money value={-o.amount} signed className="text-sm" />
              </li>
            ))}
            {b.owed.map((o) => (
              <li key={`d-${o.personId}`} className="flex items-center gap-3 py-2.5">
                <Avatar name={names.get(o.personId) ?? "?"} size={32} />
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{names.get(o.personId)} owes you</span>
                  <HowLink href={how(o.personId)} />
                </span>
                <Money value={o.amount} signed className="text-sm" />
              </li>
            ))}
          </ul>
        </section>
      )}

      {payNote && b.totalOwe > 0 && <PayNote note={payNote} />}

      <Link href={`/b/${token}/report`} className="card-link flex items-center gap-3">
        <span className="inline-flex size-10 items-center justify-center rounded-xl bg-brand-soft text-brand-strong">
          <FileText size={18} weight="duotone" aria-hidden="true" />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block font-semibold">Your weekly and monthly report</span>
          <span className="block text-sm text-muted">Every expense, what&apos;s settled and what&apos;s open · download as PDF</span>
        </span>
        <CaretRight size={16} className="text-muted" aria-hidden="true" />
      </Link>

      <PeopleBalances people={personLines(me.id, people, b.owes, b.owed, shared)} href={how} only="square" />

      <section className="space-y-2">
        <h2 className="text-sm font-medium text-muted">Where it came from (last 45 days)</h2>
        <p className="text-xs text-muted">Tap “How it adds up” next to a person for everything between you two, all time.</p>
        {rows.length === 0 ? (
          <p className="card text-sm text-muted">No activity.</p>
        ) : (
          <div className="card py-1">
            <ActivityList rows={rows} me={me.id} names={names} icons={icons} />
          </div>
        )}
      </section>

      <section className="card space-y-2 bg-brand-soft">
        <h2 className="font-semibold text-brand-strong">Get more with the {BRAND.name} app</h2>
        <p className="text-sm text-ink">
          Add and split costs yourself, record payments, order meals if your group uses them, and see your full
          history. Ask your group admin for an invite link.
        </p>
        <Link href="/login" className="btn-primary">Open {BRAND.name}</Link>
      </section>

      <DevelopedBy />
    </div>
  );
}

function HowLink({ href }: { href: string }) {
  return (
    <Link href={href} className="inline-flex items-center gap-0.5 text-xs font-semibold text-brand">
      How it adds up <CaretRight size={11} aria-hidden="true" />
    </Link>
  );
}
