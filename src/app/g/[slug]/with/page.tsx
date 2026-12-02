import { requireMember } from "@/lib/auth";
import { getCounterparts, getPairs, listMembers, summarize } from "@/lib/ledger";
import { PageHeader } from "@/components/bits";
import { PeopleBalances, personLines } from "@/components/people-balances";

// You and everyone: who to settle with now, and the people you're all square with, so the history
// with anyone (settled or not) is one tap away.
export default async function WithEveryonePage(props: PageProps<"/g/[slug]/with">) {
  const { slug } = await props.params;
  const ctx = await requireMember(slug);
  const { org, member: me, base } = ctx;
  const [people, pairs, shared] = await Promise.all([
    listMembers(org.id, { includeInactive: true }),
    getPairs(org.id),
    getCounterparts(org.id, me.id),
  ]);
  const b = summarize(me.id, pairs);

  return (
    <div className="stagger mx-auto max-w-2xl space-y-5">
      <PageHeader title="You and everyone" sub={`Tap a person to see how your balance with them adds up, and everything you've shared in ${org.name}.`} />
      <PeopleBalances people={personLines(me.id, people, b.owes, b.owed, shared)} href={(id) => `${base}/with/${id}`} />
    </div>
  );
}
