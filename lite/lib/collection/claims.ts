/**
 * Claims offered for a map come only from a paper's abstract and introduction
 * (lite PRD L-3) and are read from the paper's PDF in this browser; nothing
 * new is stored beyond the paper record, and nothing leaves the machine.
 *
 * Two readers fill the stored claims of a paper:
 *
 * - The typesetting of the PDF (`claimsFromTypesetLines`): pdf.js reports the
 *   font and size of every run of every line. A line's own typing is the one
 *   that carries most of its characters. A heading is what is typeset
 *   differently from the body, or a numbered line whose text is only a
 *   heading; its typesetting is taken from the heading label alone. A
 *   section's prose typing is read from the first prose after the label,
 *   raised to the size that carries most of the section's text when that is
 *   larger; only lines set like that are offered, so notes (smaller, such as
 *   footnotes and page footers) and author blocks (larger) are never offered.
 *   A section ends at a line set unlike the prose that is set like its
 *   heading or larger, or that opens with a run set like the heading after a
 *   finished sentence; when the label is set exactly like its prose, only a
 *   larger line, the Introduction or a full-line section name set unlike the
 *   prose ends it. Length and closing punctuation play no part.
 * - The text rules (`extractClaims`), for papers saved before claims were
 *   stored and for PDFs whose headings are set exactly like the body. They
 *   never match only the first word of a line: a section ends at the next
 *   section number, at a known section name that fills the line, or at a
 *   short line standing between a finished sentence and a new one.
 *
 * Both readers split the regions into whole sentences without cutting inside
 * decimals ("28.4") or citations ("Vaswani et al., 2017").
 */
import type { Claim } from "./records";
import { type TypesetLine, exactSize, sameSize, SIZE_EPSILON } from "./lines";

/** At most this many claims are offered per paper. */
export const MAX_OFFERED_CLAIMS = 12;
/** A claim is a full sentence, not a heading or a fragment. */
export const MIN_CLAIM_CHARACTERS = 40;
export const MAX_CLAIM_CHARACTERS = 400;
/** The text rules read a bounded region, so a misread body cannot grow without bound. */
const MAX_REGION_CHARACTERS = 3_000;
/** The typesetting identifies the regions, so they may be read in full. */
const MAX_TYPESET_REGION_CHARACTERS = 12_000;

/**
 * The abstract set on its own heading line: only that word, optionally numbered and marked. A space
 * may separate letters (small capitals are typeset letter by letter), and only a whole word counts:
 * a body sentence that merely begins with the word "Abstract" is prose, not the section heading.
 */
const ABSTRACT_HEADING_LINE = /^\s*(?:(?:\d{1,2}(?:\.\d{1,2})*[.)]?\s*|[ivxlc]{1,4}[.)]\s+))?(?:a ?b ?s ?t ?r ?a ?c ?t)\s*[:.;\-–—]?\s*$/i;
/** The abstract set on its heading line with its text: an explicit separator, then the text ("Abstract: …"). */
const ABSTRACT_INLINE_LINE = /^\s*(?:\d{1,2}(?:\.\d{1,2})*[.)]?\s+)?(?:a ?b ?s ?t ?r ?a ?c ?t)\b\s*[:.;\-–—]\s*(.+)$/i;
/** An introduction heading line: only that word (optionally numbered, marked, letters spaced). */
const INTRODUCTION_LINE = /^\s*(?:(?:\d{1,2}(?:\.\d{1,2})*[.)]?\s*|[ivxlc]{1,4}[.)]\s+))?(?:i ?n ?t ?r ?o ?d ?u ?c ?t ?i ?o ?n)\s*[:.;\-–—]?\s*$/i;
/** The next section number ("2. Methods", "2.1 Details") ends a region read by the text rules. Whole years ("2018)") do not match. */
const NEXT_SECTION_NUMBER_LINE = /^\s*(?:(?:\d{1,2}(?:\.\d{1,2})*[.)])|(?:[ivxlc]{1,4}[.)]))\s/;

/** Section names that end a region when one of them fills the whole line. An introduction or abstract line ends any section read before it. */
const SECTION_NAMES = [
  "abstract", "introduction", "related works", "related work", "background", "methods", "method", "materials and methods",
  "materials & methods", "methods and materials", "experimental",
  "empirical evaluation", "results and discussion", "results", "discussion",
  "conclusions", "conclusion", "summary", "overview", "approach", "keywords", "index terms",
  "references", "acknowledgments", "acknowledgements", "acknowledgment", "acknowledgement",
  "appendix", "appendices", "authors' contributions", "funding", "declarations", "literature cited",
];

/**
 * Claims of a paper by the text rules of its extracted text. Papers whose
 * claims were never read this way (saved before claims were stored) are
 * offered their claims from here.
 */
export function extractClaims(text: string): Claim[] {
  if (!text || text.length < MIN_CLAIM_CHARACTERS) return [];
  const all = text.split("\n");
  const abstract = findTextSection(all, ABSTRACT_HEADING_LINE, ABSTRACT_INLINE_LINE);
  const introduction = findTextSection(all, INTRODUCTION_LINE, null);
  if (!abstract && !introduction) return [];

  const boundaries = textRulesBoundaries(all);
  let sentences: string[];
  if (abstract) {
    const abstractRegion = textRulesRegion(all, abstract.line, boundaries, abstract.inline);
    const introRegion = introduction ? textRulesRegion(all, introduction.line, boundaries, "") : "";
    sentences = [...sentencesOf(abstractRegion), ...sentencesOf(introRegion)];
  } else {
    sentences = sentencesOf(textRulesRegion(all, introduction!.line, boundaries, ""));
  }
  return collectClaims(sentences);
}

/** True when a paper read the new way stores its claims; false runs the text rules over the text. */
export function claimsForPaper(paper: { claims?: Claim[]; claimsSource?: string | null; text: string }): Claim[] {
  if (paper.claimsSource) return Array.isArray(paper.claims) ? paper.claims : [];
  return extractClaims(paper.text);
}

// ---- shared sentence handling --------------------------------------------

/** A short stable id, so the same claim keeps its id (and its review choices) across reloads and re-checks. */
export function claimId(text: string): string {
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = ((((hash << 5) + hash) >>> 0) + text.charCodeAt(i)) >>> 0;
  return `claim-${hash.toString(36)}`;
}

function isClaim(sentence: string): boolean {
  // Headings and author lists are short or capitalised; a claim is a written sentence.
  return (
    sentence.length >= MIN_CLAIM_CHARACTERS &&
    sentence.length <= MAX_CLAIM_CHARACTERS &&
    /\p{L}/u.test(sentence) &&
    /\p{Ll}/u.test(sentence)
  );
}

/** Collects sentences into claims, in order, deduplicated, at most MAX_OFFERED_CLAIMS of them. */
function collectClaims(sentences: readonly string[]): Claim[] {
  const claims: Claim[] = [];
  const seen = new Set<string>();
  for (const sentence of sentences.filter(isClaim)) {
    const key = sentence.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    claims.push({ id: claimId(sentence), text: sentence });
    if (claims.length >= MAX_OFFERED_CLAIMS) break;
  }
  return claims;
}

/**
 * Splits a flow of text into whole sentences. A period inside a number
 * ("28.4") or before a closing citation mark followed by text ("2017).") is
 * part of the sentence; a fragment that starts with a lower-case letter, a
 * "(" or a "[" ("e.g.", "et al.") joins the sentence before it. A mark inside
 * a parenthesis that opens and closes in the text ("(J. Smith et al., 2017)")
 * ends no sentence: the citation is one part of the sentence around it. A
 * "(" that is never closed holds no sentence open.
 */
export function sentencesOf(region: string, prose = false): string[] {
  const flows: string[] = [];
  let buffer = "";
  for (const raw of region.replace(/[\r\f]+/g, "\n").split("\n")) {
    const line = raw.trim();
    if (!line) {
      if (buffer) flows.push(buffer);
      buffer = "";
      continue;
    }
    // In a region the typesetting already delimited, an interior line is
    // prose: a short capitalised continuation of a column line is common
    // ("… called BERT, which stands for" / "Bidirectional Encoder
    // Representations from …") and is not a heading.
    if (!prose && isHeadingLine(line)) {
      if (buffer) flows.push(buffer);
      buffer = "";
      flows.push(line);
    } else {
      buffer = buffer ? `${buffer} ${line}` : line;
    }
  }
  if (buffer) flows.push(buffer);

  const sentences: string[] = [];
  for (const flow of flows) {
    for (const part of splitSentences(flow)) {
      const sentence = part.trim();
      if (!sentence) continue;
      if (sentences.length && /^[a-z([]/.test(sentence)) sentences[sentences.length - 1] += ` ${sentence}`;
      else sentences.push(sentence);
    }
  }
  return sentences;
}

const CLOSING = /["')\]]+/;

/**
 * Scans one text flow for sentence boundaries. A mark ends a sentence only
 * when whitespace (or the end of the text) follows — so a mark inside a
 * number ("28.4") or before a figure ("v2.1") is never a boundary. Closing
 * quote and bracket marks ("2017).") end with their sentence. A mark inside a
 * parenthesis that opens and closes in the text never ends a sentence, so a
 * parenthetical citation stays whole ("(J. Smith et al., 2017)."); a "(" that
 * is never closed holds no sentence open.
 */
function splitSentences(flow: string): string[] {
  const sentences: string[] = [];
  let start = 0;
  let open = 0;
  const matched = matchedParentheses(flow);
  for (let i = 0; i < flow.length; i++) {
    const character = flow[i];
    if (character === "(") {
      if (matched.has(i)) open++;
      continue;
    }
    if (character === ")") {
      if (open > 0) open--;
      continue;
    }
    if (open > 0) continue; // inside a citation or other parenthesis
    if (!/[.!?]/.test(character)) continue;
    let end = i + 1;
    while (end < flow.length && /[.!?]/.test(flow[end])) end++;
    const closing = CLOSING.exec(flow.slice(end));
    if (closing && closing.index === 0) end += closing[0].length;
    if (end < flow.length && !/\s/.test(flow[end])) continue;
    sentences.push(flow.slice(start, end));
    start = end;
    i = end - 1;
  }
  if (start < flow.length) sentences.push(flow.slice(start));
  return sentences;
}

/** The positions of "(" that a later ")" closes in the same flow: only those hold a sentence open. */
function matchedParentheses(flow: string): Set<number> {
  const matched = new Set<number>();
  const stack: number[] = [];
  for (let i = 0; i < flow.length; i++) {
    if (flow[i] === "(") stack.push(i);
    else if (flow[i] === ")" && stack.length) matched.add(stack.pop()!);
  }
  return matched;
}

/** A short capitalised line without terminal punctuation reads as a heading or title, not prose. */
function isHeadingLine(line: string): boolean {
  return line.length > 0 && line.length <= 60 && /^[A-Z(]/.test(line) && !/[.!?]["')\]]?$/.test(line);
}

// ---- the text rules --------------------------------------------------------

type TextSection = { line: number; inline: string };

function findTextSection(all: readonly string[], heading: RegExp, inline: RegExp | null): TextSection | null {
  for (let i = 0; i < all.length; i++) {
    const line = all[i] ?? "";
    // An explicit separator is required before inline abstract text
    // ("Abstract: …"), and any text after the separator is kept — including a
    // short one-sentence abstract. A heading without text ("Abstract") just
    // starts the section; decoration with extra words matches neither.
    const onLine = inline ? inline.exec(line)?.[1]?.trim() : null;
    if (onLine) return { line: i, inline: onLine };
    if (heading.test(line)) return { line: i, inline: "" };
  }
  return null;
}

/**
 * Where each line ends a region, for the text rules: at a section number, at a
 * known section name that fills the line, or at a short heading line standing
 * between a finished sentence and a new one. Nothing matches only the first
 * word of a line.
 */
function textRulesBoundaries(all: readonly string[]): boolean[] {
  const finished = (line: string) => /[.!?]["')\]]?$/.test(line.trim());
  return all.map((_, i) => {
    const line = (all[i] ?? "").trim();
    const previous = (all[i - 1] ?? "").trim();
    if (NEXT_SECTION_NUMBER_LINE.test(line)) return true;
    if (sectionNameFillsLine(line)) return true;
    if (isHeadingLine(line) || isPunctuatedHeading(line)) return finished(previous);
    return false;
  });
}

function sectionNameFillsLine(line: string): boolean {
  const cleaned = line
    // A number may open a section name with or without a mark ("1 Introduction", "2. Methods");
    // a decimal that continues into words ("2.1 million people") is stripped to "million people"
    // and never matches a section name, so it does not cut a region.
    .replace(/^\s*(?:\d{1,2}(?:\.\d{1,2})*[.)]?|[ivxlc]{1,4}[.)])\s+/i, "")
    .replace(/\s+/g, " ")
    .replace(/[.:;]+$/, "")
    .trim()
    .toLowerCase();
  return SECTION_NAMES.includes(cleaned);
}

function textRulesRegion(all: readonly string[], startLine: number, boundaries: readonly boolean[], inline: string): string {
  let region = inline ? `${inline}\n` : "";
  for (let i = startLine + 1; i < all.length; i++) {
    if (boundaries[i]) break;
    region += all[i] + "\n";
    if (region.length >= MAX_REGION_CHARACTERS) break;
  }
  return region;
}

/** A short capitalised line with terminal punctuation: a heading, not a complete sentence. */
function isPunctuatedHeading(line: string): boolean {
  return (
    line.length >= 1 &&
    line.length < MIN_CLAIM_CHARACTERS &&
    /^[A-Z(]/.test(line) &&
    /[.!?]["')\]]?$/.test(line)
  );
}

// ---- the typesetting rules --------------------------------------------------

/**
 * The claims of one paper from the typeset lines of its PDF: returns `null`
 * when no abstract or introduction can be placed by its typesetting (the
 * caller then falls back to the text rules), and otherwise the claims of its
 * abstract and introduction, in reading order, at most MAX_OFFERED_CLAIMS of
 * them, deduplicated.
 */
export function claimsFromTypesetLines(lines: readonly TypesetLine[]): Claim[] | null {
  if (lines.length === 0) return null;
  const body = bodyTyping(lines);
  if (!body) return null;

  // A heading that is set exactly like the body (and not numbered) was never
  // really identified by the typesetting. Such a section cannot be delimited
  // by its typesetting either — the very first body line is typeset like it —
  // so when its region comes out empty the caller falls back to the text
  // rules; otherwise the typeset reading is kept.
  const abstract = findTypesetSection(lines, body, ABSTRACT_HEADING_LINE, ABSTRACT_INLINE_LINE, INTRODUCTION_LINE);
  const introduction = findTypesetSection(lines, body, INTRODUCTION_LINE, null, null);
  const sections = [abstract, introduction].filter((section) => section !== null).sort((a, b) => a.line - b.line);
  if (!sections.length) return null;
  if (sections.some((section) => section.bodyTypedHead && !section.region.trim())) return null;

  let claims: Claim[] = [];
  for (const section of sections) claims = mergeClaims(claims, collectClaims(sentencesOf(section.region, true)));
  return claims;
}

/** Merges two claim lists in order, by id, with no duplicates, and keeps the offer within its cap. */
function mergeClaims(into: readonly Claim[], extra: readonly Claim[]): Claim[] {
  const merged = [...into, ...extra.filter((claim) => !into.some((kept) => kept.id === claim.id))];
  return merged.slice(0, MAX_OFFERED_CLAIMS);
}

function findTypesetSection(
  lines: readonly TypesetLine[],
  body: { size: number; font: string },
  heading: RegExp,
  inline: RegExp | null,
  extraEnd: RegExp | null,
): { line: number; region: string; bodyTypedHead: boolean } | null {
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? { text: "", size: 0, font: "", runs: [], spans: [], y: 0 };
    // "Abstract: …" carries its text on the heading line; its words, set like
    // a heading, start the section either way.
    const match = inline ? inline.exec(line.text) : null;
    const onLine = match ? (match[1]?.trim() ?? "") : undefined;
    if (onLine !== undefined || (heading.test(line.text) && isTypesetHeading(line, body))) {
      // The heading's typesetting is the label's own: the part of the line
      // before the prose, for an inline abstract, or the whole heading line.
      let label: { size: number; font: string };
      let afterLabel: { size: number; font: string } | null;
      if (onLine !== undefined && match) {
        const proseStart = match.index + match[0].length - match[1].length;
        label = dominantTypingOfRange(line, 0, proseStart) ?? { size: line.size, font: line.font };
        afterLabel = onLine ? dominantTypingOfRange(line, proseStart, line.text.length) : null;
      } else {
        label = { size: line.size, font: line.font };
        afterLabel = null; // decided below from the first prose line after the heading
      }
      // A label set exactly like its prose is no separator: every prose line
      // is set like the "heading", so the section ends only at a larger line,
      // the Introduction line or a full-line section name set unlike the prose.
      const relaxed =
        afterLabel !== null && sameSize(label.size, afterLabel.size) && label.font === afterLabel.font;
      const region = typesetRegion(lines, i, label, extraEnd, onLine ?? "", afterLabel, relaxed);
      return {
        line: i,
        region,
        // A head that would not be a heading without its number: every one of
        // its runs is set exactly like the body.
        bodyTypedHead: onLine === undefined && line.runs.every((run) => sameSize(run.size, body.size) && run.font === body.font),
      };
    }
  }
  return null;
}

/** The typing that carries most of a line's characters between two of its text offsets. */
function dominantTypingOfRange(
  line: TypesetLine,
  start: number,
  end: number,
): { size: number; font: string } | null {
  if (end <= start) return null;
  const byKey = new Map<string, { size: number; font: string; chars: number }>();
  line.runs.forEach((run, index) => {
    const span = line.spans[index];
    if (!span) return;
    const from = Math.max(span.start, start);
    const to = Math.min(span.end, end);
    if (to <= from) return;
    const key = `${run.font}@\u0000${run.size.toFixed(1)}`;
    const entry = byKey.get(key) ?? { size: run.size, font: run.font, chars: 0 };
    entry.chars += to - from;
    byKey.set(key, entry);
  });
  let best: { size: number; font: string } | null = null;
  let bestChars = -1;
  for (const entry of byKey.values()) {
    if (entry.chars > bestChars) {
      best = { size: entry.size, font: entry.font };
      bestChars = entry.chars;
    }
  }
  return best;
}

/** Only the section word, optionally numbered and marked, and set unlike the body — or numbered. */
function isTypesetHeading(line: TypesetLine, body: { size: number; font: string }): boolean {
  const numbered = /^\s*(?:\d{1,2}(?:\.\d{1,2})*[.)]?|[ivxlc]{1,4}[.)])\s/i.test(line.text);
  // A heading is set unlike the body: one of its runs is (a small-capital
  // ending is enough), or the line is numbered and its text is only a heading.
  const unlikeBody = !line.runs.every((run) => sameSize(run.size, body.size) && run.font === body.font);
  return numbered || unlikeBody;
}

/**
 * The lines of a section: from its heading line's own text (for an inline
 * abstract) and after its heading.
 *
 * The prose typing is known from the first prose after the label — the rest
 * of the heading line for "Abstract: …", otherwise the first prose line below
 * the heading — and grows to the size that carries most of the section's text
 * when that is larger, so two short note lines set smaller cannot make
 * themselves the section's prose by carrying more characters.
 *
 * The section ends at a line set unlike the prose that carries one of its
 * runs set like the heading or larger than both heading and prose, or at a
 * line that opens with a run set like the heading after a finished sentence.
 * A line that carries prose-set text belongs to the section however it ends,
 * its words being part of a sentence. A label set exactly like its prose
 * (relaxed) ends its section only at a larger line, the Introduction line or
 * a full-line section name set unlike the prose.
 *
 * Of the lines collected, only those set like the prose are offered: smaller
 * lines are notes (footnotes, footers), larger ones are author blocks.
 */
function typesetRegion(
  lines: readonly TypesetLine[],
  headIndex: number,
  head: { size: number; font: string },
  extraEnd: RegExp | null,
  inline: string,
  afterLabel: { size: number; font: string } | null,
  relaxed: boolean,
): string {
  // The first prose after the label, for a section opened by its own heading
  // line: the first line below the heading that is prose — the first
  // non-empty line that is not set like the heading itself. A heading may be
  // set smaller than its prose ("Abstract" in small caps above 10 pt text) or
  // larger; a heading set exactly like its prose is handled by `relaxed`
  // below, not here. What carries most of the section's text can still raise
  // the prose size (a note set below the first prose never does).
  let prose: { size: number; font: string } | null = afterLabel ? { ...afterLabel } : null;
  if (!prose) {
    for (let i = headIndex + 1; i < lines.length; i++) {
      const candidate = lines[i] ?? { text: "", size: 0, font: "", runs: [], spans: [], y: 0 };
      if (!candidate.text || isFractionSubheading(candidate.text)) continue;
      if (candidate.runs.every((run) => exactSize(run.size, head.size) && run.font === head.font)) break;
      prose = { size: candidate.size, font: candidate.font };
      break;
    }
  }

  // The region's text: the inline abstract opens it on the heading line; then
  // the collected lines, filtered at the end to the prose's size.
  const texts: string[] = [];
  const collected: { line: TypesetLine; drop: boolean }[] = [];
  const weights = new Map<string, { size: number; font: string; chars: number }>();
  const addWeight = (size: number, font: string, chars: number) => {
    const key = `${font}@\u0000${size.toFixed(1)}`;
    const entry = weights.get(key) ?? { size, font, chars: 0 };
    entry.chars += chars;
    weights.set(key, entry);
  };
  if (inline) addWeight(afterLabel?.size ?? head.size, afterLabel?.font ?? head.font, inline.length);

  // The collected text as a section flow, so "after a finished sentence" can
  // be read off the section so far.
  let kept = inline;
  let finished = /[.!?]["')\]]*$/.test(kept.trim());
  const limit = MAX_TYPESET_REGION_CHARACTERS - (inline ? inline.length : 0);
  for (let i = headIndex + 1; i < lines.length; i++) {
    const line = lines[i] ?? { text: "", size: 0, font: "", runs: [], spans: [], y: 0 };
    if (!line.text) continue;
    if (isFractionSubheading(line.text)) continue;
    if (endsTypesetSection(line, head, prose, extraEnd, relaxed, finished)) break;
    collected.push({ line, drop: false });
    addWeight(line.size, line.font, line.text.length);
    kept = kept ? `${kept}\n${line.text}` : line.text;
    finished = /[.!?]["')\]]*$/.test(line.text);
    if (collected.reduce((sum, item) => sum + item.line.text.length, 0) >= limit) break;
  }

  // The size that carries most of the section's text, against the first
  // prose's typing: the larger of the two is the section's prose size, so
  // notes that carry more characters than the prose above them stay notes.
  if (prose) {
    let best: { size: number; font: string } | null = null;
    let bestChars = -1;
    for (const entry of weights.values()) if (entry.chars > bestChars) { best = entry; bestChars = entry.chars; }
    if (best && best.size > prose.size + SIZE_EPSILON) prose = { size: best.size, font: best.font };
  }

  if (inline) texts.push(inline); // The abstract starts on its heading line: its own text is region text.
  for (const { line } of collected) {
    // A note (smaller) or an author block (larger) is set unlike the prose;
    // only lines set like it are section prose.
    if (!prose || !sameSize(line.size, prose.size)) continue;
    texts.push(line.text);
  }
  return texts.join("\n");
}

/** The line holds only a fraction-numbered subheading ("2.1 Motivation"), which neither continues nor ends the section. */
function isFractionSubheading(text: string): boolean {
  return text.length <= 60 && /^\s*\d{1,2}\.\d{1,2}(?:[.)][\s)]*|[\s(])/.test(text);
}

/**
 * True when this line ends a section.
 *
 * Normally: a line that carries none of the prose's typing (so no sentence
 * continues into it) and one of whose runs is set like the section's heading,
 * or larger than both heading and prose; or a line that opens with a run set
 * like the heading once the section's sentence is finished ("Index Terms—…").
 * A run set smaller than the heading (a footnote under the section) never
 * ends it; nothing below the prose's size is prose, so small lines inside the
 * section are dropped rather than ending anything.
 *
 * When the label is set exactly like the prose (relaxed), only a larger line,
 * the Introduction line or a full-line section name set unlike the prose ends.
 */
function endsTypesetSection(
  line: TypesetLine,
  head: { size: number; font: string },
  prose: { size: number; font: string } | null,
  extraEnd: RegExp | null,
  relaxed: boolean,
  finished: boolean,
): boolean {
  if (extraEnd ? extraEnd.test(line.text) : false) return true;
  if (relaxed) {
    if (!prose) return false;
    if (
      line.runs.some((run) => run.size > prose.size + SIZE_EPSILON) ||
      line.size > prose.size + SIZE_EPSILON
    ) {
      return true;
    }
    if (
      sectionNameFillsLine(line.text) &&
      !line.runs.every((run) => sameSize(run.size, prose.size) && run.font === prose.font)
    ) {
      return true;
    }
    return false;
  }
  // No line of this section's prose is known yet: a line set like the heading,
  // or larger than it, is a boundary for sure.
  const likeProse =
    prose !== null &&
    line.runs.some((run) => sameSize(run.size, prose.size) && run.font === prose.font);
  if (!likeProse) {
    if (
      line.runs.some(
        (run) =>
          (exactSize(run.size, head.size) && run.font === head.font) ||
          (prose !== null
            ? run.size > head.size + SIZE_EPSILON && run.size > prose.size + SIZE_EPSILON
            : run.size > head.size + SIZE_EPSILON),
      )
    ) {
      return true;
    }
  }
  // "Index Terms—…": the line opens with the heading's own typesetting after
  // the section's sentence is finished.
  const opener = line.runs[0];
  if (opener && exactSize(opener.size, head.size) && opener.font === head.font && finished) return true;
  return false;
}

/** The document's body typesetting: the font, at its size, that carries the most text. */
export function bodyTyping(lines: readonly TypesetLine[]): { size: number; font: string } | null {
  // Weighted by characters carried, so short headings and titles never tip
  // the balance: the body of even a narrow-column paper has more lines than
  // every heading of it together.
  const byKey = new Map<string, { size: number; font: string; chars: number }>();
  for (const line of lines) {
    const key = `${line.font}@\u0000${line.size.toFixed(1)}`;
    const entry = byKey.get(key) ?? { size: line.size, font: line.font, chars: 0 };
    entry.chars += line.text.length;
    byKey.set(key, entry);
  }
  let best: { size: number; font: string; chars: number } | null = null;
  for (const entry of byKey.values()) if (!best || entry.chars > best.chars) best = entry;
  return best ? { size: best.size, font: best.font } : null;
}
