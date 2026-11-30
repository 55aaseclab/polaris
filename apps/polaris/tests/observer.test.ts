import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, writeFile, chmod, mkdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadObservationSnapshot } from "../scripts/observer/observation-snapshot.ts";
import { projectRuntimeTraces } from "../scripts/observer/runtime-projection.ts";
import { createObserverFeed } from "../scripts/observer/observer-feed.ts";

const workspaceId = "11111111-1111-4111-8111-111111111111";
const validSnapshot = {
  workspaceId,
  packs: [{ id: "cve-genie-trial", flows: ["main"] }],
  runs: [
    {
      id: "run-1",
      flowId: "main",
      status: "succeeded",
      createdAt: "2026-11-20T00:00:00.000Z",
      updatedAt: "2026-11-21T00:00:00.000Z",
      steps: [{ id: "s1", status: "completed", createdAt: "2026-11-20T00:00:00.000Z", completedAt: "2026-11-20T01:00:00.000Z" }],
      artifacts: [{ id: "report", content: "secret-body", redacted: true }],
    },
  ],
  graphs: [{ packId: "cve-genie-trial", flowId: "main", flow: { nodes: [], edges: [] } }],
  events: { "run-1": [{ sequence: 1, type: "step" }] },
  setup: { completed: true, domainPackId: null, vaultId: null, enabledWorkflowKeys: ["cve-genie-trial"] },
};

test("observation snapshot loader fails closed and validates the workspace binding", async () => {
  const root = await mkdtemp(join(tmpdir(), "observer-"));
  const file = join(root, "observations.json");
  await writeFile(file, JSON.stringify(validSnapshot), { mode: 0o600 });
  const loaded = await loadObservationSnapshot(file, workspaceId);
  assert.equal(loaded.runs.length, 1);
  assert.equal(loaded.runs[0].artifacts[0].content, "", "redacted artifacts stay redacted");
  const blank = await loadObservationSnapshot(undefined, workspaceId);
  assert.deepEqual(blank.runs, []);
  await writeFile(file, JSON.stringify({ ...validSnapshot, workspaceId: "other" }), { mode: 0o600 });
  await assert.rejects(loadObservationSnapshot(file, workspaceId), /Wrong workspace/);
  await chmod(file, 0o644);
  await assert.rejects(loadObservationSnapshot(file, workspaceId), /Invalid observation file/);
  await rm(root, { recursive: true, force: true });
});

test("runtime projection is parameterized by consumer and paginates deterministically", () => {
  const page = projectRuntimeTraces(validSnapshot as never, { sourceId: "acme-observation", nativeHrefPrefix: "/integrations/acme", limit: 25 });
  assert.equal(page.source, "acme-observation");
  assert.equal(page.state, "ready");
  assert.equal(page.runs[0].nativeHref, "/integrations/acme/work/runs/run-1");
  assert.equal(page.runs[0].artifactRefs.length, 1);
  assert.equal(page.runs[0].steps[0].stepId, "s1");
  const empty = projectRuntimeTraces({ workspaceId, packs: [], runs: [], graphs: [], events: {}, setup: { completed: false, domainPackId: null, vaultId: null, enabledWorkflowKeys: [] } }, { configured: false });
  assert.equal(empty.state, "not_configured");
  assert.deepEqual(empty.runs, []);
});

test("observer feed serves read-only runs, run detail, graphs and events", async () => {
  const root = await mkdtemp(join(tmpdir(), "observer-feed-"));
  const file = join(root, "observations.json");
  await writeFile(file, JSON.stringify(validSnapshot), { mode: 0o600 });
  const feed = createObserverFeed({ snapshotFile: file, workspaceId, sourceId: "acme-observation", nativeHrefPrefix: "/integrations/acme" });
  const runs = (await feed.runs(new URLSearchParams("limit=25"))) as { state: string; runs: Array<{ runId: string }> };
  assert.equal(runs.state, "ready");
  assert.equal(runs.runs[0].runId, "run-1");
  const one = (await feed.run("run-1")) as { runId: string };
  assert.equal(one.runId, "run-1");
  const graphs = (await feed.graphs()) as Array<{ packId: string }>;
  assert.equal(graphs[0].packId, "cve-genie-trial");
  const events = (await feed.events("run-1")) as Array<{ sequence: number }>;
  assert.equal(events[0].sequence, 1);
  const unconfigured = createObserverFeed({ workspaceId });
  const none = (await unconfigured.runs(new URLSearchParams())) as { state: string };
  assert.equal(none.state, "not_configured");
  await rm(root, { recursive: true, force: true });
});
