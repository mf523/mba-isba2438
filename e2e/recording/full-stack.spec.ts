import { expect, test, type Request } from "@playwright/test";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { writeFile } from "node:fs/promises";
import { resolve } from "node:path";

const exec = promisify(execFile);
type MapRecord = {
  id: string; title: string;
  mapClaims: { claimId: string; claim: { text: string; edges: { id: string; relation: string; quote: string | null; verifyState: string }[] } }[];
};
function snapshot(map: MapRecord) {
  return { id: map.id, title: map.title, claims: map.mapClaims.map((entry) => ({
    id: entry.claimId, text: entry.claim.text,
    edges: entry.claim.edges.map(({ id, relation, quote, verifyState }) => ({ id, relation, quote, verifyState })),
  })) };
}
test.skip(process.env.RECORDING_LIVE !== "1", "Opt in to the real-model Docker restart recording check.");

test("accounts, real papers, edits, drafts, deletions and full-stack persistence", async ({ page, context, request }, info) => {
  const email = `recording-${Date.now()}@example.test`;
  const password = process.env.RECORDING_PASSWORD || "recording-demo-password";
  const baseURL = String(info.project.use.baseURL);
  const projectDir = process.env.RECORDING_PROJECT_DIR;
  expect(projectDir, "RECORDING_PROJECT_DIR must point to the fresh clone").toBeTruthy();
  const projectName = process.env.COMPOSE_PROJECT_NAME || "claimatlas-recording";
  const evidenceTimings: { flow: string; milliseconds: number; status: number }[] = [];
  const starts = new Map<Request, { flow: string; time: number }>();
  const statuses = new Map<Request, number>();
  page.on("response", (response) => statuses.set(response.request(), response.status()));
  let flow = "setup";
  page.on("request", (r) => {
    if (r.method() === "POST" && new RegExp("/maps/[^/]+/expand$").test(r.url())) starts.set(r, { flow, time: Date.now() });
  });
  page.on("requestfinished", (r) => {
    const started = starts.get(r);
    if (started) {
      evidenceTimings.push({ flow: started.flow, milliseconds: Date.now() - started.time, status: statuses.get(r) ?? 0 });
      console.log(`[timing] ${started.flow}: evidence request ${Date.now() - started.time}ms`);
    }
  });
  const revision = (await exec("git", ["rev-parse", "HEAD"], { cwd: projectDir })).stdout.trim();
  const proof: Record<string, unknown> = { revision, email, baseURL, evidenceTimings, startedAt: new Date().toISOString() };
  const mapIds: string[] = [];
  const paperIds: string[] = [];
  let uploadedPdf: Buffer;
  try {
    await test.step("Sign up, sign out and sign back in", async () => {
      await page.goto("/signin");
      await page.locator('form[action="/api/auth/register"] input[name="email"]').fill(email);
      await page.locator('form[action="/api/auth/register"] input[name="password"]').fill(password);
      await page.locator('form[action="/api/auth/register"] button').click();
      await expect(page.locator(".site-header")).toContainText(`Signed in as ${email}`);
      await page.locator('form[action="/api/auth/signout"] button').click();
      await expect(page.locator(".site-header")).toContainText("Anonymous mode");
      await page.getByRole("link", { name: "Sign in", exact: true }).click();
      await page.locator('form[action="/api/auth/signin"] input[name="email"]').fill(email);
      await page.locator('form[action="/api/auth/signin"] input[name="password"]').fill(password);
      await page.locator('form[action="/api/auth/signin"] button').click();
      await expect(page.locator(".site-header")).toContainText(`Signed in as ${email}`);
      console.log("[recording] sign-up and sign-in passed");
    });

    await test.step("Run the one-click example through the real model", async () => {
      flow = "example paper";
      const uploaded = page.waitForResponse((r) => r.url().endsWith("/api/v1/papers/example") && r.request().method() === "POST", { timeout: 90_000 });
      await page.getByRole("button", { name: "Try an example paper" }).click();
      const response = await uploaded;
      expect(response.status()).toBe(201);
      const { paper } = await response.json();
      paperIds.push(paper.id);
      console.log(`[recording] example uploaded: ${paper.id}`);
      await page.waitForURL((url) => url.pathname.startsWith("/maps/") && url.pathname !== "/maps/new", { timeout: 25 * 60_000 });
      await expect(page.getByTestId("map-title")).toHaveText("Attention Is All You Need");
      mapIds.push(page.url().split("/").pop()!);
      await expect(page.getByTestId("claim-card")).toHaveCount(3);
      const extracted = await (await page.request.get(`/api/v1/papers/${paper.id}`)).json();
      expect(extracted.paper.claims.every((claim: { extractionMethod: string }) => claim.extractionMethod === "MODEL")).toBe(true);
      await page.getByTestId("claim-card").first().locator(".claim-text").click();
      await expect(page.getByTestId("inspector")).toBeVisible();
      const boxes = await page.getByTestId("claim-card").evaluateAll((cards) => cards.map((card) => {
        const r = card.getBoundingClientRect();
        return { x: r.x, y: r.y, width: r.width, bottom: r.bottom };
      }));
      for (let i = 1; i < boxes.length; i++) {
        expect(Math.abs(boxes[i].width - boxes[0].width)).toBeLessThan(1);
        expect(boxes[i].x).toBe(boxes[0].x);
        expect(boxes[i].y).toBeGreaterThan(boxes[i - 1].bottom);
      }
      const panel = await page.getByTestId("inspector").boundingBox();
      expect(panel!.x).toBeGreaterThan(boxes[0].x + boxes[0].width);
      expect(boxes[0].x).toBeGreaterThanOrEqual(20);
      expect(panel!.x + panel!.width).toBeLessThanOrEqual(1420);
      await expect(page.locator("main")).not.toContainText("Sentence candidate");
      await expect(page.locator("main")).not.toContainText("Seeded sample edge");
      await page.screenshot({ path: info.outputPath("example-map.png"), fullPage: true });
      console.log("[recording] example map and layout passed");
    });

    await test.step("Upload a real BERT PDF and reopen its saved claims", async () => {
      flow = "BERT upload";
      const pdf = await request.get("https://arxiv.org/pdf/1810.04805", { timeout: 90_000 });
      expect(pdf.ok()).toBe(true);
      const buffer = await pdf.body();
      uploadedPdf = buffer;
      expect(buffer.subarray(0, 5).toString()).toBe("%PDF-");
      await page.goto("/upload");
      const uploaded = page.waitForResponse((r) => r.url().endsWith("/api/v1/papers") && r.request().method() === "POST", { timeout: 90_000 });
      await page.locator("input#pdf").setInputFiles({ name: "1810.04805.pdf", mimeType: "application/pdf", buffer });
      const response = await uploaded;
      expect(response.status()).toBe(201);
      const { paper } = await response.json();
      paperIds.push(paper.id);
      console.log(`[recording] BERT uploaded: ${paper.id}`);
      await expect(page.locator(".claim-pick li").first()).toBeVisible({ timeout: 25 * 60_000 });
      await expect(page.getByLabel("Map title")).toHaveValue(/BERT/);
      const extracted = await (await page.request.get(`/api/v1/papers/${paper.id}`)).json();
      expect(extracted.paper.claims.every((claim: { extractionMethod: string }) => claim.extractionMethod === "MODEL")).toBe(true);
      await page.goto("/");
      const uploadRow = page.locator(".upload-row").filter({ has: page.locator(`a[href="/upload?paper=${paper.id}"]`) });
      page.once("dialog", (dialog) => dialog.accept("Renamed BERT upload"));
      await uploadRow.getByRole("button", { name: "Rename", exact: true }).click();
      await expect(uploadRow).toContainText("Renamed BERT upload");
      await page.reload();
      await expect(uploadRow).toContainText("Renamed BERT upload");
      page.once("dialog", (dialog) => dialog.accept(extracted.paper.title));
      await uploadRow.getByRole("button", { name: "Rename", exact: true }).click();
      await expect(uploadRow).toContainText(extracted.paper.title);
      await uploadRow.locator("a").click();
      await expect(page.locator(".claim-pick li").first()).toBeVisible();
      await expect(page.getByLabel("Map title")).toHaveValue(/BERT/);
      await page.getByRole("button", { name: "Build map", exact: true }).click();
      await page.waitForURL((url) => url.pathname.startsWith("/maps/") && url.pathname !== "/maps/new", { timeout: 20 * 60_000 });
      mapIds.push(page.url().split("/").pop()!);
      await expect(page.getByTestId("map-title")).toContainText("BERT");
      console.log("[recording] real upload, reopen and map passed");
    });

    const savedDraft = "Retrieval augmented generation improves factual accuracy on knowledge-intensive tasks.";
    await test.step("Save, restore, reuse and delete drafts; build and edit an own-claim map", async () => {
      flow = "own claim";
      await page.goto("/maps/new");
      await page.locator(".text-area").fill(savedDraft);
      await page.getByTestId("save-draft").click();
      const removable = "This second draft is only for the delete check.";
      await page.locator(".text-area").fill(removable);
      await page.getByTestId("save-draft").click();
      await page.reload();
      await expect(page.locator(".text-area")).toHaveValue(removable);
      await expect(page.getByTestId("drafts-list")).toContainText(savedDraft);
      const unwanted = page.getByTestId("drafts-list").locator("li").filter({ hasText: removable });
      await unwanted.getByRole("button", { name: "Delete", exact: true }).click();
      await unwanted.getByRole("button", { name: "Really delete?" }).click();
      await expect(unwanted).toHaveCount(0);
      await page.getByTestId("drafts-list").getByRole("button", { name: "Reuse" }).click();
      await expect(page.locator(".text-area")).toHaveValue(savedDraft);
      await page.getByRole("button", { name: "Create claim map" }).click();
      await page.waitForURL((url) => url.pathname.startsWith("/maps/") && url.pathname !== "/maps/new", { timeout: 20 * 60_000 });
      mapIds.push(page.url().split("/").pop()!);
      await expect(page.getByTestId("claim-card")).toHaveCount(1);
      await page.getByRole("button", { name: "Rename", exact: true }).click();
      await page.getByLabel("Map title").fill("Recording: retrieval evidence");
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByTestId("map-title")).toHaveText("Recording: retrieval evidence");
      flow = "edited own claim";
      await page.getByTitle("Edit claim").click();
      await page.getByLabel("Claim text").fill("Retrieval augmented generation improves factual accuracy compared with parametric-only models.");
      await page.getByRole("button", { name: "Save", exact: true }).click();
      await expect(page.getByTestId("claim-card")).toContainText("parametric-only models", { timeout: 20 * 60_000 });
      await expect(page.getByTitle("Edit claim")).toBeEnabled({ timeout: 20 * 60_000 });
      flow = "refreshed own claim";
      await page.getByRole("button", { name: "Find evidence", exact: true }).click();
      await expect(page.getByRole("button", { name: "Find evidence", exact: true })).toBeEnabled({ timeout: 20 * 60_000 });
      await expect(page.locator(".error-box")).toHaveCount(0);
      await page.getByTitle("Delete claim", { exact: true }).click();
      await page.getByTitle("Click again to delete", { exact: true }).click();
      await expect(page.locator(".error-box")).toContainText("root of a map");
      console.log("[recording] drafts, own claim, rename, edit and root-delete guard passed");
    });

    await test.step("Remove a real evidence link and verify it stays removed after reload", async () => {
      flow = "disposable evidence map";
      await page.goto("/maps/new");
      await page.locator(".text-area").fill(savedDraft);
      await page.getByRole("button", { name: "Create claim map" }).click();
      await page.waitForURL((url) => url.pathname.startsWith("/maps/") && url.pathname !== "/maps/new", { timeout: 20 * 60_000 });
      const id = page.url().split("/").pop()!;
      const { map } = await (await page.request.get(`/api/v1/maps/${id}`)).json();
      const edges = map.mapClaims[0].claim.edges;
      expect(edges.length).toBeGreaterThan(0);
      await page.getByTestId("claim-card").first().locator(".claim-text").click();
      const rows = page.getByTestId("edge-row");
      await expect(rows).toHaveCount(edges.length);
      const removed = page.waitForResponse((response) => response.request().method() === "DELETE" && response.url().includes("/api/v1/edges/"));
      await rows.first().getByRole("button", { name: "Remove link", exact: true }).click();
      const response = await removed;
      expect(response.status()).toBe(200);
      const { deleted } = await response.json();
      await expect(rows).toHaveCount(edges.length - 1);
      await page.reload();
      await page.getByTestId("claim-card").first().locator(".claim-text").click();
      await expect(rows).toHaveCount(edges.length - 1);
      expect((await page.request.get(`/api/v1/edges/${deleted}`)).status()).toBe(404);
      await page.getByRole("button", { name: "Delete map", exact: true }).click();
      await page.getByRole("button", { name: "Really delete?" }).click();
      await page.waitForURL(baseURL + "/");
      console.log("[recording] evidence-link removal and reload passed");
    });

    await test.step("Delete a real upload with claims and evidence, then its map", async () => {
      flow = "disposable upload";
      await page.goto("/upload");
      const uploaded = page.waitForResponse((r) => r.url().endsWith("/api/v1/papers") && r.request().method() === "POST", { timeout: 90_000 });
      await page.locator("input#pdf").setInputFiles({ name: "delete-check.pdf", mimeType: "application/pdf", buffer: uploadedPdf! });
      const { paper } = await (await uploaded).json();
      await expect(page.locator(".claim-pick li").first()).toBeVisible({ timeout: 25 * 60_000 });
      await page.getByLabel("Map title").fill("Disposable upload map");
      await page.getByRole("button", { name: "Build map", exact: true }).click();
      await page.waitForURL((url) => url.pathname.startsWith("/maps/") && url.pathname !== "/maps/new", { timeout: 20 * 60_000 });
      const discarded = page.url();
      await page.goto("/");
      const row = page.locator(".upload-row").filter({ has: page.locator(`a[href="/upload?paper=${paper.id}"]`) });
      page.once("dialog", (dialog) => dialog.accept());
      await row.getByRole("button", { name: "Delete", exact: true }).click();
      await expect(row).toHaveCount(0);
      expect((await page.request.get(`/api/v1/papers/${paper.id}`)).status()).toBe(404);
      await page.goto(discarded);
      await expect(page.getByTestId("claim-card")).toHaveCount(0);
      await expect(page.getByTestId("canvas")).toContainText("No claims on this map yet");
      await page.getByRole("button", { name: "Delete map", exact: true }).click();
      await page.getByRole("button", { name: "Really delete?" }).click();
      await page.waitForURL(baseURL + "/");
      expect((await page.request.get(discarded.replace("/maps/", "/api/v1/maps/"))).status()).toBe(404);
      console.log("[recording] real-upload cascade and map deletion passed");
    });

    const snapshots: ReturnType<typeof snapshot>[] = [];
    for (const id of mapIds) {
      const { map } = await (await page.request.get(`/api/v1/maps/${id}`)).json();
      snapshots.push(snapshot(map));
    }
    proof.maps = snapshots;
    proof.paperIds = paperIds;
    const ids = paperIds.map((id) => { if (!/^[a-z0-9]+$/i.test(id)) throw new Error("Unexpected paper id"); return `'${id}'`; }).join(",");
    const sql = `SELECT json_agg(t) FROM (SELECT p.id, p.title, j.status, j.error, round(extract(epoch FROM (j."updatedAt" - j."claimedAt"))::numeric, 3) AS "extractionSeconds" FROM "ExtractionJob" j JOIN "Paper" p ON p.id=j."paperId" WHERE p.id IN (${ids})) t;`;
    const timing = await exec("docker", ["compose", "-p", projectName, "--project-directory", projectDir!, "exec", "-T", "postgres", "psql", "-U", "claimatlas", "-d", "claimatlas", "-At", "-c", sql]);
    proof.extraction = JSON.parse(timing.stdout.trim());
    console.log(`[timing] extraction ${timing.stdout.trim()}`);

    await test.step("Restart all containers and verify the same account, uploads, maps and drafts", async () => {
      await page.goto("/");
      const restarted = await exec("bash", [resolve("scripts/demo-restart.sh"), "recording"], {
        env: { ...process.env, COMPOSE_PROJECT_NAME: projectName, DEMO_PROJECT_DIR: projectDir, DEMO_BASE_URL: baseURL, DEMO_BUILD: "0" },
        timeout: 300_000, maxBuffer: 2 * 1024 * 1024,
      });
      console.log(restarted.stdout);
      await info.attach("restart-log", { body: restarted.stdout + restarted.stderr, contentType: "text/plain" });
      await page.reload();
      await expect(page.locator(".site-header")).toContainText(`Signed in as ${email}`);
      for (const saved of snapshots) {
        await page.getByRole("link", { name: saved.title, exact: true }).click();
        await expect(page.getByTestId("map-title")).toHaveText(saved.title);
        const { map } = await (await page.request.get(`/api/v1/maps/${saved.id}`)).json();
        expect(snapshot(map)).toEqual(saved);
        for (const claim of saved.claims) await expect(page.getByTestId("claim-card").filter({ hasText: claim.text })).toBeVisible();
        await page.goto("/");
      }
      for (const id of paperIds) await expect(page.locator(`.upload-row a[href="/upload?paper=${id}"]`)).toBeVisible();
      await page.goto("/maps/new");
      await expect(page.getByTestId("drafts-list")).toContainText(savedDraft);
      await page.goto(`/maps/${mapIds[0]}`);
      await page.getByTestId("claim-card").first().locator(".claim-text").click();
      await page.screenshot({ path: info.outputPath("after-restart.png"), fullPage: true });
      await context.storageState({ path: info.outputPath("recording-session.json") });
      proof.persistence = "passed";
      console.log("[recording] all browser flows and full-stack persistence passed");
    });
    proof.passed = true;
  } finally {
    proof.finishedAt = new Date().toISOString();
    await writeFile(info.outputPath("proof.json"), JSON.stringify(proof, null, 2));
  }
});
