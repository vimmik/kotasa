import Link from "next/link";
import { notFound } from "next/navigation";
import { BellRinging, DownloadSimple } from "@phosphor-icons/react/ssr";
import { requireMember } from "@/lib/auth";
import { buckets, explainMoves, walkEntries } from "@/lib/between";
import { appUrl } from "@/lib/brand";
import { closedThrough } from "@/lib/closing";
import { getAllBetween, getDirectPairs, getPairs, listMembers, summarize } from "@/lib/ledger";
import { remindText } from "@/lib/messages";
import { expenseIconMap } from "@/lib/org-config";
import { payDetailsFor } from "@/lib/pay-details";
import { round2, rs } from "@/lib/types";
import { BetweenView } from "@/components/between-view";
import { PayTo, ShareButton } from "@/components/share";

// "Why do I owe Kasun this much?" The amount to settle, what is directly between the two of you
// (and which entries make it), what moved here along chains of other people, and every entry
// between you with a running balance and whether it is settled yet.
export default async function WithPage(props: PageProps<"/g/[slug]/with/[id]">) {
  const { slug, id } = await props.params;
  const ctx = await requireMember(slug);
  const { org, member: me, base } = ctx;
  if (!/^[0-9a-f-]{36}$/.test(id) || id === me.id) notFound();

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

  // + means they owe me.
  const b = summarize(me.id, pairs);
  const settle = round2((b.owed.find((o) => o.personId === id)?.amount ?? 0) - (b.owes.find((o) => o.personId === id)?.amount ?? 0));
  const moves = explainMoves(me.id, id, directPairs, pairs);
  const entries = walkEntries(rows, me.id);
  const direct = round2(settle - moves.moved);

  return (
    <BetweenView
      me={me.id}
      other={other}
      orgName={org.name}
      settle={settle}
      direct={direct}
      moves={moves}
      entries={entries}
      totals={buckets(entries)}
      through={through}
      myNet={b.net}
      names={names}
      icons={icons}
      base={base}
      personHref={(pid) => `${base}/with/${pid}`}
      actions={
        <>
          {settle < -0.004 && payTo.get(id) && <PayTo details={payTo.get(id)!} className="text-sm" />}
          <div className="flex flex-wrap gap-2">
            {settle < -0.004 && (
              <Link href={`${base}/settle?to=${id}&amount=${-settle}`} className="btn-primary">
                I paid {first} {rs(-settle)}
              </Link>
            )}
            {settle > 0.004 && (
              <>
                <Link href={`${base}/settle?from=${id}&amount=${settle}`} className="btn-primary">
                  {first} paid me
                </Link>
                <ShareButton
                  text={remindText({
                    to: other.full_name,
                    group: org.name,
                    amount: settle,
                    payDetails: payTo.get(me.id),
                    link: other.registered ? `${appUrl()}${base}/settle?to=${me.id}&amount=${settle}` : undefined,
                  })}
                >
                  <BellRinging size={16} aria-hidden="true" /> Remind {first}
                </ShareButton>
              </>
            )}
            {rows.length > 0 && (
              <a href={`${base}/export?type=with&id=${id}`} className="btn-ghost" download>
                <DownloadSimple size={16} aria-hidden="true" /> CSV
              </a>
            )}
            <Link href={`${base}/with`} className="btn-ghost">
              Everyone
            </Link>
          </div>
        </>
      }
    />
  );
}
