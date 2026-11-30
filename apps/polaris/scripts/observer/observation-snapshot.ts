/**
 * Platform-agnostic observation snapshot loader.
 *
 * Reads a workspace-bound observation snapshot published by an external
 * workflow system. The file must be a regular 0600 file owned by the
 * running account, at most 16 MiB, and carry a matching workspaceId.
 * Fails closed on any path, permission, size, or shape violation; the
 * caller decides whether that is fatal or degrades to an empty state.
 *
 * No platform-specific types or imports: the snapshot schema is the
 * product's own observation contract, consumable by any integration.
 */
import { constants } from "node:fs";
import { open, realpath } from "node:fs/promises";
import { isAbsolute, resolve, sep } from "node:path";

export interface ObservationSnapshot {
  workspaceId: string;
  packs: Array<Record<string, unknown>>;
  runs: Array<Record<string, unknown>>;
  graphs: Array<Record<string, unknown>>;
  events: Record<string, Array<Record<string, unknown>>>;
  setup: {
    completed: boolean;
    domainPackId: string | null;
    vaultId: string | null;
    enabledWorkflowKeys: string[];
  };
}

const plain = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

const idPattern = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/;

const baseSetup: ObservationSnapshot["setup"] = {
  completed: false,
  domainPackId: null,
  vaultId: null,
  enabledWorkflowKeys: [],
};

export interface SnapshotOptions {
  /** Running account uid; when provided the file must be owned by it. */
  uid?: number;
  /** Repository/product root the snapshot must live outside of. */
  outside?: string;
}

export async function loadObservationSnapshot(
  file: string | undefined,
  workspaceId: string,
  options: SnapshotOptions = {},
): Promise<ObservationSnapshot> {
  const blank: ObservationSnapshot = { workspaceId, packs: [], runs: [], graphs: [], events: {}, setup: baseSetup };
  if (!file) return blank;
  if (!isAbsolute(file) || resolve(file) !== file) throw Error("Invalid observation path.");
  if (options.outside && (file === options.outside || file.startsWith(options.outside + sep))) {
    throw Error("Invalid observation path.");
  }
  if (await realpath(file) !== file) throw Error("Invalid observation path.");
  const handle = await open(file, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (!stat.isFile() || stat.nlink !== 1 || stat.mode & 0o077) throw Error("Invalid observation file.");
    if (typeof options.uid === "number" && stat.uid !== options.uid) throw Error("Invalid observation file.");
    if (stat.size > 16 * 1024 * 1024) throw Error("Invalid observation file.");
    const value: unknown = JSON.parse(await handle.readFile("utf8"));
    if (!plain(value) || value.workspaceId !== workspaceId) throw Error("Wrong workspace.");
    for (const key of ["packs", "runs", "graphs"]) {
      if (!Array.isArray(value[key]) || value[key].length > 20000 || !value[key].every(plain)) {
        throw Error("Invalid observations.");
      }
    }
    if (
      !value.packs.every((p: Record<string, unknown>) => idPattern.test(String(p.id)) && Array.isArray(p.flows)) ||
      !value.runs.every(
        (r: Record<string, unknown>) =>
          idPattern.test(String(r.id)) &&
          typeof r.flowId === "string" &&
          typeof r.updatedAt === "string" &&
          Array.isArray(r.steps) &&
          Array.isArray(r.artifacts),
      ) ||
      !value.graphs.every(
        (g: Record<string, unknown>) =>
          idPattern.test(String(g.packId)) && idPattern.test(String(g.flowId)) && plain(g.flow) &&
          Array.isArray(g.flow.nodes) && Array.isArray(g.flow.edges),
      )
    ) {
      throw Error("Invalid projections.");
    }
    const events = value.events ?? {};
    if (
      !plain(events) ||
      Object.entries(events).some(
        ([key, items]) => !idPattern.test(key) || !Array.isArray(items) || items.some((e) => !plain(e) || !Number.isSafeInteger(e.sequence)),
      )
    ) {
      throw Error("Invalid events.");
    }
    const setup = value.setup ?? baseSetup;
    if (!plain(setup) || typeof setup.completed !== "boolean" || !Array.isArray(setup.enabledWorkflowKeys)) {
      throw Error("Invalid workflow setup.");
    }
    const runs = value.runs.map((run: Record<string, unknown>) => ({
      ...run,
      artifacts: (run.artifacts as Array<Record<string, unknown>>).map((item) =>
        item.redacted ? { ...item, content: "" } : item,
      ),
    }));
    return { workspaceId, packs: value.packs, runs, graphs: value.graphs, events, setup };
  } finally {
    await handle.close();
  }
}
