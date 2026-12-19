import type { Metadata } from "next";
import Link from "next/link";
import { HeroAnswer } from "@/components/landing/hero-answer";
import { ThemeToggle } from "@/components/pane/theme-toggle";
import { Button } from "@/components/ui/button";
import "./landing.css";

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

/* Quoted from supabase/migrations/0001_schema.sql. */
const POLICY = `create policy chunks_select on public.chunks for select
  to authenticated using (public.has_access(document_id));`;

/* `public.has_access(doc)` is true only for a row in `document_access`; ingest writes the
   owner's row and sharing adds a `viewer` row (docs/design.md). */
const ACCESS = [
  { who: "A document you uploaded", can: "You, and anyone you share it with." },
  { who: "A document shared with you", can: "You, like one of your own." },
  { who: "Everyone else's documents", can: "Not retrievable by you, not even as a search result." },
] as const;

export default function LandingPage() {
  return (
    <>
      <div className="backdrop" />
      <header className="landing-header">
        <nav aria-label="Main" className="landing-container flex items-center justify-between py-4">
          <Link href="/" className="landing-wordmark">
            Pane
            <span className="sr-only"> home</span>
          </Link>
          <div className="flex items-center gap-1">
            <Button variant="ghost" asChild>
              <Link href="/signin">Sign in</Link>
            </Button>
            <Button asChild>
              <Link href="/signup">Create account</Link>
            </Button>
            <ThemeToggle />
          </div>
        </nav>
      </header>

      <main id="content">
        <section className="landing-container grid items-center gap-10 py-10 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.15fr)] lg:gap-14 lg:py-8">
          <div>
            <h1 className="landing-display">
              Ask your documents. Answers you can check.
            </h1>
            <p className="landing-lede mt-5 max-w-xl">
              Upload documents, ask questions, get streamed answers with clickable citations, and
              only ever see the documents you have access to.
            </p>
            <div className="mt-8 flex flex-wrap items-center gap-3">
              <Button size="lg" asChild>
                <Link href="/signup">Create account</Link>
              </Button>
              <Button size="lg" variant="outline" asChild>
                <Link href="/signin">Sign in</Link>
              </Button>
            </div>
          </div>
          <HeroAnswer />
        </section>

        <section aria-labelledby="how-it-works" className="landing-container py-14 lg:py-20">
          <div className="max-w-xl">
            <h2 id="how-it-works" className="landing-display landing-display--sub">
              How it works
            </h2>
            <p className="landing-lede mt-4">
              Three steps from a file on your desk to an answer that shows its work.
            </p>
          </div>
          <ol className="landing-steps mt-10 grid gap-10 md:grid-cols-3 md:gap-8">
            {STEPS.map((step, i) => (
              <li key={step.title} className="landing-step">
                <span aria-hidden="true" className="landing-step__num">
                  {i + 1}
                </span>
                <h3 className="mt-2 text-lg font-semibold tracking-tight">{step.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-muted-foreground">{step.body}</p>
              </li>
            ))}
          </ol>
        </section>

        <section aria-labelledby="access" className="landing-container py-14 lg:py-20">
          <div className="grid items-center gap-10 lg:grid-cols-2 lg:gap-16">
            <div>
              <h2 id="access" className="landing-display landing-display--sub">
                Who sees what
              </h2>
              <p className="landing-lede mt-4">
                Access is enforced by Postgres row-level security, not by application code. Every
                query runs as you, so a search can only return chunks of documents you own or that
                were shared with you.
              </p>
              <dl className="landing-access mt-8">
                {ACCESS.map((row) => (
                  <div key={row.who} className="landing-access__row">
                    <dt>{row.who}</dt>
                    <dd>{row.can}</dd>
                  </div>
                ))}
              </dl>
            </div>
            <div className="landing-policy glass">
              <p className="landing-policy__label">The rule, as the database holds it</p>
              <pre className="landing-code">
                <code>{POLICY}</code>
              </pre>
            </div>
          </div>
        </section>
      </main>

      <footer className="landing-container flex flex-col items-start justify-between gap-4 border-t border-border py-8 sm:flex-row sm:items-center">
        <p className="text-sm text-muted-foreground">
          Open source on{" "}
          <a href="https://github.com/AIB1TAL0S/pane" className="landing-link">
            GitHub
          </a>
        </p>
        <nav aria-label="Footer">
          <ul className="flex items-center gap-6 text-sm">
            <li>
              <Link href="/signin" className="landing-link">
                Sign in
              </Link>
            </li>
            <li>
              <Link href="/signup" className="landing-link">
                Create account
              </Link>
            </li>
          </ul>
        </nav>
      </footer>
    </>
  );
}
