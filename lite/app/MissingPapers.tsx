/** How many titles are listed before the rest are only counted. */
const LISTED = 5;

/** Explains why Find evidence is off for a map whose papers are not here, and how to get it back. */
export default function MissingPapers({
  id,
  missing,
  rootId,
}: {
  id: string;
  missing: readonly { id: string; title: string }[];
  /** The paper the map starts from, or null for a map of the user's own claim. */
  rootId: string | null;
}) {
  if (missing.length === 0) return null;
  const more = missing.length - LISTED;
  return (
    <div id={id} className="notice" data-testid="missing-papers">
      <p>
        <strong>Find evidence is unavailable</strong> because {missing.length === 1 ? "a paper" : `${missing.length} papers`} of
        this map {missing.length === 1 ? "is" : "are"} not in your collection in this browser:
      </p>
      <ul>
        {missing.slice(0, LISTED).map((paper) => (
          <li key={paper.id}>{paper.title}</li>
        ))}
        {more > 0 ? <li>and {more} more</li> : null}
      </ul>
      <p>
        A map file holds quotes and paper titles, not the papers&apos; text, so the quotes from these papers are shown as they
        were saved. To use Find evidence again, add the same PDF files under <strong>Your papers</strong>. It comes back when
        they are ready.
        {missing.some((paper) => paper.id !== rootId)
          ? " If you no longer have a paper that links here, you can remove its links instead."
          : null}
      </p>
    </div>
  );
}

/** Marks a quote that could not be checked, because its paper is not here. */
export function NotCheckedNote() {
  return (
    <p className="muted small" data-testid="link-not-checked">
      From a map file. This paper is not in your collection, so the quote is not checked here.
    </p>
  );
}
