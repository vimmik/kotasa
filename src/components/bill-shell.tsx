import { Suspense } from "react";
import { Loading } from "@/components/bits";
import { Logo } from "@/components/brand";
import { ThemeToggle } from "@/components/theme-toggle";

/** The frame of every public bill page: logo, theme switch, and a loading state. */
export function BillShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="mx-auto max-w-2xl px-4 pb-12">
      <header className="no-print flex h-16 items-center justify-between">
        <Logo href="/login" />
        <ThemeToggle compact />
      </header>
      <Suspense fallback={<Loading />}>{children}</Suspense>
    </div>
  );
}
