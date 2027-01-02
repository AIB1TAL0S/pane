import type { Metadata } from "next";
import Link from "next/link";
import { ThemeToggle } from "@/components/pane/theme-toggle";

export const metadata: Metadata = {
  title: "Pane",
  description:
    "Upload documents, ask questions, get streamed answers with clickable citations, and only ever see the documents you have access to.",
};

const STEPS = [
  {
    title: "Upload a document",
    body: "Add a PDF, text file or Markdown file. Pane parses it, keeps the page numbers, and embeds it so it can be searched.",
  },
  {
    title: "Ask a question",
    body: "Pane searches by keyword and by meaning at once, then blends the two lists so the best passages rise whether they share your words or only your intent.",
  },
  {
    title: "Check the answer",
    body: "The answer streams in with numbered citations. Each names a document and a page, so you can open the passage instead of trusting the summary.",
  },
] as const;

const ACCESS = [
  { who: "A document you uploaded", can: "You, and anyone you share it with.", muted: false },
  { who: "A document shared with you", can: "You, like one of your own.", muted: false },
  { who: "Everyone else's documents", can: "Never shown to you, not even in search.", muted: true },
] as const;

/** The signature mark: a small ledger-red square with a mono number. */
function Mark({ n }: { n: number }) {
  return (
    <span className="citation-chip" aria-hidden="true">
      {n}
    </span>
  );
}

/**
 * The product as its first impression, on an open page: one question, one answer
 * whose marks point at the pages it came from, and the two sources it read.
 * Illustrative content; the names and pages are samples.
 */
function HeroAnswer() {
  return (
    <figure aria-label="An answer with its citations" className="w-full border border-hairline bg-card-surface">
      <div className="flex items-center justify-between border-b border-hairline px-6 py-3">
        <span className="mono text-[11px] font-medium tracking-[0.04em] text-ink-muted">ANSWER / 2 SOURCES</span>
        <span className="mono text-[11px] text-ink-faint">p. 7 · p. 12</span>
      </div>
      <div className="flex flex-col gap-5 px-6 pt-6 pb-4">
        <div className="flex items-start gap-4">
          <span className="mono w-6 shrink-0 pt-px text-[12px] font-medium text-ink-faint">Q</span>
          <span className="text-[13px] font-medium leading-[18px] text-ink">
            What does the lease say about ending it early?
          </span>
        </div>
        <div className="flex items-start gap-4">
          <span className="mono w-6 shrink-0 pt-px text-[12px] font-medium leading-[24px] text-ink-faint">A</span>
          <div className="flex flex-1 flex-col gap-3">
            <p className="text-[15px] leading-[24px] text-ink">
              The lease runs 36 months and can be ended early only by mutual agreement or when the
              building is sold. Either way the landlord needs 60 days of written notice.
            </p>
            <div className="flex items-center gap-1.5">
              <Mark n={1} />
              <Mark n={2} />
            </div>
          </div>
        </div>
      </div>
      <ol className="flex flex-col px-6 pt-3 pb-4">
        <li className="flex items-center gap-3 border-t border-hairline py-2.5">
          <Mark n={1} />
          <span className="flex-1 truncate text-[13px] leading-[18px] text-ink">Riverside lease 2026.pdf</span>
          <span className="mono text-[12px] leading-[18px] text-ink-muted">p. 7</span>
        </li>
        <li className="flex items-center gap-3 border-t border-hairline py-2.5">
          <Mark n={2} />
          <span className="flex-1 truncate text-[13px] leading-[18px] text-ink">Facilities handbook.pdf</span>
          <span className="mono text-[12px] leading-[18px] text-ink-muted">p. 12</span>
        </li>
      </ol>
    </figure>
  );
}

/** Section frame: a mono index in the left gutter, a serif heading, a lede. */
function Section({
  id,
  n,
  title,
  lede,
  children,
}: {
  id: string;
  n: string;
  title: string;
  lede: string;
  children: React.ReactNode;
}) {
  return (
    <section id={id} aria-labelledby={`${id}-title`} className="border-t border-rule pt-10">
      <div className="grid gap-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,2fr)] lg:gap-16">
        <div className="flex items-start gap-3">
          <span aria-hidden="true" className="mono pt-2 text-[11px] font-medium text-ledger">
            {n}
          </span>
          <div>
            <h2 id={`${id}-title`} className="display text-[2.25rem] lg:text-[2.5rem]">
              {title}
            </h2>
            <p className="mt-4 max-w-sm text-[14px] leading-[22px] text-ink-muted">{lede}</p>
          </div>
        </div>
        {children}
      </div>
    </section>
  );
}

export default function LandingPage() {
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="sticky top-0 z-10 border-b border-rule bg-paper">
        <nav aria-label="Main" className="mx-auto flex w-full max-w-6xl items-center justify-between px-6 py-3">
          <div className="flex items-center gap-8">
            <Link href="/" className="display text-[22px] leading-none">
              Pane
              <span className="sr-only"> home</span>
            </Link>
            <div className="flex items-center gap-1">
              <a href="#how-it-works" className="rounded-sm px-2.5 py-1 text-[13px] font-medium text-ink-muted hover:text-ink">
                How it works
              </a>
              <a href="#who-sees-what" className="rounded-sm px-2.5 py-1 text-[13px] font-medium text-ink-muted hover:text-ink">
                Who sees what
              </a>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Link href="/signin" className="px-2.5 py-1 text-[13px] font-medium text-ink-muted hover:text-ink">
              Sign in
            </Link>
            <Link
              href="/signin"
              className="rounded-sm bg-ink px-3.5 py-1.5 text-[13px] font-medium text-paper transition-colors hover:bg-ink/90"
            >
              Get started
            </Link>
            <ThemeToggle />
          </div>
        </nav>
      </header>

      <main className="mx-auto flex w-full max-w-6xl flex-1 flex-col gap-20 px-6 pt-16 lg:gap-28">
        <section aria-labelledby="hero-title" className="grid items-center gap-12 lg:grid-cols-2 lg:gap-20">
          <div>
            <h1 id="hero-title" className="display text-[2.75rem] sm:text-[3.5rem] lg:text-[4.25rem] lg:leading-[0.98]">
              Ask your documents. Answers you can check.
            </h1>
            <p className="mt-6 max-w-sm text-[14px] leading-[22px] text-ink-muted">
              Upload documents, ask questions, get streamed answers with clickable citations, and
              only ever see the documents you have access to.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-2.5">
              <Link
                href="/signin"
                className="rounded-sm bg-ink px-4 py-2 text-[13px] font-medium text-paper transition-colors hover:bg-ink/90"
              >
                Get started
              </Link>
              <Link
                href="/signin"
                className="rounded-sm border border-hairline bg-paper px-4 py-2 text-[13px] font-medium text-ink transition-colors hover:border-ink"
              >
                Sign in
              </Link>
            </div>
          </div>
          <HeroAnswer />
        </section>

        <Section id="how-it-works" n="01" title="How it works" lede="Three steps from a file on your desk to an answer that shows its work.">
          <ol className="flex flex-col">
            {STEPS.map((step, i) => (
              <li key={step.title} className="grid grid-cols-[32px_180px_1fr] items-baseline gap-x-4 border-t border-hairline py-5 last:border-b">
                <span aria-hidden="true" className="mono text-[12px] font-medium text-ledger">
                  {i + 1}
                </span>
                <h3 className="text-[14px] font-medium leading-[22px] text-ink">{step.title}</h3>
                <p className="text-[14px] leading-[22px] text-ink-muted">{step.body}</p>
              </li>
            ))}
          </ol>
        </Section>

        <Section
          id="who-sees-what"
          n="02"
          title="Who sees what"
          lede="Pane checks access on every request, so a search can only return passages of documents you own or that were shared with you."
        >
          <dl className="flex flex-col">
            <div className="grid grid-cols-[1fr_1.4fr] gap-x-6 border-b border-rule pb-3 mono text-[11px] text-ink-muted">
              <dt className="font-medium">Document</dt>
              <dd className="font-medium">Who can see it</dd>
            </div>
            {ACCESS.map((row) => (
              <div key={row.who} className="grid grid-cols-[1fr_1.4fr] items-baseline gap-x-6 border-b border-hairline py-4">
                <dt className="text-[14px] font-medium leading-[22px] text-ink">{row.who}</dt>
                <dd className={row.muted ? "text-[14px] leading-[22px] text-ink-muted" : "text-[14px] leading-[22px] text-ink"}>
                  {row.can}
                </dd>
              </div>
            ))}
          </dl>
        </Section>
      </main>

      <footer className="mx-auto mt-20 flex w-full max-w-6xl items-center justify-between border-t border-rule px-6 py-6">
        <a
          href="https://github.com/AIB1TAL0S/pane"
          className="text-[13px] font-medium text-ink underline underline-hairline underline-offset-4 hover:text-ink-muted"
        >
          Open source on GitHub
        </a>
        <div className="flex items-center gap-2">
          <Link href="/signin" className="px-2.5 py-1 text-[13px] font-medium text-ink-muted hover:text-ink">
            Sign in
          </Link>
          <Link
            href="/signin"
            className="rounded-sm bg-ink px-3.5 py-1.5 text-[13px] font-medium text-paper transition-colors hover:bg-ink/90"
          >
            Get started
          </Link>
        </div>
      </footer>
    </div>
  );
}
