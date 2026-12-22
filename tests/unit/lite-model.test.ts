import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MODEL_ID } from "../../lite/lib/model/assets.mjs";
import { createLocalJudge } from "../../lite/lib/model/client";
import { findRelated, judgeRelated } from "../../lite/lib/model/discovery";
import { judgmentRequest, parseJudgment, RELATIONS } from "../../lite/lib/model/judgment";
import { createRequestQueue } from "../../lite/lib/model/request-queue";
import type { ModelJob, ModelReply, ModelRequest } from "../../lite/lib/model/worker-protocol";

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
    JSON.stringify({ ...response, quote: " " }),
    JSON.stringify({ ...response, reason: "" }),
    JSON.stringify({ ...response, reason: 7 }),
    JSON.stringify({ ...response, relation: "Probably" }),
    JSON.stringify({ ...response, paperId: "invented" }),
    JSON.stringify({ relation: "Supports", reason: "No quote supplied" }),
  ])("returns an unverified result for malformed or ungrounded output (%s)", (output) => {
    expect(parseJudgment(output, "stop", passage)).toEqual({ kind: "unverified" });
  });

  it.each([
    JSON.stringify({ ...response, quote: "wetlands retain large amounts of carbon" }),
    JSON.stringify({ ...response, quote: "Wetlands retain carbon in their soils." }),
    JSON.stringify({ ...response, quote: `${passage} (and something invented)` }),
  ])("keeps only a sanitized mismatch code when a relation's quote is not verbatim (%s)", (output) => {
    // The rejected relation, quote and reason are not part of the result.
    const parsed = parseJudgment(output, "stop", passage);
    expect(parsed).toEqual({ kind: "unverified", reason: "quote-not-found" });
    expect(JSON.stringify(parsed)).not.toContain("Supports");
    expect(JSON.stringify(parsed)).not.toContain("wetlands retain");
    expect(JSON.stringify(parsed)).not.toContain("retention");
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
    expect(await judgeRelated(claim, candidates, judge, signal)).toEqual({ links: candidates, unverified: 2, quoteMismatches: [] });
    expect(await judgeRelated(claim, candidates, async () => ({ kind: "unrelated" }), signal))
      .toEqual({ links: [], unverified: 0, quoteMismatches: [] });
  });

  it("reports candidates whose fresh judgment's quote was not verbatim and keeps their keyword association", async () => {
    const candidates = findRelated(claim, papers);
    const result = await judgeRelated(
      claim,
      candidates,
      async () => ({ kind: "unverified", reason: "quote-not-found" }),
      new AbortController().signal,
    );
    expect(result).toEqual({ links: candidates, unverified: 2, quoteMismatches: candidates });
    // Only keyword-level links and the sanitized code: no relation, quote or reason.
    expect(JSON.stringify(result.links)).not.toContain('"kind":"judged"');
  });

  it("hands the abort signal to the running judgment and starts no further one", async () => {
    const controller = new AbortController();
    const judge = vi.fn(async (_claim: string, _passage: string, signal: AbortSignal) => {
      expect(signal).toBe(controller.signal);
      controller.abort();
      throw new Error("cancelled");
    });
    const candidates = findRelated(claim, papers);
    expect(candidates).toHaveLength(2);
    await expect(judgeRelated(claim, candidates, judge, controller.signal)).rejects.toThrow();
    expect(judge).toHaveBeenCalledTimes(1);
  });
});

describe("cancelling a judgment from the page", () => {
  class FakeWorker extends EventTarget {
    sent: ModelRequest[] = [];
    terminate = vi.fn();
    postMessage(request: ModelRequest) { this.sent.push(request); }
    answer(reply: ModelReply) { this.dispatchEvent(new MessageEvent("message", { data: reply })); }
  }
  let worker: FakeWorker;
  const judgment = { kind: "judged" as const, ...response, relation: "Supports" as const };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("Worker", class { constructor() { return (worker = new FakeWorker()); } });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("tells the worker to stop that judgment, keeps the worker and judges again", async () => {
    const local = createLocalJudge();
    const controller = new AbortController();
    const first = local.judge(claim, passage, controller.signal);
    controller.abort();
    expect(worker.sent).toEqual([{ id: 1, kind: "judge", claim, passage }, { id: 1, kind: "cancel" }]);
    worker.answer({ id: 1, kind: "error" });
    await expect(first).rejects.toThrow();

    const second = local.judge(claim, passage, new AbortController().signal);
    worker.answer({ id: 2, kind: "judgment", judgment });
    await expect(second).resolves.toEqual(judgment);
    expect(worker.terminate).not.toHaveBeenCalled();
  });

  it("carries a sanitized mismatch code through the worker reply unchanged", async () => {
    const local = createLocalJudge();
    const done = local.judge(claim, passage, new AbortController().signal);
    worker.answer({ id: 1, kind: "judgment", judgment: { kind: "unverified", reason: "quote-not-found" } });
    await expect(done).resolves.toEqual({ kind: "unverified", reason: "quote-not-found" });
  });

  it("sends nothing for a judgment that is already answered or was aborted before it began", async () => {
    const local = createLocalJudge();
    const controller = new AbortController();
    const done = local.judge(claim, passage, controller.signal);
    worker.answer({ id: 1, kind: "judgment", judgment });
    await done;
    controller.abort();
    await expect(local.judge(claim, passage, controller.signal)).rejects.toThrow();
    expect(worker.sent.map(({ kind }) => kind)).toEqual(["judge"]);
  });

  it("still ends a worker that never answers the cancelled judgment", async () => {
    const local = createLocalJudge();
    const controller = new AbortController();
    const stuck = expect(local.judge(claim, passage, controller.signal)).rejects.toThrow();
    controller.abort();
    await vi.advanceTimersByTimeAsync(120_000);
    await stuck;
    expect(worker.terminate).toHaveBeenCalledTimes(1);
  });
});

describe("model worker queue", () => {
  function setup() {
    const started: number[] = [];
    const replies: ModelReply[] = [];
    const finish = new Map<number, { resolve: (reply: ModelReply) => void; reject: (error: Error) => void }>();
    const interrupt = vi.fn();
    const handle = createRequestQueue({
      run: (job: ModelJob) => {
        started.push(job.id);
        return new Promise((resolve, reject) => finish.set(job.id, { resolve, reject }));
      },
      interrupt,
      reply: (reply) => replies.push(reply),
    });
    const judge = (id: number) => handle({ id, kind: "judge", claim, passage });
    const cancel = (id: number) => handle({ id, kind: "cancel" });
    const end = async (id: number) => {
      finish.get(id)!.resolve({ id, kind: "judgment", judgment: { kind: "unverified" } });
      await new Promise((resolve) => setTimeout(resolve));
    };
    return { started, replies, finish, interrupt, judge, cancel, end };
  }

  it("starts a job at once, interrupts it when cancelled and then runs the next", async () => {
    const { started, replies, interrupt, judge, cancel, end } = setup();
    judge(1);
    expect(started).toEqual([1]);
    cancel(1);
    expect(interrupt).toHaveBeenCalledTimes(1);
    judge(2);
    expect(started).toEqual([1]);
    await end(1);
    expect(started).toEqual([1, 2]);
    await end(2);
    expect(replies.map(({ id }) => id)).toEqual([1, 2]);
  });

  it("drops a cancelled job that is still waiting without interrupting the running one", async () => {
    const { started, replies, interrupt, judge, cancel, end } = setup();
    judge(1);
    judge(2);
    judge(3);
    cancel(2);
    expect(interrupt).not.toHaveBeenCalled();
    expect(replies).toEqual([{ id: 2, kind: "error" }]);
    await end(1);
    await end(3);
    expect(started).toEqual([1, 3]);
    expect(replies.map(({ id }) => id)).toEqual([2, 1, 3]);
  });

  it("ignores a late cancel for an answered job while another one runs", async () => {
    const { replies, interrupt, judge, cancel, end } = setup();
    judge(1);
    await end(1);
    judge(2);
    cancel(1);
    expect(interrupt).not.toHaveBeenCalled();
    await end(2);
    expect(replies.map(({ id }) => id)).toEqual([1, 2]);
  });

  it("answers a failed job with an error and carries on", async () => {
    const { started, replies, finish, judge, end } = setup();
    judge(1);
    judge(2);
    finish.get(1)!.reject(new Error("GPU device lost"));
    await new Promise((resolve) => setTimeout(resolve));
    expect(replies).toEqual([{ id: 1, kind: "error" }]);
    await end(2);
    expect(started).toEqual([1, 2]);
  });
});
