"use client";

import { useActionState, useState } from "react";
import { PaperPlaneTilt } from "@phosphor-icons/react/ssr";
import { cancelGreetingAction, greetingOptoutAction, scheduleGreetingAction, testGreetingAction } from "@/app/actions/ops";
import { renderGreeting } from "@/lib/greeting";
import { smsParts } from "@/lib/sms-parts";
import { ActionForm, ConfirmButton, FormMessage, SubmitButton } from "@/components/ui";

const FORM = "greeting-form";

export function GreetingForm({
  defaults,
  people,
  parts,
  link,
  me,
}: {
  defaults: { name: string; message: string; sendAt: string };
  people: number;
  /** SMS parts the default message costs in all */
  parts: number;
  link: string;
  me: string;
}) {
  const [state, action] = useActionState(scheduleGreetingAction, null);
  const [test, testAction] = useActionState(testGreetingAction, null);
  const [message, setMessage] = useState(defaults.message);
  const preview = renderGreeting(message, { name: me, link });
  const each = smsParts(preview);
  const total = message === defaults.message ? parts : people * each;
  return (
    <div className="card space-y-4">
      <ActionForm action={action} id={FORM} className="space-y-4">
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="g-name">Name (only you see it)</label>
            <input id="g-name" name="name" className="input" maxLength={60} defaultValue={defaults.name} required />
          </div>
          <div>
            <label className="label" htmlFor="g-at">Send at (Sri Lanka time)</label>
            <input id="g-at" name="send_at" type="datetime-local" step={3600} className="input" defaultValue={defaults.sendAt} required />
            <p className="mt-1 text-xs text-muted">Goes out on the hour.</p>
          </div>
        </div>
        <div>
          <label className="label" htmlFor="g-message">Message</label>
          <textarea
            id="g-message"
            name="message"
            rows={4}
            maxLength={400}
            className="input"
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            required
          />
          <p className="mt-1 text-xs text-muted">
            {"{name}"} = first name, {"{link}"} = Kotasa&apos;s address. Emoji and Sinhala letters make an SMS cost about twice as much.
          </p>
        </div>
        <div className="space-y-1.5 rounded-2xl bg-surface-2 p-3">
          <p className="text-xs text-muted">What you would get</p>
          <p className="w-fit max-w-sm rounded-2xl rounded-bl-md bg-surface px-3.5 py-2.5 text-sm break-words whitespace-pre-line shadow-[var(--shadow)]">
            {preview}
          </p>
          <p className="text-xs text-muted tabular-nums">
            {preview.length} characters · {each} SMS each · {people.toLocaleString("en-LK")} people · about {total.toLocaleString("en-LK")} SMS in all
          </p>
        </div>
        <FormMessage state={state} />
        <ConfirmButton
          title={`Send this to ${people.toLocaleString("en-LK")} people?`}
          message={`About ${total.toLocaleString("en-LK")} SMS from Vimmik's own balance. Check that Text.lk has enough. You can cancel until it goes out.`}
          confirmText="Schedule it"
        >
          <PaperPlaneTilt size={16} aria-hidden="true" /> Schedule greeting
        </ConfirmButton>
      </ActionForm>
      <ActionForm action={testAction} className="space-y-2 border-t border-line pt-4">
        <input type="hidden" name="message" value={message} />
        <SubmitButton className="btn-ghost" pendingText="Sending…">Send a test to me first</SubmitButton>
        <FormMessage state={test} />
      </ActionForm>
    </div>
  );
}

export function CancelGreetingForm({ id }: { id: string }) {
  const [state, action] = useActionState(cancelGreetingAction, null);
  return (
    <ActionForm action={action} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <ConfirmButton
        className="btn-ghost text-danger"
        title="Cancel this greeting?"
        message="Anyone who didn't get it yet won't."
        confirmText="Cancel it"
        danger
      >
        Cancel greeting
      </ConfirmButton>
      <FormMessage state={state} />
    </ActionForm>
  );
}

export function GreetingOptoutForm({ count }: { count: number }) {
  const [state, action] = useActionState(greetingOptoutAction, null);
  return (
    <ActionForm action={action} className="card space-y-3">
      <div>
        <h2 className="font-semibold">No greetings for</h2>
        <p className="text-sm text-muted">
          Someone asked not to get these? Add their number. Their group&apos;s bill SMS still comes. {count} so far.
        </p>
      </div>
      <div className="flex gap-2">
        <label className="sr-only" htmlFor="g-out">Mobile number</label>
        <input id="g-out" name="phone" inputMode="tel" className="input max-w-52" placeholder="077 123 4567" required />
        <SubmitButton className="btn-ghost">Add</SubmitButton>
      </div>
      <FormMessage state={state} />
    </ActionForm>
  );
}
