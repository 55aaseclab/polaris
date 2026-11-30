export const localCompose = {
  services: {
    polaris: {
      build: {
        context: './third_party/polaris',
        dockerfile: 'Dockerfile.praxis',
        args: { PRAXIS_UID: '${PRAXIS_UID:-1000}', PRAXIS_GID: '${PRAXIS_GID:-1000}' },
      },
      command: ['node', '/app/node_modules/.pnpm/tsx@4.22.4/node_modules/tsx/dist/cli.mjs', 'scripts/portal/serve.mts'],
      ports: ['${PRAXIS_APP_BIND_ADDRESS:-${PRAXIS_BIND_ADDRESS:-127.0.0.1}}:8787:8787'],
      environment: {
        HOST: '0.0.0.0',
        PORT: '8787',
        HEALTH_URL: 'http://0.0.0.0:8787/healthz',
        POLARIS_OBSERVATION_SNAPSHOT_FILE: '/data/observations/snapshot.json',
        POLARIS_OBSERVATION_WORKSPACE_ID: '${workspaceId}',
      },
      volumes: [{ type: 'bind', source: '${observationsSource}', target: '/data/observations', bind: { create_host_path: false } }],
    },
  },
};
