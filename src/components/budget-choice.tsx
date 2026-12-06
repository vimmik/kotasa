"use client";

import { Star } from "@phosphor-icons/react/ssr";
import type { PickBudget } from "@/lib/budget-pick";

/**
 * The budgets to choose from when adding spending. `current` is the one it lands in now (picked,
 * or worked out from its category); picking the automatic one again clears the pick.
 */
export function BudgetChoice({
  budgets,
  current,
  auto,
  onPick,
  small,
}: {
  budgets: PickBudget[];
  current: string | null;
  auto: string | null;
  onPick: (id: string | null) => void;
  small?: boolean;
}) {
  const size = small ? "px-2.5 py-1 text-xs" : "px-3 py-1.5 text-sm";
  return (
    <div className="flex flex-wrap gap-1.5" role="group" aria-label="Budget">
      {budgets.map((b) => {
        const on = current === b.id;
        return (
          <button
            key={b.id}
            type="button"
            aria-pressed={on}
            onClick={() => onPick(b.id === auto ? null : b.id)}
            className={`inline-flex max-w-full items-center gap-1.5 rounded-xl border font-semibold transition ${size} ${on ? "border-brand bg-brand-soft text-brand-strong" : "border-line text-muted hover:text-ink"}`}
          >
            {b.is_main && <Star size={small ? 12 : 14} weight="fill" className="shrink-0 text-amber" aria-label="Main budget" />}
            <span className="truncate">{b.name}</span>
          </button>
        );
      })}
    </div>
  );
}
