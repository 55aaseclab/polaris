// Praxis adapter: provider contract for the platform data inventory and
// runtime trace feed. Reads the runtime observation feed exposed by the
// product's platform-agnostic observer module. Replace this file to
// integrate with a different platform.
import { projectRuntimeTraces as projectObservationTraces, normalizeProjectedRun } from './apps/polaris/scripts/observer/runtime-projection.mjs';

// The adapter owns this platform's mount prefix; the product core stays prefix-free.
export const projectRuntimeTraces = (snapshot, options = {}) => projectObservationTraces(snapshot, { nativeHrefPrefix: '/apps/polaris', ...options });

const instant = value => typeof value === 'string' && Number.isFinite(Date.parse(value)) ? new Date(value).toISOString() : null;
const count = value => Number.isSafeInteger(value) && value >= 0 && value <= 20000;

const metadata = {
  version: 1,
  appId: 'polaris',
  name: 'Polaris',
  role: 'runtime',
  cards: { supported: false, reason: 'runtime' },
  traces: { supported: true, source: 'runtime-observation' },
  nativeReads: ['/api/observer/runs'],
  dataSources: [{
    id: 'observations',
    label: 'Runtime observations',
    labels: { zh: '运行观察数据' },
    kind: 'json',
    location: { env: 'POLARIS_OBSERVATION_SNAPSHOT_FILE' },
    description: 'Workspace-bound read-only runtime observations published outside application source.',
  }],
};
export function describe() { return structuredClone(metadata); }
export async function getCards() { return { status: 'unsupported', items: [], reason: 'runtime' }; }
export async function getDataInventory(context) {
  const source = metadata.dataSources[0];
  try {
    const value = await context.resolveDataSource(structuredClone(source));
    return { status: 'ready', items: [{ id: source.id, label: source.label, labels: source.labels, kind: source.kind, ...value }] };
  } catch {
    return { status: 'unavailable', items: [{ id: source.id, label: source.label, labels: source.labels, kind: source.kind, status: 'unavailable', description: 'No runtime observation source is registered for this installation.' }] };
  }
}

export async function getTraces(context = {}) {
  const unavailable = () => ({ schemaVersion: 1, source: 'runtime-observation', state: 'unavailable', generatedAt: new Date(context.now ?? Date.now()).toISOString(), coverage: { kind: 'runtime-observation', count: null, firstRecordedAt: null, lastRecordedAt: null }, runs: [], nextCursor: null });
  if (typeof context.readNative !== 'function') return unavailable();
  try {
    const value = await context.readNative({ path: '/api/observer/runs', query: context.query || {} });
    if (value?.schemaVersion !== 1 || value.source !== 'runtime-observation' || !['ready', 'empty', 'not_configured'].includes(value.state) || !Array.isArray(value.runs) || value.runs.length > 50 || !instant(value.generatedAt) || typeof value.coverage !== 'object' || value.coverage === null || value.coverage.kind !== 'runtime-observation' || value.coverage.count !== null && !count(value.coverage.count) || value.nextCursor !== null && (!Number.isSafeInteger(value.nextCursor) || value.nextCursor < 1)) return unavailable();
    const runs = value.runs.map(run => {
      if (typeof run !== 'object' || run === null || !Number.isSafeInteger(run.cursor) || run.cursor < 1) throw Error('Invalid cursor.');
      return { ...normalizeProjectedRun(run, { nativeHrefPrefix: '/apps/polaris' }), cursor: run.cursor };
    });
    if (value.state !== 'ready' && runs.length) return unavailable();
    return { schemaVersion: 1, source: 'runtime-observation', state: value.state, generatedAt: instant(value.generatedAt), coverage: { kind: 'runtime-observation', count: value.coverage.count, firstRecordedAt: instant(value.coverage.firstRecordedAt), lastRecordedAt: instant(value.coverage.lastRecordedAt) }, runs, nextCursor: value.nextCursor };
  } catch { return unavailable(); }
}
