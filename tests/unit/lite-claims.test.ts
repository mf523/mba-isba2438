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

  it("falls back to the lead of a paper without headings", () => {
    const lead = [
      "A distant title line",
      "Wetlands store carbon in slowly decaying peat soils. Measurement studies agree on the sizes involved.",
      ...Array.from({ length: 60 }, () => "Filler sentence for the body of this paper keeps the middle part long enough."),
      "Methods in the far end of the text were performed on twelve fields with balanced replicates.",
    ].join("\n");
    const claims = extractClaims(lead).map((claim) => claim.text);
    expect(claims).toContain("Wetlands store carbon in slowly decaying peat soils.");
    expect(claims).not.toContain("Methods in the far end of the text were performed on twelve fields with balanced replicates.");
  });

  it("returns the same ids for the same sentences", () => {
    const first = extractClaims(paper);
    const second = extractClaims(paper);
    expect(first.map((claim) => claim.id)).toEqual(second.map((claim) => claim.id));
    for (const claim of first) expect(claim.id).toBe(claimId(claim.text));
  });

  it("caps the number of offered claims and drops repeats", () => {
    const repeated = Array.from({ length: 20 }, (_, i) =>
      `Sentence number ${i} states a claim about wetlands in plain language for testing.`,
    ).join("\n");
    expect(extractClaims(repeated).length).toBeLessThanOrEqual(12);
    expect(extractClaims(["Abstract", "Wetlands retain carbon.", "Wetlands retain carbon."].join("\n"))).toEqual([]);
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
