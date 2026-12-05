import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { Trash } from "@phosphor-icons/react/ssr";
import { deletePersonalExpense } from "@/app/actions/personal";
import { meDb } from "@/lib/me-db";
import { budgetPicks, getBudgets, getMe } from "@/lib/personal";
import { todayColombo } from "@/lib/time";
import { PageHeader } from "@/components/bits";
import { PersonalExpenseForm } from "@/components/personal-expense-form";
import { ConfirmButton } from "@/components/ui";

export const metadata: Metadata = { title: "Edit spending" };

export default async function EditSpending(props: PageProps<"/me/spending/[id]">) {
  const { id } = await props.params;
  if (!/^[0-9a-f-]{36}$/.test(id)) notFound();
  const { profile, currency, categories } = await getMe();
  const [{ data }, budgets] = await Promise.all([
    // "*": budget_id only exists after migration 20261205.
    meDb(profile.id).select("personal_expenses").eq("id", id).maybeSingle(),
    getBudgets(profile.id),
  ]);
  if (!data) notFound();
  const entry = data as {
    id: string;
    amount: number;
    title: string;
    category: string;
    spent_on: string;
    note: string | null;
    budget_id?: string | null;
  };
  // An entry in a removed budget keeps it until it's changed here, so offer that budget too.
  const picks = budgetPicks(budgets, entry.budget_id);
  if (entry.budget_id && !picks.some((b) => b.id === entry.budget_id)) {
    const { data: gone } = await meDb(profile.id).select("personal_budgets", "id, name").eq("id", entry.budget_id).maybeSingle();
    if (gone) picks.push({ ...(gone as { id: string; name: string }), name: `${(gone as { name: string }).name} (removed)` });
  }

  return (
    <div className="mx-auto max-w-xl space-y-6">
      <PageHeader title="Edit spending" />
      <PersonalExpenseForm categories={categories} currency={currency} today={todayColombo()} entry={{ ...entry, amount: Number(entry.amount) }} budgets={picks} />
      <form action={deletePersonalExpense}>
        <input type="hidden" name="id" value={entry.id} />
        <input type="hidden" name="back" value="1" />
        <ConfirmButton
          className="btn-ghost w-full text-danger"
          pendingText="Deleting…"
          title="Delete this entry?"
          message={`“${entry.title}” goes from your spending. This can't be undone.`}
          confirmText="Delete"
          danger
        >
          <Trash size={16} aria-hidden="true" /> Delete
        </ConfirmButton>
      </form>
    </div>
  );
}
