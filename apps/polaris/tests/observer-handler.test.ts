import test from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { mkdtemp, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createObserverFeed, observerFetchHandler } from "../scripts/observer/observer-feed.ts";

const workspaceId = "ws-handler";

async function startServer(feed: ReturnType<typeof createObserverFeed>) {
  const handler = observerFetchHandler(feed);
  const server = createServer(async (req, res) => {
    const url = new URL(req.url ?? "/", "http://localhost");
    const handled = await handler(req, res, url.pathname, url.searchParams);
    if (!handled) { res.writeHead(404); res.end(); }
  });
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  return { url: `http://127.0.0.1:${(server.address() as { port: number }).port}`, close: () => server.close() };
}

test("the observer handler serves the read-only feed and rejects mutations", async () => {
  const root = await mkdtemp(join(tmpdir(), "observer-handler-"));
  const file = join(root, "observations.json");
  await writeFile(file, JSON.stringify({
    workspaceId, packs: [], runs: [{ id: "run-9", flowId: "main", status: "running", createdAt: "2026-11-20T00:00:00.000Z", updatedAt: "2026-11-20T00:00:01.000Z", steps: [], artifacts: [] }], graphs: [], events: {},
    setup: { completed: false, domainPackId: null, vaultId: null, enabledWorkflowKeys: [] },
  }), { mode: 0o600 });
  const { url, close } = await startServer(createObserverFeed({ snapshotFile: file, workspaceId }));
  const runs = await fetch(`${url}/api/observer/runs?limit=10`);
  assert.equal(runs.status, 200);
  const body = await runs.json() as { state: string; runs: Array<{ runId: string }> };
  assert.equal(body.state, "ready"); assert.equal(body.runs[0].runId, "run-9");
  const detail = await fetch(`${url}/api/observer/runs/run-9`);
  assert.equal(((await detail.json()) as { runId: string }).runId, "run-9");
  const events = await fetch(`${url}/api/observer/events/run-9`);
  assert.equal(events.status, 200);
  const post = await fetch(`${url}/api/observer/runs`, { method: "POST" });
  assert.equal(post.status, 405);
  await close(); await rm(root, { recursive: true, force: true });
});

