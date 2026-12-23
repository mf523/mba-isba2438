import { describe, expect, it } from "vitest";
import { claimId, claimsForPaper, extractClaims, sentencesOf } from "../../lite/lib/collection/claims";
import { extractPdf } from "../../lite/lib/collection/extract";
import { typesetPdf, type TypesetLineSpec } from "../../lite/test-support/pdfs";

const paper = [
  "Coastal wetlands and climate",
  "",
  "Abstract",
  "Coastal wetlands retain large amounts of carbon in their soils. We measured soil carbon across ten restored marshes.",
  "Our results show that restoration increases retention within five years.",
  "",
  "1. Introduction",
  "Restored wetlands are proposed as a natural climate solution. Whether they hold carbon long enough is unclear.",
  "This study asks how restoration age changes soil carbon storage.",
  "",
  "2. Methods",
  "Soil cores were taken at three depths on each site. Carbon was measured by dry combustion.",
  "Appendix tables list the measurement protocol in full detail for replication studies.",
].join("\n");

describe("claim extraction", () => {
  it("offers claims only from the abstract and introduction", () => {
    const claims = extractClaims(paper).map((claim) => claim.text);
    expect(claims).toContain("Coastal wetlands retain large amounts of carbon in their soils.");
    expect(claims).toContain("Restored wetlands are proposed as a natural climate solution.");
    expect(claims).not.toContain("Soil cores were taken at three depths on each site.");
    expect(claims.join("\n")).not.toContain("dry combustion");
    expect(claims.join("\n")).not.toContain("Appendix tables");
  });

  it("finds the introduction under a numbered heading and stops at the next section", () => {
    const claims = extractClaims(paper).map((claim) => claim.text);
    expect(claims.length).toBeGreaterThanOrEqual(4);
    expect(claims.some((text) => text.startsWith("Restored"))).toBe(true);
  });

  it("does not take a body sentence that begins with the word Abstract for the heading", () => {
    const body = [
      "Marsh carbon monitoring",
      "Materials and Methods",
      "Abstract representations of soil samples were recorded for all plots.",
      "Sampling covered twelve restored plots over the whole study window.",
      "Results and discussion",
      "Retention differed between restored and natural marshes across the coast.",
    ].join("\n");
    // The body text has no identifiable abstract or introduction, so it offers
    // no claims — the sentence starting with "Abstract" is prose.
    expect(extractClaims(body)).toEqual([]);
  });

  it("keeps the sentence of a short inline abstract", () => {
    const short = [
      "Wetland restoration study",
      "Abstract: Wetlands retain carbon after restoration.",
      "1. Introduction",
      "Restored marshes hold more carbon below ground than drained fields.",
    ].join("\n");
    const claims = extractClaims(short).map((claim) => claim.text);
    expect(claims).toContain("Wetlands retain carbon after restoration.");
    expect(claims).toContain("Restored marshes hold more carbon below ground than drained fields.");
  });

  it("keeps a parenthetical citation whole inside its claim sentence", () => {
    const cited = "Wetland retention rises quickly after rewetting begins (J. Smith et al., 2017).";
    // The author's initial is not a sentence end: the citation stays inside
    // the sentence that carries it.
    expect(sentencesOf(`${cited} Later surveys extended that finding.`)).toEqual([
      cited,
      "Later surveys extended that finding.",
    ]);
    const paper = [
      "Soil carbon in coastal wetlands",
      "",
      "Abstract",
      cited,
      "",
      "1. Introduction",
      "Restored marshes hold that carbon longer than drained fields in every survey.",
    ].join("\n");
    const claims = extractClaims(paper).map((claim) => claim.text);
    expect(claims).toContain(cited);
    expect(claims.some((text) => text.endsWith("(J."))).toBe(false);
    expect(claims.some((text) => text.startsWith("Smith et al."))).toBe(false);
  });

  it("stops at an unnumbered section heading with terminal punctuation", () => {
    const punctuated = [
      "Soil carbon in coastal wetlands",
      "",
      "Abstract",
      "Coastal wetlands retain large amounts of carbon in their soils for many centuries of deposition.",
      "",
      "1. Introduction",
      "Restored wetlands are proposed as a natural climate solution across whole coastlines.",
      "Empirical evaluation.",
      "The evaluation showed retention increasing over twelve monitored years in total.",
    ].join("\n");
    const claims = extractClaims(punctuated).map((claim) => claim.text);
    expect(claims).toContain("Restored wetlands are proposed as a natural climate solution across whole coastlines.");
    expect(claims).not.toContain("The evaluation showed retention increasing over twelve monitored years in total.");
  });

  it("keeps the text of an inline abstract that starts on its heading line", () => {
    const inline = [
      "Wetland carbon storage survey",
      "Abstract: Coastal wetlands retain large amounts of carbon in their soils for many centuries of deposition. Restored marshes accumulate that carbon within only a few years of rewetting.",
      "1. Introduction",
      "Whether restoration reliably stores carbon is an open question in wetland science today.",
      "2. Methods",
      "Cores were taken at three depths and analysed by dry combustion on each site.",
    ].join("\n");
    const claims = extractClaims(inline).map((claim) => claim.text);
    expect(claims).toContain("Coastal wetlands retain large amounts of carbon in their soils for many centuries of deposition.");
    expect(claims).toContain("Restored marshes accumulate that carbon within only a few years of rewetting.");
    expect(claims).toContain("Whether restoration reliably stores carbon is an open question in wetland science today.");
    expect(claims.join("\n")).not.toContain("dry combustion");
  });

  it("stops at an unnumbered section boundary after the introduction", () => {
    const unnumbered = [
      "Soil carbon in coastal wetlands",
      "",
      "Abstract",
      "Coastal wetlands retain large amounts of carbon in their soils for many centuries of deposition.",
      "",
      "1. Introduction",
      "Restored wetlands are proposed as a natural climate solution across whole coastlines.",
      "Empirical evaluation",
      "The evaluation showed retention increasing over twelve monitored years in total.",
      "",
      "2. Methods",
      "Soil cores were taken at three depths on each site for the study.",
    ].join("\n");
    const claims = extractClaims(unnumbered).map((claim) => claim.text);
    expect(claims).toContain("Coastal wetlands retain large amounts of carbon in their soils for many centuries of deposition.");
    expect(claims).toContain("Restored wetlands are proposed as a natural climate solution across whole coastlines.");
    expect(claims).not.toContain("The evaluation showed retention increasing over twelve monitored years in total.");
    expect(claims).not.toContain("Soil cores were taken at three depths on each site for the study.");
  });

  it("offers nothing when the parser cannot identify the abstract or the introduction", () => {
    const body = [
      "Materials and Methods",
      "Soil cores were taken at three depths on each site and analysed by dry combustion.",
      "Results and discussion",
      "Carbon retention differed between restored and natural marshes across whole coastlines.",
    ].join("\n");
    expect(extractClaims(body)).toEqual([]);
  });

  it("returns the same ids for the same sentences", () => {
    const first = extractClaims(paper);
    const second = extractClaims(paper);
    expect(first.map((claim) => claim.id)).toEqual(second.map((claim) => claim.id));
    for (const claim of first) expect(claim.id).toBe(claimId(claim.text));
  });

  it("caps the number of offered claims and drops repeats", () => {
    const repeated = ["Abstract", ...Array.from({ length: 20 }, (_, i) =>
      `Sentence number ${i} states a claim about wetlands in plain language for testing.`,
    )].join("\n");
    expect(extractClaims(repeated).length).toBeLessThanOrEqual(12);
    const duplicate =
      "Wetlands retain carbon in many long-lived soil layers across the whole surveyed region.";
    // The repeated sentence keeps one offered claim instead of two.
    expect(extractClaims(["Abstract", duplicate, duplicate].join("\n")).map((claim) => claim.text)).toEqual([duplicate]);
  });

  it("keeps abbreviations whole and rejects headings and fragments", () => {
    const region =
      "Smith et al. showed that wetlands retain carbon across decades of restoration, as earlier work suggested.";
    const sentences = sentencesOf(region);
    expect(sentences).toEqual([region]);
    expect(extractClaims("Abstract\n1. Introduction\n2. Methods\nResults\nDiscussion").map((c) => c.text)).toEqual([]);
    expect(extractClaims("")).toEqual([]);
  });

  it("still places a mark-less numbered introduction and methods heading", () => {
    const text = [
      "Abstract",
      "Rewetting raises methane flux in boreal peatlands within a single season, our study reports.",
      "1 Introduction",
      "Peatland restoration is spreading across northern latitudes and its carbon balance is uncertain.",
      "2 Methods",
      "Three towers measured flux for thirty-six months over a raised bog according to protocol.",
    ].join("\n");
    expect(extractClaims(text).map((claim) => claim.text)).toEqual([
      "Rewetting raises methane flux in boreal peatlands within a single season, our study reports.",
      "Peatland restoration is spreading across northern latitudes and its carbon balance is uncertain.",
    ]);
  });
});

describe("claims read from a PDF's typesetting", () => {
  const bodyA = "Coastal wetlands retain large amounts of carbon in their soils. We measured soil carbon across 28.4 sites.";
  const bodyB = "Our results show that restoration increases retention within five years (Vaswani et al., 2017).";
  const introA = "Restored wetlands are proposed as a natural climate solution. Whether they hold carbon long enough is unclear.";
  const introB = "This study asks how restoration age changes soil carbon storage across regions.";
  const methods = "Soil cores were taken at three depths on each site and measured by dry combustion.";
  const footnote = "1 Support from the wetland institute made the two-season measurement campaign possible this time.";

  /** The expected claims of the paper above, from its abstract and introduction only. */
  const expected = [
    "Coastal wetlands retain large amounts of carbon in their soils.",
    "We measured soil carbon across 28.4 sites.",
    bodyB,
    "Restored wetlands are proposed as a natural climate solution.",
    "Whether they hold carbon long enough is unclear.",
    introB,
  ];

  it("reads claims by a heading set larger and bolder than the body, and never splits a decimal or citation", async () => {
    const pdf = typesetPdf([
      { pieces: [{ text: "Abstract", font: "bold", size: 12 }] },
      { pieces: [{ text: bodyA, size: 10 }] },
      { pieces: [{ text: bodyB, size: 10 }] },
      { pieces: [{ text: "1. Introduction", font: "bold", size: 12 }] },
      { pieces: [{ text: introA, size: 10 }] },
      { pieces: [{ text: introB, size: 10 }] },
      { pieces: [{ text: "2. Methods", font: "bold", size: 12 }] },
      { pieces: [{ text: methods, size: 10 }] },
      // A footnote under the section, set smaller than the main text.
      { pieces: [{ text: footnote, size: 8 }] },
    ], { title: "Coastal Wetlands Study" });
    const result = await extractPdf(pdf, "coastal.pdf");
    if (!result.ok) throw new Error(result.failure.message);
    expect(result.claimsSource).toBe("typeset");
    expect(result.claims?.map((claim) => claim.text)).toEqual(expected);
  });

  it("recognises a heading set bold at body size and drops a smaller footnote below it", async () => {
    const pdf = typesetPdf([
      { pieces: [{ text: "Abstract", font: "bold", size: 10 }] },
      { pieces: [{ text: "Rewetting raises methane flux within the first season in boreal peatlands, as our study shows.", size: 10 }] },
      { pieces: [{ text: "1. Introduction", font: "bold", size: 10 }] },
      { pieces: [{ text: "Peatland restoration is spreading across northern latitudes, and its carbon balance is unclear.", size: 10 }] },
      { pieces: [{ text: "2. Study area", font: "bold", size: 10 }] },
      { pieces: [{ text: "The study area holds deep peat soils that formed over eight thousand years of slow accumulation.", size: 10 }] },
      { pieces: [{ text: "2 Funded by the peatland observatory for the three seasons of tower work described here.", size: 8 }] },
    ], { title: "Boreal Peatland Fluxes" });
    const result = await extractPdf(pdf, "peat.pdf");
    if (!result.ok) throw new Error(result.failure.message);
    expect(result.claimsSource).toBe("typeset");
    expect(result.claims?.map((claim) => claim.text)).toEqual([
      "Rewetting raises methane flux within the first season in boreal peatlands, as our study shows.",
      "Peatland restoration is spreading across northern latitudes, and its carbon balance is unclear.",
    ]);
  });

  it("drops a footnote below a one-line inline abstract, however long the footnote runs", async () => {
    const abstractSentence = "Wetland soils hold carbon that rewetting returns to the atmosphere as methane.";
    // A footnote that carries more text than the one-line inline abstract it
    // sits under: the size estimate counts the inline abstract as the
    // section's prose, so this line never reads as the main text.
    const footnote = "1 The authors thank the wetland observatory for its long record of station measurements, its technicians and its support staff.";
    const introduction = "Restored marshes hold that carbon longer than drained fields in every survey reported here.";
    const lines: TypesetLineSpec[] = [
      { pieces: [{ text: `Abstract: ${abstractSentence}`, size: 10 }] },
      { pieces: [{ text: footnote, size: 8 }] },
      { pieces: [{ text: "1. Introduction", font: "bold", size: 12 }] },
      { pieces: [{ text: introduction, size: 10 }] },
      { pieces: [{ text: "2. Methods", font: "bold", size: 12 }] },
      { pieces: [{ text: "Soil cores were taken at three depths and measured by dry combustion on each site.", size: 10 }] },
    ];
    const result = await extractPdf(typesetPdf(lines, { title: "Footnote Order" }), "footnote.pdf");
    if (!result.ok) throw new Error(result.failure.message);
    expect(result.claimsSource).toBe("typeset");
    expect(result.claims?.map((claim) => claim.text)).toEqual([abstractSentence, introduction]);
    expect(result.claims?.some((claim) => claim.text.includes("observatory"))).toBe(false);
  });

  it("drops a footnote under an inline abstract whose label and prose are set in different fonts", async () => {
    // The label ("Abstract:") is bold at a larger size than the prose that
    // follows it, and the note below carries more text than the whole
    // abstract. The note's filter reads the prose's typing — the line's
    // smallest, since its runs are reported largest first and a label is
    // never set smaller than its prose — not the label's largest run, and
    // not a count of characters that the longer note can win. A second
    // abstract line at the prose size is section prose and is kept.
    const abstractFirst = "Wetland soils hold carbon that rewetting returns to the atmosphere as methane.";
    const abstractSecond = "The survey followed twelve restored marshes over five seasons of rewetting.";
    const note = "1 The authors thank the wetland observatory for its long record of station measurements, its technicians and its support staff.";
    const introduction = "Restored marshes hold that carbon longer than drained fields in every survey reported here.";
    const lines: TypesetLineSpec[] = [
      { pieces: [{ text: "Abstract:", font: "bold", size: 12 }, { text: abstractFirst, size: 10 }] },
      { pieces: [{ text: abstractSecond, size: 10 }] },
      { pieces: [{ text: note, size: 8 }] },
      { pieces: [{ text: "1. Introduction", font: "bold", size: 12 }] },
      { pieces: [{ text: introduction, size: 10 }] },
      { pieces: [{ text: "2. Methods", font: "bold", size: 12 }] },
      { pieces: [{ text: "Soil cores were taken at three depths and measured by dry combustion on each site.", size: 10 }] },
    ];
    const result = await extractPdf(typesetPdf(lines, { title: "Mixed Inline Abstract" }), "mixed.pdf");
    if (!result.ok) throw new Error(result.failure.message);
    expect(result.claimsSource).toBe("typeset");
    expect(result.claims?.map((claim) => claim.text)).toEqual([abstractFirst, abstractSecond, introduction]);
    expect(result.claims?.some((claim) => claim.text.includes("observatory"))).toBe(false);
  });

  it("reads a narrow-column paper whose headings are small capitals typeset letter by letter", async () => {
    const pdf = typesetPdf([
      { pieces: [{ text: "A", size: 12 }, { text: "BSTRACT", size: 9 }] },
      { x: 250, pieces: [{ text: "Estuarine sediments bury carbon", size: 10 }] },
      { x: 250, pieces: [{ text: "faster than most terrestrial", size: 10 }] },
      { x: 250, pieces: [{ text: "soils, per twelve dated cores.", size: 10 }] },
      { pieces: [{ text: "I", size: 12 }, { text: " NTRODUCTION", size: 9 }] },
      { x: 250, pieces: [{ text: "Coastal burial rates deserve", size: 10 }] },
      { x: 250, pieces: [{ text: "wider attention in global models,", size: 10 }] },
      { x: 250, pieces: [{ text: "our twelve-core synthesis argues.", size: 10 }] },
      { pieces: [{ text: "R", size: 12 }, { text: " ESULTS", size: 9 }] },
      { x: 250, pieces: [{ text: "Burial differed by a factor of", size: 10 }] },
      { x: 250, pieces: [{ text: "three between the four estuaries.", size: 10 }] },
    ], { title: "Estuarine Sediment Burial" });
    const result = await extractPdf(pdf, "estuary.pdf");
    if (!result.ok) throw new Error(result.failure.message);
    expect(result.claimsSource).toBe("typeset");
    expect(result.claims?.map((claim) => claim.text)).toEqual([
      "Estuarine sediments bury carbon faster than most terrestrial soils, per twelve dated cores.",
      "Coastal burial rates deserve wider attention in global models, our twelve-core synthesis argues.",
    ]);
  });

  it("reads a two-column page column by column, past a gutter the columns leave open", async () => {
    // One sentence spans three short lines of its column; the two columns
    // share every baseline, so interleaving by baseline would garble them.
    const fragments: { x: number; y: number; text: string }[] = [];
    const columns: [string[], string[]] = [
      [
        "Wetland soils hold carbon",
        "for many centuries across",
        "the survey sites.",
        "Restored bogs refill that",
        "carbon slowly over the",
        "first decade of rewetting.",
        "Our twelve-bog survey",
        "measures the refill with",
        "buried peat cores per year.",
        "Peat cores from twelve bogs",
        "anchor the refill model",
        "in measured results.",
        "The survey covered three",
        "full seasons of the",
        "rewetting programme there.",
      ],
      [
        "Restoration programmes",
        "are spreading, but their",
        "yearly carbon refill is unclear.",
        "Earlier surveys stopped",
        "after one season, which",
        "was too short a span of time.",
        "We measured carbon refill",
        "at twelve bogs for the",
        "full three study seasons.",
        "The measured refill",
        "settles a long debate",
        "about rewetting in the bogs there.",
        "Our cores also record how",
        "the refill varies between",
        "bog centres and edges.",
      ],
    ];
    for (let k = 0; k < 16; k++) {
      for (const [side, column] of columns.entries()) {
        const text = k === 0 ? (side === 0 ? "Abstract" : "1. Introduction") : column[k - 1] ?? "";
        if (text) fragments.push({ x: side === 0 ? 60 : 330, y: 700 - 16 * k, text });
      }
    }
    const lines = fragments.map((fragment) => ({
      y: fragment.y,
      x: fragment.x,
      pieces:
        fragment.text === "Abstract" || fragment.text === "1. Introduction"
          ? [{ text: fragment.text, font: "bold" as const, size: 12 }]
          : [{ text: fragment.text, size: 10 }],
    }));
    const pdf = typesetPdf(lines);
    const result = await extractPdf(pdf, "twocolumn.pdf");
    if (!result.ok) throw new Error(result.failure.message);
    expect(result.claimsSource).toBe("typeset");
    expect(result.claims?.map((claim) => claim.text)).toEqual([
      "Wetland soils hold carbon for many centuries across the survey sites.",
      "Restored bogs refill that carbon slowly over the first decade of rewetting.",
      "Our twelve-bog survey measures the refill with buried peat cores per year.",
      "Peat cores from twelve bogs anchor the refill model in measured results.",
      "The survey covered three full seasons of the rewetting programme there.",
      "Restoration programmes are spreading, but their yearly carbon refill is unclear.",
      "Earlier surveys stopped after one season, which was too short a span of time.",
      "We measured carbon refill at twelve bogs for the full three study seasons.",
      "The measured refill settles a long debate about rewetting in the bogs there.",
      "Our cores also record how the refill varies between bog centres and edges.",
    ]);
  });

  it("ignores a rotated run set up the page's side, so sections are not cut short", async () => {
    const lines: { y: number; pieces: { text: string; size: number; font?: "bold" }[] }[] = [
      { y: 700, pieces: [{ text: "Abstract", size: 12, font: "bold" }] },
      { y: 684, pieces: [{ text: "Wetland soils hold carbon", size: 10 }] },
      { y: 668, pieces: [{ text: "for many centuries across the survey sites.", size: 10 }] },
      { y: 652, pieces: [{ text: "Restored bogs refill that carbon", size: 10 }] },
      { y: 636, pieces: [{ text: "slowly over the first decade of rewetting.", size: 10 }] },
      { y: 620, pieces: [{ text: "1. Introduction", size: 12, font: "bold" }] },
      { y: 604, pieces: [{ text: "Restoration programmes spread, but", size: 10 }] },
      { y: 588, pieces: [{ text: "their yearly carbon refill is unclear still.", size: 10 }] },
      { y: 572, pieces: [{ text: "Peat cores from twelve bogs anchor", size: 10 }] },
      { y: 556, pieces: [{ text: "the refill model in measured results.", size: 10 }] },
    ];
    // The stamped copy carries the repository's rotated, oversized run beside
    // the same lines; the claims must not change because of it.
    const withStamp = await extractPdf(typesetPdf(lines, { stamp: "arXiv:9999.99999v1 [cs.CC] 1 Jan 2024" }), "stamped.pdf");
    const withoutStamp = await extractPdf(typesetPdf(lines, { title: "Wetland Refill" }), "plain.pdf");
    if (!withStamp.ok) throw new Error(withStamp.failure.message);
    if (!withoutStamp.ok) throw new Error(withoutStamp.failure.message);
    expect(withStamp.claimsSource).toBe("typeset");
    expect(withStamp.claims?.map((claim) => claim.text)).toEqual(withoutStamp.claims?.map((claim) => claim.text));
    expect(withStamp.claims?.map((claim) => claim.text)).toEqual([
      "Wetland soils hold carbon for many centuries across the survey sites.",
      "Restored bogs refill that carbon slowly over the first decade of rewetting.",
      "Restoration programmes spread, but their yearly carbon refill is unclear still.",
      "Peat cores from twelve bogs anchor the refill model in measured results.",
    ]);
  });

  it("falls back to the text rules when a heading is set exactly like the body", async () => {
    const pdf = typesetPdf([
      { pieces: [{ text: "Abstract", size: 10 }] },
      { pieces: [{ text: "Rewetting raises methane flux in boreal peatlands within a single season, our study reports.", size: 10 }] },
      { pieces: [{ text: "1 Introduction", size: 10 }] },
      { pieces: [{ text: "Peatland restoration is spreading across northern latitudes and its carbon balance is uncertain.", size: 10 }] },
      { pieces: [{ text: "2 Methods", size: 10 }] },
      { pieces: [{ text: "Three towers measured flux for thirty-six months over a raised bog according to protocol.", size: 10 }] },
    ], { title: "Boreal Fluxes Revisited" });
    const result = await extractPdf(pdf, "flat.pdf");
    if (!result.ok) throw new Error(result.failure.message);
    // Read, but by the fallback: the stored marker says the text rules did it.
    expect(result.claimsSource).toBe("text");
    expect(result.claims?.map((claim) => claim.text)).toEqual([
      "Rewetting raises methane flux in boreal peatlands within a single season, our study reports.",
      "Peatland restoration is spreading across northern latitudes and its carbon balance is uncertain.",
    ]);
  });

  it("reports a read that found no claims differently from a paper never read this way", async () => {
    const claims = typesetPdf([
      { pieces: [{ text: "Abstract", font: "bold", size: 12 }] },
      { pieces: [{ text: "Kelp forests were surveyed here.", size: 10 }] },
      { pieces: [{ text: "1. Introduction", font: "bold", size: 12 }] },
      { pieces: [{ text: "Two divers counted fronds. A second survey followed. ", size: 10 }] },
      { pieces: [{ text: "2. Methods", font: "bold", size: 12 }] },
      { pieces: [{ text: "Transects were placed at fixed depths so that the same reef could be resurveyed every single year.", size: 10 }] },
      { pieces: [{ text: "Fronds were also weighed after drying, and the drying shed kept the samples at forty degrees.", size: 10 }] },
      { pieces: [{ text: "Each diver carried the same slates, the same scales and the same small boat between the three reefs.", size: 10 }] },
    ]);
    const without = typesetPdf([
      { pieces: [{ text: "Results", font: "bold", size: 12 }] },
      { pieces: [{ text: "Retention differed between restored and natural marshes across whole coastlines. The difference is large enough to matter for national inventories this decade.", size: 10 }] },
      { pieces: [{ text: "Discussion", font: "bold", size: 12 }] },
      { pieces: [{ text: "Carbon burial in the restored marshes doubled the natural rate over the studied decades of observations.", size: 10 }] },
    ]);
    const read = await extractPdf(claims, "kelp.pdf");
    const unread = await extractPdf(without, "marsh.pdf");
    if (!read.ok) throw new Error(read.failure.message);
    if (!unread.ok) throw new Error(unread.failure.message);
    // Read by the typesetting, but nothing in its regions passed the claim rules.
    expect(read.claimsSource).toBe("typeset");
    expect(read.claims).toEqual([]);
    // The typesetting placed no abstract or introduction, so the text rules read it.
    expect(unread.claimsSource).toBe("text");
    expect(unread.claims).toEqual([]);
  });
});

describe("claim reader, run by run (the decision's eleven cases)", () => {
  // Cases 1-9 are generated PDFs through `extractPdf`; 10 and 11 run on
  // `sentencesOf`. In 1 to 5 the prose is 10 pt and the note is two 8 pt
  // lines carrying more characters than the prose above them, so a size
  // estimate that counts characters reads the note as the main text.
  const abstractFirst = "Wetland soils hold carbon that rewetting returns to the atmosphere as methane.";
  const abstractSecond = "The survey followed twelve restored marshes over five seasons of rewetting.";
  const intro = "Restored marshes hold that carbon longer than drained fields in every survey reported here.";
  const methods = "Soil cores were taken at three depths and measured by dry combustion on each site.";
  const noteLong = "1 The authors thank the wetland observatory for its long record of station work and its technicians.";
  const noteCrew = "The tower crew kept the measurements running through the two coldest winters on record at the site.";

  const abstractSection = (heading: TypesetLineSpec): TypesetLineSpec[] => [
    heading,
    { pieces: [{ text: "1. Introduction", font: "bold", size: 12 }] },
    { pieces: [{ text: intro, size: 10 }] },
    { pieces: [{ text: "2. Methods", font: "bold", size: 12 }] },
    { pieces: [{ text: methods, size: 10 }] },
  ];
  const noteSection = (markerAt10 = false): TypesetLineSpec[] => [
    markerAt10
      ? { pieces: [{ text: "1", size: 10 }, { text: ` ${noteLong.slice(2)}`, size: 8 }] }
      : { pieces: [{ text: noteLong, size: 8 }] },
    { pieces: [{ text: noteCrew, size: 8 }] },
  ];

  async function claimsOf(lines: readonly TypesetLineSpec[], name: string): Promise<string[]> {
    const result = await extractPdf(typesetPdf(lines, { title: name }), `${name}.pdf`);
    if (!result.ok) throw new Error(result.failure.message);
    expect(result.claimsSource).toBe("typeset");
    return (result.claims ?? []).map((claim) => claim.text);
  }

  it("case 1: a mixed-size label does not let a note below become a claim", async () => {
    // "ABSTRACT:" is set as a 12 pt bold "A" and an 8 pt bold "BSTRACT:";
    // the old reader took the smallest run for the prose size and read the
    // longer note as the main text.
    const claims = await claimsOf(
      [
        { pieces: [{ text: "A", font: "bold", size: 12 }, { text: "BSTRACT:", font: "bold", size: 8 }, { text: ` ${abstractFirst}`, size: 10 }] },
        { pieces: [{ text: abstractSecond, size: 10 }] },
        ...noteSection(),
        ...abstractSection({ pieces: [] }),
      ],
      "Mixed Label",
    );
    expect(claims).toEqual([abstractFirst, abstractSecond, intro]);
  });

  it("case 2: a smaller digit inside the first prose line does not let a note become a claim", async () => {
    // The digit "4" of "CH4" is set at 7 pt inside the 10 pt prose; the old
    // reader took the smallest run of the line for the prose size.
    const claims = await claimsOf(
      [
        { pieces: [{ text: "Abstract:", font: "bold", size: 12 }, { text: " Wetland CH", size: 10 }] },
        { y: 724, x: 176, pieces: [{ text: "4", size: 7 }] },
        { y: 724, x: 184, pieces: [{ text: " returns to the atmosphere as methane.", size: 10 }] },
        { pieces: [{ text: abstractSecond, size: 10 }] },
        ...noteSection(),
        ...abstractSection({ pieces: [] }),
      ],
      "Small Digit",
    );
    expect(claims).toEqual(["Wetland CH4 returns to the atmosphere as methane.", abstractSecond, intro]);
  });

  it("case 3: a note below an own-line abstract with one prose line is not offered", async () => {
    const claims = await claimsOf(
      [
        { pieces: [{ text: "Abstract", font: "bold", size: 12 }] },
        { pieces: [{ text: abstractFirst, size: 10 }] },
        ...noteSection(),
        ...abstractSection({ pieces: [] }),
      ],
      "Own Line Abstract",
    );
    expect(claims).toEqual([abstractFirst, intro]);
  });

  it("case 4: a note below an introduction with one prose line is not offered", async () => {
    const claims = await claimsOf(
      [
        { pieces: [{ text: "Abstract", font: "bold", size: 12 }] },
        { pieces: [{ text: abstractFirst, size: 10 }] },
        { pieces: [{ text: "1. Introduction", font: "bold", size: 12 }] },
        { pieces: [{ text: intro, size: 10 }] },
        ...noteSection(),
        { pieces: [{ text: "2. Methods", font: "bold", size: 12 }] },
        { pieces: [{ text: methods, size: 10 }] },
      ],
      "Intro Note",
    );
    expect(claims).toEqual([abstractFirst, intro]);
  });

  it("case 5: a note line that opens with one 10 pt character is not offered", async () => {
    const claims = await claimsOf(
      [
        { pieces: [{ text: "Abstract", font: "bold", size: 12 }] },
        { pieces: [{ text: abstractFirst, size: 10 }] },
        { pieces: [{ text: abstractSecond, size: 10 }] },
        ...noteSection(true),
        ...abstractSection({ pieces: [] }),
      ],
      "Marker Note",
    );
    expect(claims).toEqual([abstractFirst, abstractSecond, intro]);
  });

  it("case 6: an inline label set smaller than its prose loses no abstract line", async () => {
    const claims = await claimsOf(
      [
        { pieces: [{ text: "Abstract:", size: 9 }, { text: ` ${abstractFirst}`, size: 10 }] },
        { pieces: [{ text: abstractSecond, size: 10 }] },
        ...abstractSection({ pieces: [] }),
      ],
      "Small Label",
    );
    expect(claims).toEqual([abstractFirst, abstractSecond, intro]);
  });

  it("case 7: an inline label set exactly like its prose keeps a wrapped sentence whole", async () => {
    const claims = await claimsOf(
      [
        { pieces: [{ text: "Abstract: Wetland soils hold carbon that rewetting", size: 10 }] },
        { pieces: [{ text: "returns to the atmosphere as methane.", size: 10 }] },
        ...abstractSection({ pieces: [] }),
      ],
      "Same Typing Label",
    );
    expect(claims).toEqual(["Wetland soils hold carbon that rewetting returns to the atmosphere as methane.", intro]);
  });

  it("case 8: bold words set at prose size in the next line keep the sentence whole", async () => {
    const claims = await claimsOf(
      [
        { pieces: [{ text: "Abstract:", font: "bold", size: 10 }, { text: " Wetland soils hold carbon that rewetting", size: 10 }] },
        { pieces: [{ text: "returns to the atmosphere as ", size: 10 }, { text: "methane", font: "bold", size: 10 }, { text: " across twelve marshes.", size: 10 }] },
        ...abstractSection({ pieces: [] }),
      ],
      "Bold Words",
    );
    expect(claims).toEqual([
      "Wetland soils hold carbon that rewetting returns to the atmosphere as methane across twelve marshes.",
      intro,
    ]);
  });

  it("case 9: a phrase whose run starts past the column gap stays on its sentence", async () => {
    // A two-column page. The last piece of the second abstract line is set
    // in another font ("times", for an italic phrase) and its run starts at
    // 258.0, past the page's column gap (the columns leave x 253…330 open),
    // with a gap of 4.0 points from the piece before it (that piece's
    // Helvetica run ends at 254.0). The run must stay on its line; the old
    // reader moved it into the other column and the sentence lost its words.
    const firstPart: TypesetLineSpec = { y: 668, x: 60, pieces: [{ text: "In this study we introduce a novel pooling of", size: 10 }] };
    const crossedPart: TypesetLineSpec = { y: 668, x: 255.5, pieces: [{ text: " layers, so the detector shares them directly.", font: "times", size: 10 }] };
    const lines: TypesetLineSpec[] = [];
    const rows: { y: number; left: string[]; right: string[] }[] = [
      { y: 652, left: ["Layers were compared across twelve marshes at"], right: ["1. Introduction"] },
      { y: 636, left: ["each of the three study years combined."], right: ["Coastal detector designs deserve wider"] },
      { y: 620, left: ["A second survey confirmed the pooled set."], right: ["attention across the surveyed places."] },
      { y: 604, left: [], right: ["2. Methods"] },
      { y: 588, left: ["2. Methods"], right: ["Soil cores were dried at the same"] },
      { y: 572, left: ["Detector pairs were compared on the same"], right: ["temperatures for both comparison sites."] },
      { y: 556, left: ["test images under the same protocol."], right: ["The cores were weighed per unit."] },
      { y: 540, left: ["Cores were dried and weighed per unit."], right: ["Another line for the body flow here."] },
      { y: 524, left: ["Soil moisture was logged every day here."], right: ["3. Results"] },
      { y: 508, left: [], right: ["Pooling varied with the season here."] },
      { y: 492, left: [], right: ["Winter runs matched the open water."] },
      { y: 476, left: [], right: ["Spring runs kept the pooled set stable."] },
      { y: 460, left: [], right: ["Summer runs dropped the pooled set."] },
      { y: 444, left: [], right: ["Autumn runs recovered it fully here."] },
    ];
    lines.push(
      { y: 684, x: 60, pieces: [{ text: "Abstract", font: "bold", size: 12 }] },
      firstPart,
      crossedPart,
    );
    for (const row of rows) {
      for (const text of row.left) {
        lines.push({ y: row.y, x: 60, pieces: text.endsWith("Methods") ? [{ text, font: "bold", size: 12 }] : [{ text, size: 10 }] });
      }
      for (const text of row.right) {
        lines.push({ y: row.y, x: 330, pieces: ["Introduction", "Methods", "Results"].some((word) => text.endsWith(word)) ? [{ text, font: "bold", size: 12 }] : [{ text, size: 10 }] });
      }
    }
    const claims = await claimsOf(lines, "Across the Gutter");
    expect(claims).toEqual([
      "In this study we introduce a novel pooling of layers, so the detector shares them directly.",
      "Layers were compared across twelve marshes at each of the three study years combined.",
      "A second survey confirmed the pooled set.",
      "Coastal detector designs deserve wider attention across the surveyed places.",
    ]);
  });

  it("case 10: a citation fragment joins the sentence before it", () => {
    const whole = "The breakthrough by Krizhevsky et al. [7] was due to supervised training of a large network.";
    expect(sentencesOf(`${whole} A second survey followed.`)).toEqual([whole, "A second survey followed."]);
  });

  it("case 11: a parenthesis that is never closed holds no sentence open", () => {
    expect(sentencesOf("Sampling stopped early (the second tower failed. A later survey agreed. The third followed.")).toEqual([
      "Sampling stopped early (the second tower failed.",
      "A later survey agreed.",
      "The third followed.",
    ]);
  });
});

describe("claims for a stored paper", () => {
  it("returns the stored claims of a paper read by the typesetting or the text rules", () => {
    const stored = { id: "claim-1", text: "Stored claim sentence that stands for an offered claim here." };
    expect(claimsForPaper({ claims: [stored], claimsSource: "typeset", text: "Different text entirely." })).toEqual([stored]);
    expect(claimsForPaper({ claims: [stored], claimsSource: "text", text: "Different text entirely." })).toEqual([stored]);
  });

  it("re-reads the text when a paper was saved before claims were stored", () => {
    const text = "Abstract\nRewetting raises methane flux in boreal peatlands within a single season.";
    expect(claimsForPaper({ claimsSource: null, text })).toEqual(extractClaims(text));
  });
});
