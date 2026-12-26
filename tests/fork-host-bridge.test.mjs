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
import * as accountHelpers from '../lib/account-helpers.mjs';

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

function createMiniDom() {
  class MiniElement {
    constructor(tag) {
      this.tagName = String(tag || 'div').toUpperCase();
      this.attrs = new Map();
      this.children = [];
      this.parentElement = null;
      this.style = {};
      this.textContent = '';
      this._classList = new Set();
      this.classList = {
        add: (...cls) => cls.forEach(c => c && this._classList.add(c)),
        remove: (...cls) => cls.forEach(c => this._classList.delete(c)),
        toggle: (c, force) => {
          const on = force === undefined ? !this._classList.has(c) : Boolean(force);
          if (on) this._classList.add(c);
          else this._classList.delete(c);
          return on;
        },
        contains: c => this._classList.has(c)
      };
    }
    get id() { return this.attrs.get('id') || ''; }
    set id(v) { this.attrs.set('id', String(v)); }
    get className() { return [...this._classList].join(' '); }
    set className(v) {
      this._classList = new Set(String(v || '').split(/\s+/).filter(Boolean));
    }
    get innerHTML() { return ''; }
    set innerHTML(v) {
      if (v === '') {
        for (const c of this.children) c.parentElement = null;
        this.children = [];
      }
    }
    get nextSibling() {
      if (!this.parentElement) return null;
      const idx = this.parentElement.children.indexOf(this);
      return idx >= 0 ? (this.parentElement.children[idx + 1] || null) : null;
    }
    setAttribute(k, v) {
      this.attrs.set(k, String(v));
      if (k === 'class') this.className = v;
    }
    getAttribute(k) { return this.attrs.has(k) ? this.attrs.get(k) : null; }
    removeAttribute(k) { this.attrs.delete(k); }
    appendChild(child) {
      if (child.parentElement) child.remove();
      child.parentElement = this;
      this.children.push(child);
      return child;
    }
    append(...nodes) { for (const n of nodes) this.appendChild(n); }
    prepend(child) {
      if (child.parentElement) child.remove();
      child.parentElement = this;
      this.children.unshift(child);
    }
    insertBefore(child, ref) {
      if (child.parentElement) child.remove();
      child.parentElement = this;
      if (!ref) {
        this.children.push(child);
        return child;
      }
      const idx = this.children.indexOf(ref);
      if (idx < 0) this.children.push(child);
      else this.children.splice(idx, 0, child);
      return child;
    }
    remove() {
      if (!this.parentElement) return;
      const idx = this.parentElement.children.indexOf(this);
      if (idx >= 0) this.parentElement.children.splice(idx, 1);
      this.parentElement = null;
    }
    addEventListener() {}
    closest(sel) {
      let cur = this;
      while (cur) {
        if (matchesSelector(cur, sel)) return cur;
        cur = cur.parentElement;
      }
      return null;
    }
    querySelectorAll(sel) {
      const out = [];
      const walk = node => {
        for (const c of node.children) {
          if (matchesSelector(c, sel)) out.push(c);
          walk(c);
        }
      };
      walk(this);
      return out;
    }
    querySelector(sel) { return this.querySelectorAll(sel)[0] || null; }
  }

  function matchesSimple(el, part) {
    let rest = part.trim();
    if (!rest) return false;
    const negs = [];
    rest = rest.replace(/:not\(([^)]+)\)/g, (_, inner) => { negs.push(inner); return ''; });
    const attrs = [];
    rest = rest.replace(/\[([^\]^=]+)(?:(\^?=)"([^"]*)")?\]/g, (_, k, op, v) => {
      attrs.push({ k: k.trim(), op: op || '', v: v ?? '' });
      return '';
    });
    const classes = [];
    rest = rest.replace(/\.([a-zA-Z0-9_-]+)/g, (_, c) => { classes.push(c); return ''; });
    let id = '';
    rest = rest.replace(/#([a-zA-Z0-9_-]+)/g, (_, i) => { id = i; return ''; });
    const tag = rest.trim().toUpperCase();
    if (tag && el.tagName !== tag) return false;
    if (id && el.id !== id) return false;
    for (const c of classes) if (!el.classList.contains(c)) return false;
    for (const a of attrs) {
      const actual = el.getAttribute(a.k);
      if (!a.op) { if (actual === null) return false; }
      else if (a.op === '=') { if (actual !== a.v) return false; }
      else if (a.op === '^=') { if (actual === null || !actual.startsWith(a.v)) return false; }
    }
    for (const n of negs) if (matchesSimple(el, n)) return false;
    return true;
  }

  function matchesCompound(el, sel) {
    const tokens = sel.trim().split(/\s+/);
    if (!matchesSimple(el, tokens[tokens.length - 1])) return false;
    let cur = el.parentElement;
    for (let i = tokens.length - 2; i >= 0; i--) {
      while (cur && !matchesSimple(cur, tokens[i])) cur = cur.parentElement;
      if (!cur) return false;
      cur = cur.parentElement;
    }
    return true;
  }

  function matchesSelector(el, sel) {
    return sel.split(',').some(branch => matchesCompound(el, branch));
  }

  const root = new MiniElement('html');
  const head = new MiniElement('head');
  const body = new MiniElement('body');
  root.append(head, body);
  const document = {
    head,
    body,
    createElement: tag => new MiniElement(tag),
    createElementNS: (_ns, tag) => new MiniElement(tag),
    getElementById: id => root.querySelector(`#${id}`),
    querySelector: sel => root.querySelector(sel),
    querySelectorAll: sel => root.querySelectorAll(sel),
    addEventListener() {}
  };
  return { document, MiniElement };
}

test('fork ui-extension renders reset countdowns in sidebar account popover and accounts table', async () => {
  const { document } = createMiniDom();
  const baseNow = Date.parse('2026-12-03T15:00:00Z');
  let fakeNow = baseNow;
  let language = 'zh-CN';
  const listeners = new Set();

  // Build popover DOM with two accounts (active + inactive)
  const popover = document.createElement('div');
  popover.setAttribute('data-testid', 'agy-account-popover');
  for (const [id, active] of [['acct-1', true], ['acct-2', false]]) {
    const item = document.createElement('button');
    item.setAttribute('data-testid', `agy-account-row-${id}`);
    if (active) item.setAttribute('data-active', 'true');
    const nativeGrid = document.createElement('div');
    nativeGrid.className = 'pt-acct-mini-grid';
    item.appendChild(nativeGrid);
    popover.appendChild(item);
  }
  document.body.appendChild(popover);

  // Build accounts overview table DOM
  const overview = document.createElement('section');
  overview.setAttribute('data-testid', 'agy-accounts-overview');
  const table = document.createElement('table');
  table.setAttribute('data-testid', 'agy-accounts-table');
  const colgroup = document.createElement('colgroup');
  const colQuota = document.createElement('col');
  colQuota.style.width = '214px';
  const colActions = document.createElement('col');
  colActions.style.width = '186px';
  colgroup.append(colQuota, colActions);
  const tbody = document.createElement('tbody');
  for (const [id, active] of [['acct-1', true], ['acct-2', false]]) {
    const tr = document.createElement('tr');
    tr.setAttribute('data-testid', `agy-account-row-${id}`);
    if (active) tr.setAttribute('data-active', 'true');
    const td = document.createElement('td');
    const nativeChips = document.createElement('div');
    nativeChips.className = 'pt-acct-quota-chips';
    td.appendChild(nativeChips);
    tr.appendChild(td);
    tbody.appendChild(tr);
  }
  table.append(colgroup, tbody);
  overview.appendChild(table);
  document.body.appendChild(overview);

  const accountsStore = {
    activeId: 'acct-1',
    accounts: [
      {
        id: 'acct-1',
        email: 'active@example.com',
        syncedAtMs: baseNow,
        groups: [
          {
            displayName: 'Gemini Models',
            buckets: [
              { bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.79, resetTimeMs: baseNow + 21 * 60_000 },
              { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.51, resetTimeMs: baseNow + (4 * 24 + 15) * 3600_000 }
            ]
          },
          {
            displayName: 'Claude and GPT models',
            buckets: [
              { bucketId: 'claude-5h', window: '5h', remainingFraction: 1, resetTimeMs: null },
              { bucketId: 'claude-weekly', window: 'weekly', remainingFraction: 0.5, resetTimeMs: baseNow + (4 * 24 + 13) * 3600_000 }
            ]
          }
        ]
      },
      {
        id: 'acct-2',
        email: 'backup@example.com',
        syncedAtMs: baseNow - 18 * 60_000,
        groups: [
          {
            displayName: 'Gemini Models',
            buckets: [
              // Already past reset time -> estimated ≈100%, should NOT display countdown
              { bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.2, resetTimeMs: baseNow - 5 * 60_000 },
              { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.38, resetTimeMs: baseNow + (3 * 3600 + 25 * 60) * 1000 }
            ]
          }
        ]
      }
    ]
  };

  class FakeDate extends Date {
    static now() { return fakeNow; }
  }

  const sandbox = {
    document,
    Date: FakeDate,
    AbortController,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Map,
    Set,
    Promise,
    Number,
    Math,
    Object,
    Array,
    String,
    Boolean,
    JSON,
    Error,
    __agyAccounts: accountHelpers
  };
  sandbox.globalThis = sandbox;

  const bundle = buildForkUiBundleSource();
  vm.runInNewContext(bundle, sandbox);

  const env = {
    options: () => ({ enabled: true, multiAccount: true, language }),
    accounts: () => accountsStore,
    account: () => ({ groups: [] }),
    capabilities: () => ({ email: 'active@example.com' }),
    accountFetchedAt: () => baseNow,
    subscribe: fn => { listeners.add(fn); return () => listeners.delete(fn); }
  };

  const runtime = sandbox.__agyForkExtension.bootWithEnv(env);
  try {
    // 1. Popover active account shows zh-CN reset countdowns and skips null resetTimeMs (Claude 5h 100%)
    const popItem1 = popover.querySelector('[data-testid="agy-account-row-acct-1"]');
    const popResets1 = popItem1.querySelectorAll('[data-agy-fork-reset="true"]').map(el => el.textContent);
    assert.deepEqual(popResets1, ['21分后', '4天15小时后', '4天13小时后']);

    // 2. Popover inactive account hides countdown for already-reset bucket (≈100%) and shows active countdown
    const popItem2 = popover.querySelector('[data-testid="agy-account-row-acct-2"]');
    const popResets2 = popItem2.querySelectorAll('[data-agy-fork-reset="true"]').map(el => el.textContent);
    assert.deepEqual(popResets2, ['3小时25分后']);
    const popVals2 = popItem2.querySelectorAll('.agy-fork-qval').map(el => el.textContent);
    assert.deepEqual(popVals2, ['≈100%', '38%']);

    // 3. Table widens quota column & tightens actions column, and renders matching reset countdowns
    assert.equal(colQuota.style.width, '340px');
    assert.equal(colActions.style.width, '168px');
    const tblRow1 = table.querySelector('[data-testid="agy-account-row-acct-1"]');
    const tblResets1 = tblRow1.querySelectorAll('[data-agy-fork-reset="true"]').map(el => el.textContent);
    assert.deepEqual(tblResets1, ['21分后', '4天15小时后', '4天13小时后']);

    const tblRow2 = table.querySelector('[data-testid="agy-account-row-acct-2"]');
    const tblResets2 = tblRow2.querySelectorAll('[data-agy-fork-reset="true"]').map(el => el.textContent);
    assert.deepEqual(tblResets2, ['3小时25分后']);

    // 4. Language change (en) & time progression invalidate sig in-place via env.subscribe
    language = 'en';
    fakeNow = baseNow + 10 * 60_000;
    for (const fn of listeners) fn();
    await new Promise(resolve => setTimeout(resolve, 70));

    const enPopResets = popover.querySelector('[data-testid="agy-account-row-acct-1"]')
      .querySelectorAll('[data-agy-fork-reset="true"]').map(el => el.textContent);
    assert.deepEqual(enPopResets, ['11m', '4d 14h', '4d 12h']);
    const enTblResets = table.querySelector('[data-testid="agy-account-row-acct-2"]')
      .querySelectorAll('[data-agy-fork-reset="true"]').map(el => el.textContent);
    assert.deepEqual(enTblResets, ['3h 15m']);

    language = 'zh-TW';
    for (const fn of listeners) fn();
    await new Promise(resolve => setTimeout(resolve, 70));

    const twPopResets = popover.querySelector('[data-testid="agy-account-row-acct-1"]')
      .querySelectorAll('[data-agy-fork-reset="true"]').map(el => el.textContent);
    assert.deepEqual(twPopResets, ['11分後', '4天14小時後', '4天12小時後']);

    // 5. Dispose cleans up injected fork nodes and restores native visibility markers
    runtime.dispose();
    assert.equal(document.querySelectorAll('[data-agy-powertools-root="fork-ui"]').length, 0);
    assert.equal(document.querySelectorAll('[data-agy-fork-replaced="true"]').length, 0);
  } finally {
    runtime.dispose();
  }
});

test('fork ui-extension replaces popover refresh button with refresh-all and surfaces remote errors', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: 'http://127.0.0.1:1234/',
    pretendToBeVisual: true
  });
  const { window } = dom;
  const { document } = window;

  const popover = document.createElement('div');
  popover.setAttribute('data-testid', 'agy-account-popover');
  const header = document.createElement('div');
  const nativeBtn = document.createElement('button');
  nativeBtn.type = 'button';
  nativeBtn.setAttribute('data-testid', 'agy-popover-refresh-quotas');
  nativeBtn.setAttribute('aria-label', '刷新当前账号额度');
  header.appendChild(nativeBtn);
  const popList = document.createElement('div');
  popList.className = 'pt-acct-pop-list';
  popover.append(header, popList);
  document.body.appendChild(popover);

  let activeRefreshed = 0;
  let loadCount = 0;
  const forkCalls = [];
  const sandbox = {
    window,
    document,
    navigator: { userAgent: 'Antigravity/2.43.0' },
    Node: window.Node,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    Event: window.Event,
    AbortController: window.AbortController,
    MutationObserver: window.MutationObserver,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    JSON,
    Promise,
    Error,
    console
  };
  sandbox.globalThis = sandbox;
  sandbox.__agyForkHost = payloadRaw => {
    const req = JSON.parse(payloadRaw);
    forkCalls.push(req);
    queueMicrotask(() => {
      if (req.method === 'fork.settingsGet') {
        sandbox.__agyForkReceive(req.id, { accountAutoRefresh: false, accountAutoRefreshMinutes: 30 });
      } else if (req.method === 'fork.refreshRemoteQuotas') {
        sandbox.__agyForkReceive(req.id, {
          ok: false,
          checked: 1,
          refreshed: 0,
          failed: 1,
          skipped: 0,
          errors: [{ accountId: 'acct-2', email: 'zhenting@example.com', authError: true, error: 'OAuth 客户端配置不匹配' }]
        });
      }
    });
  };

  vm.runInNewContext(buildForkUiBundleSource(), sandbox);
  const runtime = sandbox.__agyForkExtension.bootWithEnv({
    options: () => ({ enabled: true, multiAccount: true, language: 'zh-CN' }),
    accounts: () => ({
      activeId: 'acct-1',
      accounts: [
        { id: 'acct-1', email: 'active@example.com', hasCredential: true },
        { id: 'acct-2', email: 'zhenting@example.com', hasCredential: true }
      ]
    }),
    refreshAccountQuotas: async () => { activeRefreshed++; },
    loadAccounts: async () => { loadCount++; },
    subscribe: () => () => {}
  });

  try {
    assert.equal(nativeBtn.getAttribute('data-agy-fork-replaced'), 'true');
    const allBtn = popover.querySelector('[data-testid="agy-fork-popover-refresh-all"]');
    assert.ok(allBtn);
    assert.equal(allBtn.getAttribute('aria-label'), '刷新所有账号额度');
    assert.equal(allBtn.getAttribute('data-pt-tip'), '刷新所有账号额度');

    allBtn.click();
    await new Promise(resolve => setTimeout(resolve, 40));

    assert.equal(activeRefreshed, 1);
    assert.equal(loadCount, 1);
    assert.ok(forkCalls.some(c => c.method === 'fork.refreshRemoteQuotas' && c.accountId === ''));

    const errBar = popover.querySelector('[data-testid="agy-fork-popover-error"]');
    assert.ok(errBar);
    assert.match(errBar.textContent, /zh\*\*\*@example\.com: OAuth 客户端配置不匹配/);

    errBar.querySelector('.agy-fork-error-close').click();
    assert.equal(popover.querySelector('[data-testid="agy-fork-popover-error"]'), null);

    runtime.dispose();
    assert.equal(nativeBtn.getAttribute('data-agy-fork-replaced'), null);
    assert.equal(popover.querySelector('[data-testid="agy-fork-popover-refresh-all"]'), null);
  } finally {
    runtime.dispose();
  }
});

test('fork ui-extension enhances AddAccountModal with Refresh Token import mode', async () => {
  const { JSDOM } = await import('jsdom');
  const dom = new JSDOM('<!doctype html><html><head></head><body></body></html>', {
    url: 'http://127.0.0.1:1234/',
    pretendToBeVisual: true
  });
  const { window } = dom;
  const { document } = window;

  const dialog = document.createElement('div');
  dialog.setAttribute('data-testid', 'agy-add-account-dialog');
  const form = document.createElement('form');
  const nativeDesc = document.createElement('div');
  nativeDesc.className = 'pt-muted';
  nativeDesc.textContent = 'Google OAuth flow';
  const nativeActions = document.createElement('div');
  let closed = 0;
  const nativeCancel = document.createElement('button');
  nativeCancel.type = 'button';
  nativeCancel.setAttribute('data-testid', 'agy-add-account-cancel');
  nativeCancel.addEventListener('click', () => { closed++; });
  nativeActions.appendChild(nativeCancel);
  form.append(nativeDesc, nativeActions);
  dialog.appendChild(form);
  document.body.appendChild(dialog);

  let loadCount = 0;
  const forkCalls = [];
  const sandbox = {
    window,
    document,
    navigator: { userAgent: 'Antigravity/2.43.0' },
    Node: window.Node,
    Element: window.Element,
    HTMLElement: window.HTMLElement,
    Event: window.Event,
    AbortController: window.AbortController,
    MutationObserver: window.MutationObserver,
    setTimeout,
    clearTimeout,
    setInterval,
    clearInterval,
    Date,
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    JSON,
    Promise,
    Error,
    console
  };
  sandbox.globalThis = sandbox;
  sandbox.__agyForkHost = payloadRaw => {
    const req = JSON.parse(payloadRaw);
    forkCalls.push(req);
    queueMicrotask(() => {
      if (req.method === 'fork.settingsGet') {
        sandbox.__agyForkReceive(req.id, { accountAutoRefresh: false, accountAutoRefreshMinutes: 30 });
      } else if (req.method === 'fork.importRefreshToken') {
        sandbox.__agyForkReceive(req.id, {
          ok: true,
          updated: false,
          account: { id: 'acct-new1', email: 'imp@example.com', alias: req.alias, unified: false }
        });
      }
    });
  };

  vm.runInNewContext(buildForkUiBundleSource(), sandbox);
  const runtime = sandbox.__agyForkExtension.bootWithEnv({
    options: () => ({ enabled: true, multiAccount: true, language: 'zh-CN' }),
    accounts: () => ({ activeId: 'acct-1', accounts: [] }),
    loadAccounts: async () => { loadCount++; },
    subscribe: () => () => {}
  });

  try {
    const tabToken = dialog.querySelector('[data-testid="agy-fork-add-tab-token"]');
    assert.ok(tabToken);
    assert.equal(nativeDesc.getAttribute('data-agy-fork-add-hidden'), null);

    // Switch to Import Refresh Token mode
    tabToken.click();
    assert.equal(nativeDesc.getAttribute('data-agy-fork-add-hidden'), 'true');
    const tokenInput = dialog.querySelector('[data-testid="agy-fork-import-token-input"]');
    const aliasInput = dialog.querySelector('[data-testid="agy-fork-import-alias-input"]');
    const submitBtn = dialog.querySelector('[data-testid="agy-fork-import-submit"]');
    assert.ok(tokenInput && aliasInput && submitBtn);

    // Empty submit shows inline validation error
    submitBtn.click();
    assert.match(dialog.querySelector('[data-testid="agy-fork-import-error"]').textContent, /Refresh Token/);

    // Fill and submit
    tokenInput.value = '1//test-token';
    aliasInput.value = '公司备用号';
    submitBtn.click();
    await new Promise(resolve => setTimeout(resolve, 40));

    const rpc = forkCalls.find(c => c.method === 'fork.importRefreshToken');
    assert.ok(rpc);
    assert.equal(rpc.refreshToken, '1//test-token');
    assert.equal(rpc.alias, '公司备用号');
    assert.equal(loadCount, 1);
    assert.equal(closed, 1);

    runtime.dispose();
    assert.equal(dialog.querySelector('[data-testid="agy-fork-add-mode-tabs"]'), null);
    assert.equal(nativeDesc.getAttribute('data-agy-fork-add-hidden'), null);
  } finally {
    runtime.dispose();
  }
});
