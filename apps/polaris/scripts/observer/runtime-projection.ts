/**
 * Platform-agnostic runtime projection.
 *
 * Projects an observation snapshot's runs into a normalized, paginated
 * runtime trace feed. The consumer is parameterized: `sourceId` names the
 * feed, `nativeHrefPrefix` is the URL prefix under which the consumer
 * mounts this product, so any integration (this repo ships one reference
 * adapter) can project the same snapshot without product changes.
 */
import { createHash } from "node:crypto";
import type { ObservationSnapshot } from "./observation-snapshot.ts";

export interface RuntimeTraceRun {
  runId: string;
  nativeHref: string;
  flowId: string | null;
  status: string;
  createdAt: string | null;
  updatedAt: string | null;
  startedAt?: string;
  packId?: string;
  flowVersion?: string;
  packVersion?: string;
  steps: Array<{ stepId: string; status: string; createdAt: string | null; completedAt: string | null; version?: string }>;
  stepCount: number;
  artifactRefs: string[];
  artifactCount: number;
  cursor?: number;
}

export interface RuntimeTracePage {
  schemaVersion: 1;
  source: string;
  state: "ready" | "empty" | "not_configured";
  generatedAt: string;
  coverage: { kind: string; count: number | null; firstRecordedAt: string | null; lastRecordedAt: string | null };
  runs: RuntimeTraceRun[];
  nextCursor: number | null;
}

export interface ProjectionOptions {
  sourceId?: string;
  nativeHrefPrefix?: string;
  configured?: boolean;
  before?: number;
  limit?: number;
  now?: number;
}

const object = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);
const token = (value: unknown) =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/.test(value) ? value : null;
const version = (value: unknown) =>
  typeof value === "string" && /^[A-Za-z0-9][A-Za-z0-9_.:+-]{0,127}$/.test(value) ? value : null;
const instant = (value: unknown) =>
  typeof value === "string" && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
const states = new Set(["queued", "running", "waiting", "succeeded", "failed", "cancelled", "unknown"]);
const stepStates = new Set(["completed", "failed", "queued", "running", "waiting", "cancelled", "unknown"]);
const count = (value: unknown) => (Number.isSafeInteger(value) && (value as number) >= 0 && (value as number) <= 20000 ? value as number : 0);
const opaque = (value: unknown) => "artifact:" + createHash("sha256").update(JSON.stringify(value)).digest("hex");

function runMetadata(
  run: Record<string, unknown>,
  { sourceId = "runtime-observation", nativeHrefPrefix = "" }: Pick<ProjectionOptions, "sourceId" | "nativeHrefPrefix">,
  projected = false,
): RuntimeTraceRun {
  const runId = token(projected ? run.runId : run.id);
  if (!runId) throw Error("Invalid runtime trace.");
  const steps = Array.isArray(run.steps) ? run.steps : [];
  const artifacts = Array.isArray(projected ? run.artifactRefs : run.artifacts)
    ? projected ? run.artifactRefs as Array<unknown> : run.artifacts as Array<unknown>
    : [];
  void sourceId;
  const visibleSteps = steps
    .slice(-8)
    .filter(object)
    .map((step) => ({
      stepId: token(step.stepId) || token(step.id),
      status: stepStates.has(step.status as string) ? step.status as string : "unknown",
      createdAt: instant(step.createdAt),
      completedAt: instant(step.completedAt),
      ...(version(step.version) ? { version: step.version } : {}),
    }))
    .filter((step) => step.stepId);
  const artifactRefs = projected
    ? artifacts.filter((value) => typeof value === "string" && /^artifact:[a-f0-9]{64}$/.test(value)).slice(0, 8) as string[]
    : artifacts.slice(0, 8).filter((value) => object(value) && token(value.id)).map((value) => opaque([runId, value.id]));
  return {
    runId,
    nativeHref: `${nativeHrefPrefix}/work/runs/${encodeURIComponent(runId)}`,
    flowId: token(run.flowId),
    status: states.has(run.status as string) ? run.status as string : "unknown",
    createdAt: instant(run.createdAt),
    updatedAt: instant(run.updatedAt),
    ...(instant(run.startedAt) ? { startedAt: instant(run.startedAt) } : {}),
    ...(token(run.packId) ? { packId: run.packId } : {}),
    ...(version(run.flowVersion) ? { flowVersion: run.flowVersion } : {}),
    ...(version(run.packVersion) ? { packVersion: run.packVersion } : {}),
    steps: visibleSteps,
    stepCount: projected && count(run.stepCount) ? run.stepCount as number : steps.length,
    artifactRefs,
    artifactCount: projected && count(run.artifactCount) ? run.artifactCount as number : artifacts.length,
  };
}

export function projectRuntimeTraces(
  snapshot: ObservationSnapshot | undefined,
  options: ProjectionOptions = {},
): RuntimeTracePage {
  const { sourceId = "runtime-observation", nativeHrefPrefix = "", configured = true } = options;
  const before = options.before ?? Number.MAX_SAFE_INTEGER;
  const limit = options.limit ?? 25;
  const now = options.now ?? Date.now();
  if (!Number.isSafeInteger(before) || before < 1 || !Number.isSafeInteger(limit) || limit < 1 || limit > 50) {
    throw Error("Invalid trace query.");
  }
  if (!snapshot || !Array.isArray(snapshot.runs)) throw Error("Invalid trace query.");
  const runs = (snapshot as ObservationSnapshot).runs
    .map((run) => runMetadata(run, { sourceId, nativeHrefPrefix }))
    .sort((a, b) => (Date.parse(b.updatedAt) || 0) - (Date.parse(a.updatedAt) || 0) || a.runId.localeCompare(b.runId));
  const candidates = runs
    .map((run, index) => ({ ...run, cursor: runs.length - index }))
    .filter((run) => run.cursor < before);
  const page: RuntimeTraceRun[] = [];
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
