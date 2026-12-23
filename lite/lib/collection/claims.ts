/**
 * Claims offered for a map come only from a paper's abstract and introduction
 * (lite PRD L-3) and are read from the paper's PDF in this browser; nothing
 * new is stored beyond the paper record, and nothing leaves the machine.
 *
 * Two readers fill the stored claims of a paper:
 *
 * - The typesetting of the PDF (`claimsFromTypesetLines`): pdf.js reports the
 *   font and size of every line, so a heading is what is typeset differently
 *   from the body, or a numbered line whose text is only a heading. A section
 *   ends at the next line typeset like its heading, or larger; length and
 *   closing punctuation play no part. Lines set smaller than a region's main
 *   text (footnotes, page footers) are never offered.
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
import { sameSize, SIZE_EPSILON, type TypesetLine } from "./lines";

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
 * part of the sentence; a fragment that starts with a lower-case letter or
 * "(" ("e.g.", "et al.") joins the sentence before it. A mark inside a
 * parenthesis that is still open ("(J. Smith et al., 2017)") ends no
 * sentence: the citation is one part of the sentence around it.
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
      if (sentences.length && /^[a-z(]/.test(sentence)) sentences[sentences.length - 1] += ` ${sentence}`;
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
 * quote and bracket marks ("2017).") end with their sentence. A mark inside
 * a parenthesis that is still open never ends a sentence, so a parenthetical
 * citation stays whole ("(J. Smith et al., 2017).").
 */
function splitSentences(flow: string): string[] {
  const sentences: string[] = [];
  let start = 0;
  let open = 0;
  for (let i = 0; i < flow.length; i++) {
    const character = flow[i];
    if (character === "(") {
      open++;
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
    const line = lines[i] ?? { text: "", size: 0, font: "", runs: [] };
    // "Abstract: …" carries its text on the heading line; its words, set like
    // a heading, start the section either way.
    const onLine = inline ? inline.exec(line.text)?.[1]?.trim() : undefined;
    if (onLine !== undefined || (heading.test(line.text) && isTypesetHeading(line, body))) {
      const region = typesetRegion(lines, i, headingKey(line), extraEnd, onLine ?? "");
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

function headingKey(line: TypesetLine): { size: number; font: string } {
  return { size: line.size, font: line.font };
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
 * abstract) and after its heading until the next line that is typeset like
 * the section's heading, or larger (a fraction-numbered subheading never ends
 * it and is not offered), with lines set smaller than the section's main text
 * (footnotes, footers) dropped.
 */
function typesetRegion(
  lines: readonly TypesetLine[],
  headIndex: number,
  head: { size: number; font: string },
  extraEnd: RegExp | null,
  inline: string,
): string {
  const headLine = lines[headIndex] ?? { text: "", size: 0, font: "", runs: [] };
  const collected: { text: string; line: TypesetLine; dropAsSubheading: boolean }[] = [];
  for (let i = headIndex + 1; i < lines.length; i++) {
    const line = lines[i] ?? { text: "", size: 0, font: "", runs: [] };
    if (!line.text) continue;
    if (isFractionSubheading(line.text)) {
      collected.push({ text: line.text, line, dropAsSubheading: true });
      continue;
    }
    if (endsTypesetSection(line, head) || (extraEnd ? extraEnd.test(line.text) : false)) break;
    collected.push({ text: line.text, line, dropAsSubheading: false });
    if (collected.reduce((sum, item) => sum + item.text.length, 0) >= MAX_TYPESET_REGION_CHARACTERS) break;
  }

  // The inline abstract is section prose too: it opens the region on the
  // section's own heading line. The line's heading part is the label
  // ("Abstract:"); the prose after it is set at the line's smallest typing —
  // a line's runs are reported largest first, and an inline label is never
  // set smaller than the prose it precedes. That prose typing, not the
  // label's largest run, is what notes under the section are measured
  // against: a footnote set below the prose stays decoration, however much
  // text it carries.
  const proseSize = headLine.runs.at(-1)?.size ?? headLine.size;
  const belowProse = (size: number) => size + SIZE_EPSILON < proseSize;
  // Without it a footnote set under a one-line inline abstract would be the
  // only counted text and would read as the main text: the main-text
  // estimate counts the inline abstract, and lines already known to sit
  // below the prose never count as the main text.
  const estimate = collected
    .filter((item) => !inline || !belowProse(item.line.size))
    .map((item) => ({ size: item.line.size, chars: item.text.length }));
  if (inline) estimate.push({ size: proseSize, chars: inline.length });
  const mainSize = mainTextSize(estimate);
  const texts: string[] = [];
  if (inline) texts.push(inline); // The abstract starts on its heading line: its own text is region text.
  for (const item of collected) {
    if (item.dropAsSubheading) continue;
    if (item.line.size + 0.05 < mainSize) continue; // footnotes and footers are set smaller
    // A line set clearly below the prose that opens the section is decoration
    // under it (a footnote below a one-line inline abstract), however much
    // text it carries — and however the label and the prose are set apart.
    if (inline && belowProse(item.line.size)) continue;
    texts.push(item.text);
  }
  return texts.join("\n");
}

/** The line holds only a fraction-numbered subheading ("2.1 Motivation"), which neither continues nor ends the section. */
function isFractionSubheading(text: string): boolean {
  return text.length <= 60 && /^\s*\d{1,2}\.\d{1,2}(?:[.)][\s)]*|[\s(])/.test(text);
}

/**
 * True when this line ends a section: one of its runs is typeset like that
 * section's heading (same size and font), or larger — so a heading that leads
 * with a full-size number still ends by its small-capital run. Length and
 * closing punctuation play no part; a run set smaller than the heading (a
 * footnote under the section) never ends it.
 */
function endsTypesetSection(line: TypesetLine, head: { size: number; font: string }): boolean {
  return line.runs.some((run) => run.size > head.size + SIZE_EPSILON || (sameSize(run.size, head.size) && run.font === head.font));
}

/** The size carrying most of the text of a region (its main text), so smaller lines are decoration. */
function mainTextSize(entries: readonly { size: number; chars: number }[]): number {
  const bySize = new Map<number, number>();
  for (const { size, chars } of entries) bySize.set(size, (bySize.get(size) ?? 0) + chars);
  let best = { size: 0, chars: -1 };
  for (const [size, chars] of bySize) if (chars > best.chars) best = { size, chars };
  return best.size;
}

/** The document's body typesetting: the font, at its size, that carries the most text. */
function bodyTyping(lines: readonly TypesetLine[]): { size: number; font: string } | null {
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
