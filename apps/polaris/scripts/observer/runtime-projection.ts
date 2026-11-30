/**
 * Typed facade over the platform-agnostic runtime projection core.
 * The canonical implementation is runtime-projection.mjs; adapters consume
 * it directly without a TypeScript toolchain.
 */
import {
  projectRuntimeTraces,
  normalizeProjectedRun,
} from "./runtime-projection.mjs";

export { projectRuntimeTraces, normalizeProjectedRun };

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

