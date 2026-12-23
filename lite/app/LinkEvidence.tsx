import type { MapLink } from "../lib/map/map";
import { MATCH_WITHHELD, QUOTE_WITHHELD, REASON_WITHHELD } from "../lib/map/withheld";

/** What an evidence link shows of its paper: the quote with the model's reason, or the matching passage. */
export default function LinkEvidence({ link, paperMissing }: { link: MapLink; paperMissing: boolean }) {
  const withheld = link.kind === "judged" ? !!link.withheld?.quote : !!link.fromFile && !link.passage;
  return (
    <>
      {withheld ? (
        <p className="notice small" data-testid="link-withheld">
          {link.kind === "judged" ? QUOTE_WITHHELD : MATCH_WITHHELD}{" "}
          {paperMissing
            ? "Add the same PDF under Your papers to get it back."
            : link.kind === "judged" ? null : "Find evidence brings it back."}
        </p>
      ) : link.kind === "judged" ? (
        <blockquote data-testid="link-quote">{link.quote}</blockquote>
      ) : (
        <p className="muted small">{link.passage}</p>
      )}
      {link.kind === "judged" ? (
        <p className="muted small">{link.withheld?.reason ? REASON_WITHHELD : `Model reason: ${link.reason}`}</p>
      ) : null}
      {paperMissing && !withheld ? (
        <p className="muted small" data-testid="link-not-checked">
          From a map file. This paper is not in your collection, so the quote is not checked here.
        </p>
      ) : null}
    </>
  );
}
