import { Suspense } from "react";
import Link from "next/link";
import type { Metadata } from "next";
import { ArrowLeft } from "@phosphor-icons/react/ssr";
import { requireOpsAdmin } from "@/lib/ops";
import type { AdminLink } from "@/lib/admin-links";
import { LogoMark } from "@/components/brand";
import { AdminNav } from "@/components/admin-nav";
import { Loading } from "@/components/bits";
import { ThemeToggle } from "@/components/theme-toggle";

export const metadata: Metadata = {
  title: { template: "%s · Ops", default: "Ops" },
  robots: { index: false, follow: false },
};

const LINKS: AdminLink[] = [
  { href: "/ops", label: "Overview", exact: true },
  { href: "/ops/groups", label: "Groups" },
  { href: "/ops/topups", label: "Credit requests" },
  { href: "/ops/updates", label: "Updates" },
  { href: "/ops/greetings", label: "Greetings" },
  { href: "/ops/settings", label: "Settings" },
  { href: "/ops/log", label: "Log" },
];

/** Kotasa's own admin panel. Only the platform admin gets past the gate; anyone else sees a 404. */
export default function OpsLayout({ children }: LayoutProps<"/ops">) {
  return (
    <Suspense fallback={<Shell />}>
      <Gate>{children}</Gate>
    </Suspense>
  );
}

function Shell() {
  return (
    <div className="mx-auto max-w-5xl px-4">
      <div className="h-16" />
      <Loading />
    </div>
  );
}

async function Gate({ children }: { children: React.ReactNode }) {
  await requireOpsAdmin();
  return (
    <>
      <header className="no-print sticky top-0 z-20 border-b border-line bg-bg/90 backdrop-blur">
        <div className="mx-auto flex h-16 max-w-5xl items-center justify-between gap-3 px-4">
          <Link href="/ops" className="flex items-center gap-2" aria-label="Ops overview">
            <LogoMark size={30} />
            <span className="font-bold tracking-tight">
              kotasa <span className="font-medium text-muted">ops</span>
            </span>
          </Link>
          <div className="flex items-center gap-2">
            <Link href="/groups" className="btn-ghost px-2.5 text-sm">
              <ArrowLeft size={16} aria-hidden="true" /> Back to app
            </Link>
            <ThemeToggle compact />
          </div>
        </div>
      </header>
      <main id="main" className="mx-auto max-w-5xl space-y-4 px-4 pt-4 pb-16">
        <AdminNav links={LINKS} />
        {children}
      </main>
    </>
  );
}
