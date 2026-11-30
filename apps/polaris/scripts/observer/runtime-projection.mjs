/**
 * Platform-agnostic runtime projection core.
 *
 * Plain JS so any platform adapter can consume the projection without a
 * TypeScript toolchain. The typed facade lives in runtime-projection.ts.
 */
import { createHash } from "node:crypto";

const object = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
const token = (value) => (typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(value) ? value : null);
const version = (value) => (typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:+-]{0,127}$/.test(value) ? value : null);
const instant = (value) => (typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null);
const states = new Set(["queued", "running", "waiting", "succeeded", "failed", "cancelled", "unknown"]);
const stepStates = new Set(["completed", "failed", "queued", "running", "waiting", "cancelled", "unknown"]);
const count = (value) => (Number.isSafeInteger(value) && value >= 0 && value <= 20000 ? value : 0);
const opaque = (value) => "artifact:" + createHash("sha256").update(JSON.stringify(value)).digest("hex");

export function normalizeProjectedRun(run, { sourceId = "runtime-observation", nativeHrefPrefix = "" } = {}) {
  return runMetadata(run, { sourceId, nativeHrefPrefix }, true);
}

function runMetadata(run, { sourceId = "runtime-observation", nativeHrefPrefix = "" } = {}, projected = false) {
  void sourceId;
  const runId = token(projected ? run.runId : run.id);
  if (!runId) throw Error("Invalid runtime trace.");
  const steps = Array.isArray(run.steps) ? run.steps : [];
  const artifacts = Array.isArray(projected ? run.artifactRefs : run.artifacts) ? (projected ? run.artifactRefs : run.artifacts) : [];
  const visibleSteps = steps
    .slice(-8)
    .filter(object)
    .map((step) => ({
      stepId: token(step.stepId) || token(step.id),
      status: stepStates.has(step.status) ? step.status : "unknown",
      createdAt: instant(step.createdAt),
      completedAt: instant(step.completedAt),
      ...(version(step.version) ? { version: step.version } : {}),
    }))
    .filter((step) => step.stepId);
  const artifactRefs = projected
    ? artifacts.filter((value) => typeof value === "string" && /^artifact:[a-f0-9]{64}$/.test(value)).slice(0, 8)
    : artifacts.slice(0, 8).filter((value) => object(value) && token(value.id)).map((value) => opaque([runId, value.id]));
  return {
    runId,
    nativeHref: `${nativeHrefPrefix}/work/runs/${encodeURIComponent(runId)}`,
    flowId: token(run.flowId),
    status: states.has(run.status) ? run.status : "unknown",
    createdAt: instant(run.createdAt),
    updatedAt: instant(run.updatedAt),
    ...(instant(run.startedAt) ? { startedAt: instant(run.startedAt) } : {}),
    ...(token(run.packId) ? { packId: run.packId } : {}),
    ...(version(run.flowVersion) ? { flowVersion: run.flowVersion } : {}),
    ...(version(run.packVersion) ? { packVersion: run.packVersion } : {}),
    steps: visibleSteps,
    stepCount: projected && count(run.stepCount) ? run.stepCount : steps.length,
    artifactRefs,
    artifactCount: projected && count(run.artifactCount) ? run.artifactCount : artifacts.length,
  };
}

export function projectRuntimeTraces(snapshot, options = {}) {
  const { sourceId = "runtime-observation", nativeHrefPrefix = "", configured = true } = options;
  const before = options.before ?? Number.MAX_SAFE_INTEGER;
  const limit = options.limit ?? 25;
  const now = options.now ?? Date.now();
  if (!Number.isSafeInteger(before) || before < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
    throw Error("Invalid trace query.");
  }
  if (!snapshot || !Array.isArray(snapshot.runs)) throw Error("Invalid trace query.");
  const runs = snapshot.runs
    .map((run) => runMetadata(run, { sourceId, nativeHrefPrefix }))
    .sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0) || a.runId.localeCompare(b.runId));
  const candidates = runs
    .map((run, index) => ({ ...run, cursor: runs.length - index }))
    .filter((run) => run.cursor < before);
  const page = [];
  let bytes = 0;
  for (const run of candidates.slice(0, limit)) {
    const size = Buffer.byteLength(JSON.stringify(run));
    if (page.length && bytes + size > 80 * 1024) break;
    page.push(run);
    bytes += size;
  }
  const dates = runs.flatMap((run) => [run.createdAt, run.updatedAt].filter(Boolean)).sort();
  return {
    schemaVersion: 1,
    source: sourceId,
    state: configured ? (runs.length ? "ready" : "empty") : "not_configured",
    generatedAt: new Date(now).toISOString(),
    coverage: {
      kind: "runtime-observation",
      count: configured ? runs.length : null,
      firstRecordedAt: dates[0] || null,
      lastRecordedAt: dates.at(-1) || null,
    },
    runs: configured ? page : [],
    nextCursor: configured && page.length < candidates.length ? page.at(-1)?.cursor || null : null,
  };
}
