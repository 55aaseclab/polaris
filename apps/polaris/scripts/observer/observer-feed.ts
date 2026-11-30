/**
 * Platform-agnostic observer feed wiring.
 *
 * Binds an observation snapshot (file + workspace id, both from the
 * environment by default) to the runtime projection, and exposes a
 * read-only fetch handler. Any integration can mount this handler under
 * its own URL prefix; the product owns the contract, the integration
 * owns the mount.
 */
import type { IncomingMessage, ServerResponse } from "node:http";
import { loadObservationSnapshot, type ObservationSnapshot } from "./observation-snapshot.ts";
import { projectRuntimeTraces } from "./runtime-projection.ts";

export interface ObserverFeedOptions {
  snapshotFile?: string;
  workspaceId: string;
  sourceId?: string;
  nativeHrefPrefix?: string;
  uid?: number;
  outside?: string;
}

export interface ObserverFeed {
  runs: (query: URLSearchParams) => Promise<unknown>;
  run: (runId: string) => Promise<unknown>;
  graphs: () => Promise<unknown>;
  events: (runId: string) => Promise<unknown>;
}

export function createObserverFeed(options: ObserverFeedOptions): ObserverFeed {
  const sourceId = options.sourceId ?? "runtime-observation";
  const nativeHrefPrefix = options.nativeHrefPrefix ?? "";
  const load = (): Promise<ObservationSnapshot> =>
    loadObservationSnapshot(options.snapshotFile, options.workspaceId, {
      uid: options.uid,
      outside: options.outside,
    });
  return {
    async runs(query: URLSearchParams) {
      const snapshot = await load();
      const before = query.has("before") ? Number(query.get("before")) : Number.MAX_SAFE_INTEGER;
      const limit = query.has("limit") ? Number(query.get("limit")) : 25;
      return projectRuntimeTraces(snapshot, { sourceId, nativeHrefPrefix, configured: Boolean(options.snapshotFile), before, limit });
    },
    async run(runId: string) {
      const snapshot = await load();
      const projected = projectRuntimeTraces(snapshot, { sourceId, nativeHrefPrefix, limit: 50 });
      return projected.runs.find((run) => run.runId === runId) ?? null;
    },
    async graphs() {
      return (await load()).graphs;
    },
    async events(runId: string) {
      return (await load()).events[runId] ?? [];
    },
  };
}

/** Read-only HTTP handler: GET/HEAD only, loopback or trusted-proxy mounts. */
export function observerFetchHandler(feed: ObserverFeed) {
  return async (request: IncomingMessage, response: ServerResponse, pathname: string, query: URLSearchParams): Promise<boolean> => {
    if (request.method !== "GET" && request.method !== "HEAD") {
      response.writeHead(405, { Allow: "GET, HEAD" });
      response.end(JSON.stringify({ error: "Read-only observer." }));
      return true;
    }
    const answer = (status: number, body: unknown) => {
      response.writeHead(status, { "Content-Type": "application/json; charset=utf-8" });
      response.end(JSON.stringify(body));
    };
    if (pathname === "/api/observer/runs") return answer(200, await feed.runs(query)), true;
    const runMatch = /^\/api\/observer\/runs\/([^/]+)$/.exec(pathname);
    if (runMatch) return answer(200, await feed.run(decodeURIComponent(runMatch[1]))), true;
    if (pathname === "/api/observer/graphs") return answer(200, await feed.graphs()), true;
    const eventMatch = /^\/api\/observer\/events\/([^/]+)$/.exec(pathname);
    if (eventMatch) return answer(200, await feed.events(decodeURIComponent(eventMatch[1]))), true;
    return false;
  };
}
