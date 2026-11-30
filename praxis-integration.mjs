// Praxis distribution adapter for the Polaris control plane.
// The product core (observer feed, workflow engine) is platform-agnostic;
// this adapter is the only Praxis-specific surface and can be replaced by
// another platform's adapter without product changes.
import { localCompose } from './praxis/local-compose.mjs';

// The observation feed is a platform-integration surface consumed over the
// loopback native port; the workbench proxy must never forward it.
const route = ({ pathname }) => {
  let decoded = pathname;
  try { decoded = decodeURIComponent(pathname); } catch { return { deny: 404 }; }
  if (/^\/api\/observer(?:\/|$)/.test(decoded) || /^\/api\/praxis(?:\/|$)/.test(decoded)) return { deny: 404 };
  return { binding: 'native' };
};

const normalizeRun = run => ({
  appId: 'polaris',
  kind: 'runtime',
  status: run.status,
  workflow: { id: run.flowId, runId: run.runId, ...(run.flowVersion ? { version: run.flowVersion } : {}) },
  runtime: {
    runId: run.runId,
    ...(run.packId ? { packId: run.packId } : {}),
    ...(run.packVersion ? { packVersion: run.packVersion } : {}),
    stepCount: run.stepCount,
    artifactCount: run.artifactCount,
    startedAt: run.startedAt ?? null,
    createdAt: run.createdAt,
    updatedAt: run.updatedAt,
  },
  committed: null,
  readback: 'not_recorded',
  steps: (run.steps || []).map(step => ({
    stage: 'runtime',
    stepId: step.stepId,
    status: step.status,
    createdAt: step.createdAt,
    completedAt: step.completedAt,
    ...(step.version ? { revision: step.version } : {}),
  })),
  artifacts: run.artifactRefs,
  reference: { href: run.nativeHref },
});

export function createIntegration({ z }) {
  void z;
  return {
    schemaVersion: 1,
    appId: 'polaris',
    web: {
      slug: 'polaris',
      policy: 'platform-admin',
      kind: 'proxy',
      nativePort: 8787,
      route,
      runtimeTrace: { path: '/api/observer/runs', normalizeRun },
    },
    storage: {
      rootId: 'polaris',
      sources: [],
      inventory: {
        includeWithInput: 'polaris',
        project({ polaris, workspaceId, object, file, add }) {
          if (!object(polaris)) { add({ label: '数据位置', kind: 'unknown', description: '尚未登记可核实的数据位置。' }); return; }
          if (typeof polaris.observationsFile === 'string' && polaris.observationsFile) file('只读工作区观测', 'json', polaris.observationsFile);
          if (typeof polaris.dataRoot === 'string' && polaris.dataRoot) {
            file('业务数据根', 'directory', polaris.dataRoot);
            file('当前控制数据库', 'sqlite', `${polaris.dataRoot}/control/state/control.sqlite`);
            if (workspaceId) file('工作区运行配置与 Vault 定义', 'directory', `${polaris.dataRoot}/control/workspaces/${workspaceId}`);
            file('采集断点和快照', 'directory', `${polaris.dataRoot}/collection-jobs`);
            file('工作区与执行数据', 'directory', `${polaris.dataRoot}/vault-data`);
          }
          file('浏览器资料与状态', 'directory', polaris.browserProfiles);
          file('浏览器二进制缓存', 'cache', polaris.browserCache, '缓存不等同于业务事实数据。');
          file('独立工具会话', 'directory', polaris.codexHome);
        },
      },
      relocation: {
        legacyEnvironment: { variable: 'POLARIS_DATA_ROOT', input: 'polaris' },
        legacyConfiguration: {
          input: 'polaris',
          configFile: 'polaris.json',
          enabledKey: 'enabled',
          relocationPolicy: 'unavailable',
          bindings: { dataRoot: '$root' },
        },
      },
    },
    deployment: {
      stack: { services: [{ name: 'polaris', port: 8787 }] },
      localCompose,
      provider: { port: 8787, portEnvs: ['POLARIS_PORT', 'PORT'] },
      platformFiles: ['apps/polaris/scripts/observer/runtime-projection.mjs'],
      native: { dockerfile: 'Dockerfile.praxis', command: ['node', '/app/node_modules/.pnpm/tsx@4.22.4/node_modules/tsx/dist/cli.mjs', 'scripts/portal/serve.mts'] },
      runtime: {
        POLARIS_OBSERVATION_SNAPSHOT_FILE: '/data/observations/snapshot.json',
        POLARIS_OBSERVATION_WORKSPACE_ID: '${workspaceId}',
      },
      volumes: ['polaris'],
    },
  };
}
