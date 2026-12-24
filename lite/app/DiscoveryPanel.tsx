"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { onChange } from "../lib/changes";
import { readSearchPapers } from "../lib/collection/search-papers";
import type { LocalJudge } from "../lib/model/client";
import {
  findRelated,
  judgeRelated,
  MAX_CLAIM_LENGTH,
  RELATED_LABEL,
  type EvidenceLink,
  type RelatedLink,
} from "../lib/model/discovery";

type Results = {
  related: RelatedLink[];
  judged?: { model: LocalJudge; links: EvidenceLink[]; unverified: number };
};

export default function DiscoveryPanel({ model }: { model: LocalJudge | null }) {
  const [claim, setClaim] = useState("");
  const [results, setResults] = useState<Results | null>(null);
  const [message, setMessage] = useState("");
  const [loading, setLoading] = useState(false);
  const active = useRef<AbortController | null>(null);

  useEffect(() => () => active.current?.abort(), []);

  useEffect(
    () =>
      onChange((change) => {
        if (change.kind !== "paper-deleted") return;
        // The results may name the deleted paper, and a running search still reads it.
        active.current?.abort();
        setResults(null);
        setLoading(false);
      }),
    [],
  );

  async function search(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const query = claim.trim();
    if (!query) return;

    active.current?.abort();
    const controller = new AbortController();
    active.current = controller;
    setResults(null);
    setMessage("");
    setLoading(true);

    try {
      const papers = await readSearchPapers();
      if (controller.signal.aborted) return;
      if (papers.length === 0) {
        setMessage("No processed papers are saved in this browser yet.");
        return;
      }
      const related = findRelated(query, papers);
      setResults({ related });

      if (model && related.length) {
        const judged = await judgeRelated(query, related, model.judge, controller.signal);
        if (!controller.signal.aborted) setResults({ related, judged: { model, ...judged } });
      }
    } catch {
      if (!controller.signal.aborted) setMessage("The saved papers could not be searched. Try again.");
    } finally {
      if (!controller.signal.aborted) setLoading(false);
    }
  }

  const judged = results?.judged?.model === model ? results?.judged : undefined;
  const links = judged?.links ?? results?.related;

  return (
    <section aria-labelledby="discovery-heading">
      <h2 id="discovery-heading">Find related papers</h2>
      <form onSubmit={search}>
        <label htmlFor="discovery-claim">Claim or keywords</label>
        <input
          id="discovery-claim"
          value={claim}
          onChange={(event) => {
            active.current?.abort();
            setClaim(event.target.value);
            setResults(null);
            setMessage("");
            setLoading(false);
          }}
          maxLength={MAX_CLAIM_LENGTH}
        />
        <button type="submit" disabled={!claim.trim()}>Search collection</button>
      </form>
      {loading ? <p role="status">{results ? "Checking matched passages with the local model…" : "Searching your collection…"}</p> : null}
      {message ? <p role="alert">{message}</p> : null}
      {judged?.unverified ? (
        <p role="status">The model could not produce a valid judgment for some matches. These links are shown by keyword.</p>
      ) : null}
      {links?.length === 0 ? <p>No related papers found.</p> : null}
      {links?.length ? (
        <ul className="evidence-results">
          {links.map((link) => (
            <li key={link.paperId}>
              <strong>{link.title}</strong>
              <p>{link.kind === "related" ? RELATED_LABEL : link.relation}</p>
              {link.kind === "judged" ? <><blockquote>{link.quote}</blockquote><p>{link.reason}</p></> : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
