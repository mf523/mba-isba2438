import { afterEach, expect, it, vi } from "vitest";
import { EXAMPLE_ARXIV_IDS } from "../../lite/lib/collection/example-ids";
import { downloadExamplePapers } from "../../lite/lib/collection/example";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const pdfHeaders = { "content-type": "application/pdf" };

function streamingPdf(signal: AbortSignal) {
  let stream!: ReadableStreamDefaultController<Uint8Array>;
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      stream = controller;
      signal.addEventListener("abort", () => controller.error(signal.reason), { once: true });
    },
  });
  return { stream, response: new Response(body, { headers: pdfHeaders }) };
}

it("configures five distinct arXiv identifiers and no other example data", () => {
  expect(EXAMPLE_ARXIV_IDS).toHaveLength(5);
  for (const id of EXAMPLE_ARXIV_IDS) expect(id).toMatch(/^\d{4}\.\d{5}v[1-9]\d*$/);
  const paperIds = EXAMPLE_ARXIV_IDS.map((id) => id.split("v")[0]);
  expect(new Set(paperIds).size).toBe(5);
  expect(paperIds).toContain("1706.03762");
});

it("requests only configured PDF paths without credentials, redirects or a referrer", async () => {
  const fetch = vi.fn<(url: string, options: RequestInit) => Promise<Response>>(async () =>
    new Response("test PDF bytes", { headers: { "content-type": "application/pdf" } }),
  );
  vi.stubGlobal("fetch", fetch);
  const files = await downloadExamplePapers(new AbortController().signal);
  expect(fetch.mock.calls.map(([url]) => url)).toEqual(EXAMPLE_ARXIV_IDS.map((id) => `https://arxiv.org/pdf/${id}`));
  for (const [, options] of fetch.mock.calls) {
    expect(options).toMatchObject({ credentials: "omit", redirect: "error", referrerPolicy: "no-referrer", cache: "no-store" });
    expect(options.body).toBeUndefined();
  }
  expect(files.map(({ name, type }) => [name, type])).toEqual(
    EXAMPLE_ARXIV_IDS.map((id) => [`${id}.pdf`, "application/pdf"]),
  );
});

it.each([
  [503, "application/pdf"],
  [200, "text/html"],
])("rejects the batch on an invalid arXiv response (%i, %s)", async (status, type) => {
  const fetch = vi.fn<(url: string, options: RequestInit) => Promise<Response>>(async () =>
    new Response("failure response", { status, headers: { "content-type": type } }),
  );
  vi.stubGlobal("fetch", fetch);
  await expect(downloadExamplePapers(new AbortController().signal)).rejects.toThrow("arXiv did not serve a PDF");
  expect(fetch.mock.calls.every(([, options]) => options.signal?.aborted)).toBe(true);
});

it("keeps a slow PDF download alive with headers and body progress past 30 seconds", async () => {
  vi.useFakeTimers();
  const bytes = new TextEncoder();
  vi.stubGlobal("fetch", async (url: string, { signal }: { signal: AbortSignal }) => {
    if (!url.endsWith(EXAMPLE_ARXIV_IDS[0])) return new Response("test PDF bytes", { headers: pdfHeaders });
    await new Promise((resolve) => setTimeout(resolve, 20_000));
    const { stream, response } = streamingPdf(signal);
    setTimeout(() => stream.enqueue(bytes.encode("first ")), 20_000);
    setTimeout(() => {
      stream.enqueue(bytes.encode("last"));
      stream.close();
    }, 40_000);
    return response;
  });

  const download = downloadExamplePapers(new AbortController().signal);
  const completed = expect(download).resolves.toHaveLength(5);
  await vi.advanceTimersByTimeAsync(60_000);
  await completed;
  const [first] = await download;
  expect(await first.text()).toBe("first last");
  expect(vi.getTimerCount()).toBe(0);
});

it.each(["before headers", "mid-body"])("aborts a PDF stalled %s and permits retry", async (stall) => {
  vi.useFakeTimers();
  let shouldStall = true;
  const fetch = vi.fn(async (url: string, { signal }: { signal: AbortSignal }) => {
    if (!shouldStall) return new Response("retried", { headers: pdfHeaders });
    // Keep a sibling active to verify that progress is measured per request.
    if (!url.endsWith(EXAMPLE_ARXIV_IDS[0])) {
      const { stream, response } = streamingPdf(signal);
      const timer = setInterval(() => stream.enqueue(new Uint8Array([1])), 10_000);
      signal.addEventListener("abort", () => clearInterval(timer), { once: true });
      return response;
    }
    if (stall === "before headers") {
      return new Promise<Response>((_, reject) => {
        signal.addEventListener("abort", () => reject(signal.reason), { once: true });
      });
    }
    const { stream, response } = streamingPdf(signal);
    stream.enqueue(new Uint8Array([1, 2, 3]));
    return response;
  });
  vi.stubGlobal("fetch", fetch);

  const download = downloadExamplePapers(new AbortController().signal);
  const failed = expect(download).rejects.toMatchObject({ name: "TimeoutError" });
  await vi.advanceTimersByTimeAsync(30_000);
  await failed;
  expect(fetch.mock.calls.every(([, { signal }]) => signal.aborted)).toBe(true);
  expect(vi.getTimerCount()).toBe(0);

  shouldStall = false;
  const files = await downloadExamplePapers(new AbortController().signal);
  expect(await Promise.all(files.map((file) => file.text()))).toEqual(EXAMPLE_ARXIV_IDS.map(() => "retried"));
  expect(vi.getTimerCount()).toBe(0);
});
