"use client";

import { LogOut } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";

import { authClient } from "@/lib/auth-client";
import { Button } from "@/components/ui/button";

export function SignOut() {
  const router = useRouter();
  return (
    <Button
      variant="ghost"
      size="sm"
      onClick={async () => {
        await authClient.signOut();
        router.replace("/signin");
      }}
    >
      <LogOut data-icon="inline-start" />
      Sign out
    </Button>
  );
}

/** Active link for the top-level destinations: a square tab, ink when open. */
export function NavTab({ href, children }: { href: string; children: React.ReactNode }) {
  const pathname = usePathname();
  const active = pathname === href || pathname.startsWith(`${href}/`);
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className="rounded-sm px-2.5 py-1 text-[13px] font-medium text-ink-muted transition-colors hover:text-ink aria-[current=page]:bg-card-surface aria-[current=page]:text-ink aria-[current=page]:shadow-[inset_0_0_0_1px_var(--hairline)]"
    >
      {children}
    </Link>
  );
}
