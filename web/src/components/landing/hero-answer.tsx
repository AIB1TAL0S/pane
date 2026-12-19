import { Lock, Users } from "lucide-react";

/** A numbered citation marker, styled by the same `.citation-chip` rule as a real answer. */
function Mark({ n }: { n: number }) {
  return <span className="citation-chip">{n}</span>;
}

/**
 * The product as its first impression: one question, one streamed answer whose markers point
 * at the pages it came from, and the documents it was allowed to read. Static markup, so it
 * renders with scripting off. Illustrative content: the names and pages are samples.
 */
export function HeroAnswer() {
  return (
    <figure className="hero-answer glass">
      <ul className="flex flex-col gap-3">
        <li className="hero-bubble self-end rounded-2xl bg-secondary px-4 py-2.5 text-sm leading-relaxed text-secondary-foreground">
          What does the lease say about ending it early?
        </li>
        <li className="hero-bubble px-4 py-2.5 text-sm leading-relaxed">
          <p>
            The lease runs 36 months and can be ended early only by mutual agreement or when
            the building is sold. Either way the landlord needs 60 days of written notice.
            <Mark n={1} /> <Mark n={2} />
          </p>
          <ol className="mt-3 flex flex-col gap-1.5 border-t border-border pt-3 text-muted-foreground">
            <li className="flex items-center gap-2">
              <Mark n={1} />
              <span>
                Riverside lease 2026.pdf <span className="text-foreground">p. 7</span>
              </span>
            </li>
            <li className="flex items-center gap-2">
              <Mark n={2} />
              <span>
                Facilities handbook.pdf <span className="text-foreground">p. 12</span>
              </span>
            </li>
          </ol>
        </li>
      </ul>
      <figcaption className="hero-answer__docs mt-4 border-t border-border pt-4">
        <p className="text-muted-foreground">Read from these documents</p>
        <ul className="mt-2 flex flex-wrap items-center gap-2">
          <li className="flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-xs font-medium text-foreground">
            <Lock aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
            Riverside lease 2026.pdf
            <span className="text-muted-foreground">(yours)</span>
          </li>
          <li className="flex items-center gap-1.5 rounded-full bg-muted px-3 py-1 text-xs font-medium text-foreground">
            <Users aria-hidden="true" className="size-3.5 shrink-0 text-muted-foreground" />
            Facilities handbook.pdf
            <span className="text-muted-foreground">(shared with you)</span>
          </li>
        </ul>
      </figcaption>
    </figure>
  );
}
