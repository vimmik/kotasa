"use client";

import { useActionState, useState } from "react";
import { Coins } from "@phosphor-icons/react/ssr";
import { cancelSmsTopup, requestSmsCredits } from "@/app/actions/admin";
import { rs } from "@/lib/types";
import { ActionForm, FormMessage, SubmitButton } from "@/components/ui";
import { OrgField } from "@/components/org-field";

/** Ask for SMS credits after paying Vimmik. Shows what to pay and where as the number changes. */
export function BuyCreditsForm({ price, payDetails }: { price: number | null; payDetails: string | null }) {
  const [state, action] = useActionState(requestSmsCredits, null);
  const [credits, setCredits] = useState("200");
  if (!price) {
    return <p className="text-sm text-muted">Buying credits opens soon. Until then, ask Vimmik to add some.</p>;
  }
  const n = Number(credits);
  const valid = Number.isInteger(n) && n >= 10 && n <= 100000;
  return (
    <ActionForm action={action} className="space-y-3 border-t border-line pt-3">
      <OrgField />
      <h3 className="flex items-center gap-1.5 font-semibold">
        <Coins size={18} aria-hidden="true" /> Buy credits
      </h3>
      <div className="grid gap-3 sm:grid-cols-2">
        <div>
          <label className="label" htmlFor="credits">How many credits?</label>
          <input
            id="credits"
            name="credits"
            inputMode="numeric"
            className="input"
            value={credits}
            onChange={(e) => setCredits(e.target.value.replace(/\D/g, ""))}
            required
          />
          <p className="mt-1 text-xs text-muted">{rs(price)} each, 10 at least.</p>
        </div>
        <div>
          <label className="label" htmlFor="reference">Bank reference or note</label>
          <input id="reference" name="reference" className="input" maxLength={120} placeholder="e.g. BOC ref 448812" required />
          <p className="mt-1 text-xs text-muted">So the payment can be matched.</p>
        </div>
      </div>
      <div className="rounded-xl bg-surface-2 px-3 py-2.5 text-sm">
        {valid ? (
          <>
            Pay <b>{rs(Math.round(n * price * 100) / 100)}</b> to Vimmik first
            {payDetails ? (
              <>
                : <span className="font-semibold break-words">{payDetails}</span>
              </>
            ) : (
              "."
            )}{" "}
            Then send this request. The credits are added once the payment is checked.
          </>
        ) : (
          "Enter a whole number of credits, from 10 to 100,000."
        )}
      </div>
      <FormMessage state={state} />
      <SubmitButton className="btn-primary" pendingText="Sending…" disabled={!valid}>
        I&apos;ve paid, send the request
      </SubmitButton>
    </ActionForm>
  );
}

/** Take back a request that hasn't been checked yet. */
export function CancelTopupButton({ id }: { id: string }) {
  return (
    <form action={cancelSmsTopup}>
      <OrgField />
      <input type="hidden" name="id" value={id} />
      <button type="submit" className="text-xs font-semibold text-muted hover:text-danger">
        Cancel
      </button>
    </form>
  );
}
