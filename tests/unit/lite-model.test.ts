import { describe, expect, it, vi } from "vitest";
import { MODEL_ID } from "../../lite/lib/model/assets.mjs";
import { findRelated, judgeRelated } from "../../lite/lib/model/discovery";
import { judgmentRequest, parseJudgment, RELATIONS } from "../../lite/lib/model/judgment";

const claim = "Wetlands retain carbon.";
const passage = "Coastal wetlands retain carbon in their soils.";
const response = { relation: "Supports", quote: "wetlands retain carbon in their soils.", reason: "The study reports retention." };

describe("local model provider contract", () => {
  it("requests a bounded, structured result from the selected local model", () => {
    const request = judgmentRequest(claim, passage);
    expect(request.model).toBe(MODEL_ID);
    expect(request.max_tokens).toBe(300);
    expect(request.messages[1].content).toBe(JSON.stringify({ claim, passage }));
    expect(request.response_format?.type).toBe("json_object");
    expect(JSON.parse(request.response_format!.schema!).properties.relation.enum).toEqual([...RELATIONS, "Unrelated"]);
  });

  it.each(RELATIONS)("returns a %s judgment only with evidence from the passage", (relation) => {
    const value = { ...response, relation };
    expect(parseJudgment(JSON.stringify(value), "stop", passage)).toEqual({ kind: "judged", ...value });
  });

  it.each([
    null,
    "not json",
    "null",
    "[]",
    JSON.stringify({ ...response, quote: "wetlands retain large amounts of carbon" }),
    JSON.stringify({ ...response, quote: "Wetlands retain carbon in their soils." }),
    JSON.stringify({ ...response, quote: " " }),
    JSON.stringify({ ...response, reason: "" }),
    JSON.stringify({ ...response, reason: 7 }),
    JSON.stringify({ ...response, relation: "Probably" }),
    JSON.stringify({ ...response, paperId: "invented" }),
    JSON.stringify({ relation: "Supports", reason: "No quote supplied" }),
  ])("returns an unverified result for malformed or ungrounded output (%s)", (output) => {
    expect(parseJudgment(output, "stop", passage)).toEqual({ kind: "unverified" });
  });

  it("contains truncated replies and accepts explicit abstentions", () => {
    expect(parseJudgment(JSON.stringify(response), "length", passage)).toEqual({ kind: "unverified" });
    expect(parseJudgment('{"relation":"Unrelated","quote":"","reason":""}', "stop", passage)).toEqual({ kind: "unrelated" });
  });
});

describe("local discovery", () => {
  const papers = [
    { id: "one", title: "Carbon in wetlands", text: passage },
    { id: "two", title: "Field report", text: "The wetlands are managed by the county." },
    { id: "three", title: "Urban traffic", text: "Buses and other transit in cities." },
  ];

  it("ranks keyword matches and excludes the source, without making a judgment", () => {
    expect(findRelated(claim, papers).map(({ paperId, kind }) => [paperId, kind])).toEqual([
      ["one", "related"],
      ["two", "related"],
    ]);
    expect(findRelated(claim, papers, "one").map(({ paperId }) => paperId)).toEqual(["two"]);
    expect(findRelated("the and was", papers)).toEqual([]);
  });

  it("finds a matching passage beyond the start of a long paper", () => {
    const [link] = findRelated(claim, [{ id: "long", title: "Survey", text: "Introduction. ".repeat(1_000) + passage }]);
    expect(link.passage).toContain(passage);
    expect(link.passage.length).toBeLessThanOrEqual(2_400);
  });

  it("preserves keyword links on invalid output or provider failure and drops explicit unrelated results", async () => {
    const candidates = findRelated(claim, papers);
    const judge = vi.fn()
      .mockRejectedValueOnce(new Error("GPU device lost"))
      .mockResolvedValueOnce({ kind: "judged", ...response });
    const signal = new AbortController().signal;
    expect(await judgeRelated(claim, candidates, judge, signal)).toEqual({ links: candidates, unverified: 2 });
    expect(await judgeRelated(claim, candidates, async () => ({ kind: "unrelated" }), signal))
      .toEqual({ links: [], unverified: 0 });
  });
});
