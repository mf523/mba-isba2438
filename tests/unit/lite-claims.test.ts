import { describe, expect, it } from "vitest";
import { claimId, extractClaims, sentencesOf } from "../../lite/lib/collection/claims";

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
});
