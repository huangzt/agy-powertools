import test from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createForkSettingsStore, DEFAULT_FORK_SETTINGS } from '../lib/fork/settings.mjs';
import {
  FORK_BINDING_NAME,
  buildForkUiBundleSource,
  createForkRpcHandler,
  wrapCdpClientWithFork,
  wrapNativeScriptWithFork
} from '../lib/fork/host-bridge.mjs';
import { nativeSource } from '../lib/native-host.mjs';

test('createForkSettingsStore persists settings independently and migrates legacy keys once', () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-fork-settings-'));
  try {
    // Legacy migration from settings.json
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({
      accountAutoRefresh: false,
      accountAutoRefreshMinutes: 15
    }), 'utf8');
    const store = createForkSettingsStore(dir);
    assert.deepEqual(store.get(), { accountAutoRefresh: false, accountAutoRefreshMinutes: 15 });

    // Invalid values fall back to defaults cleanly
    const updated = store.set({ accountAutoRefresh: true, accountAutoRefreshMinutes: 999 });
    assert.deepEqual(updated, { accountAutoRefresh: true, accountAutoRefreshMinutes: DEFAULT_FORK_SETTINGS.accountAutoRefreshMinutes });

    const saved = store.set({ accountAutoRefreshMinutes: 60 });
    assert.deepEqual(saved, { accountAutoRefresh: true, accountAutoRefreshMinutes: 60 });
    assert.deepEqual(createForkSettingsStore(dir).get(), { accountAutoRefresh: true, accountAutoRefreshMinutes: 60 });
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('buildForkUiBundleSource parses cleanly and wraps upstream nativeSource without modifying it', () => {
  const bundle = buildForkUiBundleSource();
  assert.doesNotThrow(() => new vm.Script(bundle));
  assert.ok(bundle.includes('installProjectPathMenu'));
  assert.ok(bundle.includes('__agyForkExtension'));

  const upstreamSrc = nativeSource('https://127.0.0.1:1234', []);
  const wrapped = wrapNativeScriptWithFork(upstreamSrc);
  assert.ok(wrapped.startsWith(bundle));
  assert.ok(wrapped.endsWith(upstreamSrc));
  // Idempotent
  assert.equal(wrapNativeScriptWithFork(wrapped), wrapped);
  // Non-native scripts stay untouched
  assert.equal(wrapNativeScriptWithFork('1 + 1'), '1 + 1');
});

test('wrapCdpClientWithFork adds __agyForkHost binding, injects fork bundle, and routes fork RPCs cleanly', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-fork-bridge-'));
  try {
    const sent = [];
    const rawListeners = [];
    const upstreamEvents = [];
    const rawClient = {
      socket: { close() {} },
      onEvent(fn) { rawListeners.push(fn); },
      async send(method, params) {
        sent.push({ method, params });
        return { ok: true };
      }
    };

    const refreshCalls = [];
    const handleRpc = createForkRpcHandler({
      dataDir: dir,
      refreshRemote: async opts => {
        refreshCalls.push(opts);
        return { ok: true, checked: 1, refreshed: 1, failed: 0, skipped: 0, errors: [] };
      }
    });

    const wrapped = wrapCdpClientWithFork(rawClient, { handleRpc, forkSource: '/*FORK*/' });
    wrapped.onEvent(ev => upstreamEvents.push(ev));

    // 1. Adding __agyPowertoolsHost automatically adds __agyForkHost
    await wrapped.send('Runtime.addBinding', { name: '__agyPowertoolsHost' });
    assert.deepEqual(sent.map(s => s.params.name), ['__agyPowertoolsHost', FORK_BINDING_NAME]);

    // 2. Injecting upstream nativeSource prepends fork bundle
    const fakeNative = 'globalThis.__agyResolveNativeBindings; globalThis.__agyPowertools;';
    await wrapped.send('Page.addScriptToEvaluateOnNewDocument', { source: fakeNative });
    assert.equal(sent.at(-1).params.source, '/*FORK*/\n' + fakeNative);

    // 3. __agyForkHost events are handled internally and NOT leaked to upstream listeners
    for (const fn of rawListeners) {
      await fn({
        method: 'Runtime.bindingCalled',
        params: {
          name: FORK_BINDING_NAME,
          executionContextId: 7,
          payload: JSON.stringify({ id: 42, method: 'fork.settingsSet', settings: { accountAutoRefreshMinutes: 15 } })
        }
      });
    }
    assert.equal(upstreamEvents.length, 0);
    const evalReply = sent.find(s => s.method === 'Runtime.evaluate' && s.params.expression.includes('__agyForkReceive?.(42,'));
    assert.ok(evalReply);
    assert.ok(evalReply.params.expression.includes('"accountAutoRefreshMinutes":15'));

    // 4. Remote quota RPC routes cleanly
    for (const fn of rawListeners) {
      await fn({
        method: 'Runtime.bindingCalled',
        params: {
          name: FORK_BINDING_NAME,
          executionContextId: 7,
          payload: JSON.stringify({ id: 43, method: 'fork.refreshRemoteQuotas', accountId: 'acct-2', clientVersion: '2.36.0' })
        }
      });
    }
    assert.equal(refreshCalls.length, 1);
    assert.equal(refreshCalls[0].accountId, 'acct-2');

    // 5. Upstream __agyPowertoolsHost events still pass straight through untouched
    for (const fn of rawListeners) {
      await fn({ method: 'Runtime.bindingCalled', params: { name: '__agyPowertoolsHost', payload: '{}' } });
    }
    assert.equal(upstreamEvents.length, 1);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
