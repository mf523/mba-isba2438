import { afterEach, expect, it, vi } from "vitest";
import { EXAMPLE_ARXIV_IDS } from "../../lite/lib/collection/example-ids";
import { downloadExamplePapers } from "../../lite/lib/collection/example";

afterEach(() => vi.unstubAllGlobals());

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
