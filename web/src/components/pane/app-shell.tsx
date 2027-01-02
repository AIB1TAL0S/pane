"use client";

import Link from "next/link";

import { NavTab, SignOut } from "@/components/pane/nav";
import { ThemeToggle } from "@/components/pane/theme-toggle";

/** The one page shell for every signed-in screen: wordmark, tabs, theme, sign-out. */
export function AppShell({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-10 flex items-center justify-between border-b border-rule bg-paper px-6 py-3">
        <div className="flex items-center gap-6">
          <Link href="/chat" className="display text-[22px] leading-none">
            Pane
          </Link>
          <nav aria-label="Main" className="flex items-center gap-1">
            <NavTab href="/chat">Chat</NavTab>
            <NavTab href="/documents">Documents</NavTab>
            <NavTab href="/settings">Settings</NavTab>
          </nav>
        </div>
        <div className="flex items-center gap-2">
          <ThemeToggle />
          <SignOut />
        </div>
      </header>
      <main className="mx-auto flex w-full max-w-4xl flex-1 flex-col px-6 py-10">
        <h1 className="display text-[2.25rem]">{title}</h1>
        {children}
      </main>
    </div>
  );
}
