// Zero-conflict CDP host bridge for fork extensions.
// Wraps connectCdp passed into startNativeIntegration (from sidecars/inspector/main.mjs)
// so upstream lib/native-host.mjs, lib/native-ui.js, lib/native-panels.js, lib/settings.mjs,
// lib/accounts.mjs, lib/credential-vault.mjs, and lib/locales/* need ZERO modifications.

import { readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { connectCdp } from '../native-host.mjs';
import { createProxyFetcher } from '../proxy.mjs';
import { createForkSettingsStore } from './settings.mjs';
import { importAccountFromRefreshToken, refreshAccountsRemoteQuotas } from './remote-quota.mjs';

const forkDir = dirname(fileURLToPath(import.meta.url));
export const FORK_BINDING_NAME = '__agyForkHost';

let cachedBundleSource = null;

export function buildForkUiBundleSource() {
  if (cachedBundleSource !== null) return cachedBundleSource;
  const projectPathMenu = readFileSync(join(forkDir, 'project-path-menu.mjs'), 'utf8')
    .replaceAll('export function', 'function');
  const orchestratorExecutorMenu = readFileSync(join(forkDir, 'orchestrator-executor-menu.mjs'), 'utf8')
    .replaceAll('export const', 'const')
    .replaceAll('export function', 'function');
  const uiExtension = readFileSync(join(forkDir, 'ui-extension.js'), 'utf8');
  cachedBundleSource = `(() => {\n${projectPathMenu}\n${orchestratorExecutorMenu}\n${uiExtension}\n})();\n`;
  return cachedBundleSource;
}

export function isUpstreamNativeSource(script) {
  return typeof script === 'string'
    && script.includes('globalThis.__agyResolveNativeBindings')
    && script.includes('globalThis.__agyPowertools');
}

export function wrapNativeScriptWithFork(script, { forkSource = buildForkUiBundleSource() } = {}) {
  if (!isUpstreamNativeSource(script) || script.includes('__agyForkExtension')) {
    return script;
  }
  return `${forkSource}\n${script}`;
}

export function createForkRpcHandler({
  dataDir = join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-powertools'),
  home = homedir(),
  settingsStore = createForkSettingsStore(dataDir),
  refreshRemote = opts => refreshAccountsRemoteQuotas({
    dataDir,
    fetcher: createProxyFetcher({ home }),
    ...opts
  }),
  importRefreshToken = opts => importAccountFromRefreshToken({
    dataDir,
    fetcher: createProxyFetcher({ home }),
    ...opts
  })
} = {}) {
  const inflight = new Map();

  return async function handleForkRpc(request) {
    const method = request?.method;
    if (method === 'fork.settingsGet') {
      return settingsStore.get();
    }
    if (method === 'fork.settingsSet') {
      return settingsStore.set(request.settings || {});
    }
    if (method === 'fork.importRefreshToken') {
      return await Promise.resolve(importRefreshToken({
        refreshTokenInput: typeof request.refreshToken === 'string' ? request.refreshToken : '',
        alias: typeof request.alias === 'string' ? request.alias : '',
        clientVersion: typeof request.clientVersion === 'string' ? request.clientVersion : ''
      }));
    }
    if (method === 'fork.refreshRemoteQuotas') {
      const key = String(request.accountId || '__all__');
      let job = inflight.get(key);
      if (!job) {
        job = Promise.resolve(refreshRemote({
          accountId: typeof request.accountId === 'string' ? request.accountId : '',
          includeActive: request.includeActive === true,
          clientVersion: typeof request.clientVersion === 'string' ? request.clientVersion : ''
        })).finally(() => {
          inflight.delete(key);
        });
        inflight.set(key, job);
      }
      return await job;
    }
    throw new Error('不支持的扩展操作');
  };
}

export function wrapCdpClientWithFork(client, {
  handleRpc,
  forkSource = buildForkUiBundleSource()
} = {}) {
  if (!client || typeof client.send !== 'function' || typeof client.onEvent !== 'function') {
    return client;
  }

  const origSend = client.send.bind(client);
  const origOnEvent = client.onEvent.bind(client);

  // Intercept __agyForkHost binding calls before upstream listeners see them.
  origOnEvent(async event => {
    if (event?.method !== 'Runtime.bindingCalled' || event?.params?.name !== FORK_BINDING_NAME) return;
    let request;
    try { request = JSON.parse(event.params.payload); } catch { return; }
    let reply;
    try {
      reply = await handleRpc(request);
    } catch (error) {
      reply = { error: error?.message || '扩展执行失败' };
    }
    try {
      await origSend('Runtime.evaluate', {
        expression: `globalThis.__agyForkReceive?.(${JSON.stringify(request.id)},${JSON.stringify(reply)})`,
        contextId: event.params.executionContextId
      });
    } catch {}
  });

  return {
    socket: client.socket,
    onEvent(listener) {
      return origOnEvent(event => {
        if (event?.method === 'Runtime.bindingCalled' && event?.params?.name === FORK_BINDING_NAME) return;
        listener(event);
      });
    },
    async send(method, params = {}) {
      if (method === 'Runtime.addBinding' && params?.name === '__agyPowertoolsHost') {
        const res = await origSend(method, params);
        await origSend('Runtime.addBinding', { name: FORK_BINDING_NAME }).catch(() => {});
        return res;
      }
      if (method === 'Page.addScriptToEvaluateOnNewDocument' && isUpstreamNativeSource(params?.source)) {
        return origSend(method, {
          ...params,
          source: wrapNativeScriptWithFork(params.source, { forkSource })
        });
      }
      if (method === 'Runtime.evaluate' && isUpstreamNativeSource(params?.expression)) {
        return origSend(method, {
          ...params,
          expression: wrapNativeScriptWithFork(params.expression, { forkSource })
        });
      }
      return origSend(method, params);
    }
  };
}

export function createForkCdpConnect({
  baseConnect = connectCdp,
  dataDir = join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-powertools'),
  home = homedir(),
  handleRpc = createForkRpcHandler({ dataDir, home }),
  forkSource = buildForkUiBundleSource()
} = {}) {
  return async function forkConnectCdp(url) {
    const rawClient = await baseConnect(url);
    return wrapCdpClientWithFork(rawClient, { handleRpc, forkSource });
  };
}
