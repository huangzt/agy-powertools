import test from 'node:test';
import assert from 'node:assert/strict';
import { JSDOM } from 'jsdom';
import {
  EFFORT_ORDER,
  parseEffortSuffix,
  groupExecutorFamilies,
  resolveActiveExecutor,
  formatEffortShort,
  formatModelShortName,
  buildOrchestratorTriggerParts,
  installOrchestratorExecutorMenu
} from '../lib/fork/orchestrator-executor-menu.mjs';

const SAMPLE_GROUPED = {
  'gemini-4-neon': {
    displayName: 'Gemini Neon',
    supportedThinkingLevels: [
      { thinkingSuffix: 'low', thinkingDisplayName: 'Low' },
      { thinkingSuffix: 'medium', thinkingDisplayName: 'Medium' },
      { thinkingSuffix: 'high', thinkingDisplayName: 'High' },
      { thinkingSuffix: 'xhigh', thinkingDisplayName: 'Extra High' }
    ]
  },
  'gemini-helium': {
    displayName: 'Gemini Helium',
    supportedThinkingLevels: [
      { thinkingSuffix: 'low', thinkingDisplayName: 'Low' },
      { thinkingSuffix: 'medium', thinkingDisplayName: 'Medium' },
      { thinkingSuffix: 'high', thinkingDisplayName: 'High' },
      { thinkingSuffix: 'xhigh', thinkingDisplayName: 'Extra High' }
    ]
  },
  'gemini-4-hydrogen': {
    displayName: 'Gemini Hydrogen',
    supportedThinkingLevels: [
      { thinkingSuffix: 'low', thinkingDisplayName: 'Low' },
      { thinkingSuffix: 'medium', thinkingDisplayName: 'Medium' },
      { thinkingSuffix: 'high', thinkingDisplayName: 'High' },
      { thinkingSuffix: 'xhigh', thinkingDisplayName: 'Extra High' }
    ]
  },
  'claude-sonnet-5-5': {
    displayName: 'Claude Sonnet 5.5',
    supportedThinkingLevels: [
      { thinkingSuffix: 'low', thinkingDisplayName: 'Low' },
      { thinkingSuffix: 'medium', thinkingDisplayName: 'Medium' },
      { thinkingSuffix: 'high', thinkingDisplayName: 'High' }
    ]
  }
};

const SAMPLE_EXECUTORS = [
  { label: 'Gemini Neon (High)', value: 1532, modelId: 'gemini-4-neon-high', iconDetails: { uri: 'https://example.com/gemini.png' } },
  { label: 'Gemini Neon (XHigh)', value: 1535, modelId: 'gemini-4-neon-xhigh', iconDetails: { uri: 'https://example.com/gemini.png' } },
  { label: 'Gemini Neon (Low)', value: 1534, modelId: 'gemini-4-neon-low', iconDetails: { uri: 'https://example.com/gemini.png' } },
  { label: 'Gemini Helium (XHigh)', value: 1559, modelId: 'gemini-helium-xhigh', iconDetails: { uri: 'https://example.com/gemini.png' } },
  { label: 'Gemini Helium (High)', value: 1556, modelId: 'gemini-helium-high', iconDetails: { uri: 'https://example.com/gemini.png' } },
  { label: 'Gemini Hydrogen (Medium)', value: 1526, modelId: 'gemini-4-hydrogen-medium', iconDetails: { uri: 'https://example.com/gemini.png' } },
  { label: 'Gemini Hydrogen (High)', value: 1525, modelId: 'gemini-4-hydrogen-high', iconDetails: { uri: 'https://example.com/gemini.png' } },
  { label: 'Claude Sonnet 5.5 (High)', value: 1405, modelId: 'claude-sonnet-5-5-high', iconDetails: { uri: 'https://example.com/claude.svg' } }
];

const SAMPLE_PLANNERS = [
  { label: 'Gemini Neon (XHigh)', value: 1535, modelId: 'gemini-4-neon-xhigh' },
  { label: 'Gemini Carbon (Medium)', value: 1437, modelId: 'gemini-4-carbon-medium' }
];

function createMockFiberEnv({
  withModelCtx = true,
  initialPlanner = 1535,
  initialExecutor = 1559,
  selectedModel = { label: 'Orchestrator (Neon)', value: 1537, modelId: 'gemini-pro-orchestrator-neon' }
} = {}) {
  const prefValues = {
    orchestratorModel: initialPlanner,
    orchestratorExecutorModel: initialExecutor
  };
  const prefCalls = [];
  const settingsListeners = new Set();
  const reduxListeners = new Set();
  let menuOpen = true;
  let currentSelected = selectedModel;
  const setSelectedCalls = [];

  const settingsCtx = {
    getState: () => ({
      getPrefValue: k => prefValues[k],
      setPrefValue: (k, v) => {
        prefValues[k] = v;
        prefCalls.push({ kind: 'single', key: k, value: v });
        for (const fn of settingsListeners) fn();
      },
      setPrefValues: obj => {
        Object.assign(prefValues, obj);
        prefCalls.push({ kind: 'batch', values: { ...obj } });
        for (const fn of settingsListeners) fn();
      }
    }),
    onDidChange: fn => {
      settingsListeners.add(fn);
      return { dispose: () => settingsListeners.delete(fn) };
    }
  };

  const reduxStore = {
    getState: () => ({
      userStatus: {
        cascadeModelConfigData: {
          groupedModels: SAMPLE_GROUPED
        }
      }
    }),
    subscribe: fn => {
      reduxListeners.add(fn);
      return () => reduxListeners.delete(fn);
    }
  };

  const modelCtx = withModelCtx ? {
    orchestratorPlanners: SAMPLE_PLANNERS,
    orchestratorExecutors: SAMPLE_EXECUTORS,
    orchestratorDefaultPlanner: SAMPLE_PLANNERS[0],
    selectedModel: currentSelected,
    modelOptions: [
      { label: 'Orchestrator (Neon)', value: 1537, modelId: 'gemini-pro-orchestrator-neon', disabled: false },
      { label: 'Gemini Neon (Medium)', value: 1533, modelId: 'gemini-4-neon-medium', disabled: false }
    ],
    setSelectedModel: m => {
      currentSelected = m;
      modelCtx.selectedModel = m;
      setSelectedCalls.push(m);
    },
    setIsOpen: val => { menuOpen = Boolean(val); }
  } : null;

  const fiberChain = {
    memoizedProps: { value: modelCtx || {} },
    return: {
      memoizedProps: { value: reduxStore },
      return: {
        memoizedProps: { value: settingsCtx },
        return: null
      }
    }
  };

  return {
    prefValues,
    prefCalls,
    setSelectedCalls,
    getMenuOpen: () => menuOpen,
    setSelectedModelDirect: m => {
      currentSelected = m;
      if (modelCtx) modelCtx.selectedModel = m;
      for (const fn of reduxListeners) fn();
    },
    attachFiber: el => { el.__reactFiber$test = fiberChain; },
    fiberOf: el => el?.__reactFiber$test || null
  };
}

test('pure helpers group families, respect effort order, and format combined trigger text without middle dots', () => {
  assert.deepEqual(EFFORT_ORDER, ['none', 'low', 'medium', 'high', 'xhigh', 'max']);
  assert.equal(parseEffortSuffix('gemini-4-neon-xhigh', ''), 'xhigh');
  assert.equal(parseEffortSuffix('', 'Claude Sonnet 5.5 (High)'), 'high');
  assert.equal(parseEffortSuffix('', 'Gemini Neon Extra High'), 'xhigh');
  assert.equal(formatEffortShort('xhigh'), 'XH');
  assert.equal(formatEffortShort('Extra High'), 'XH');
  assert.equal(formatEffortShort('high'), 'H');
  assert.equal(formatEffortShort('medium'), 'M');
  assert.equal(formatEffortShort('low'), 'L');
  assert.equal(formatEffortShort('max'), 'Max');
  assert.equal(formatEffortShort('none'), '');

  const families = groupExecutorFamilies(SAMPLE_EXECUTORS, SAMPLE_GROUPED);
  assert.deepEqual(families.map(f => f.key), ['gemini-4-neon', 'gemini-helium', 'gemini-4-hydrogen', 'claude-sonnet-5-5']);
  assert.deepEqual(families[0].efforts.map(e => e.suffix), ['low', 'high', 'xhigh']);
  assert.deepEqual(families[0].efforts.map(e => e.displayName), ['Low', 'High', 'Extra High']);
  assert.equal(families[0].defaultEffort?.suffix, 'high');
  assert.equal(families[1].iconUri, 'https://example.com/gemini.png');
  assert.equal(families[3].iconUri, 'https://example.com/claude.svg');

  assert.equal(resolveActiveExecutor(SAMPLE_EXECUTORS, 1559, SAMPLE_GROUPED)?.value, 1559);
  assert.equal(resolveActiveExecutor(SAMPLE_EXECUTORS, 0, SAMPLE_GROUPED)?.value, 1532); // first family high

  assert.equal(formatModelShortName({ modelId: 'gemini-4-neon-xhigh', label: 'Gemini Neon (XHigh)' }, SAMPLE_GROUPED), 'Neon XH');
  assert.equal(formatModelShortName('Orchestrator Gemini Neon Extra High', SAMPLE_GROUPED), 'Neon XH');
  assert.equal(formatModelShortName('Default (Gemini Pro)', SAMPLE_GROUPED), 'Default');

  const parts1 = buildOrchestratorTriggerParts({
    plannerLabel: 'Orchestrator Gemini Neon Extra High',
    executorOption: SAMPLE_EXECUTORS.find(e => e.value === 1559),
    groupedModels: SAMPLE_GROUPED
  });
  assert.equal(parts1.prefix, 'Orchestrator');
  assert.equal(parts1.summary, 'Neon XH / Helium XH');
  assert.ok(!parts1.summary.includes('·'));
  assert.ok(!parts1.tooltip.includes('·'));

  const parts2 = buildOrchestratorTriggerParts({
    plannerLabel: 'Orchestrator Gemini Neon Extra High',
    executorOption: SAMPLE_EXECUTORS.find(e => e.value === 1405),
    groupedModels: SAMPLE_GROUPED
  });
  assert.equal(parts2.summary, 'Neon XH / Sonnet 5.5 H');
});

test('desktop Scheme B menu injects vertical executor list, opens Level-3 submenu on hover, saves pref, and updates trigger', () => {
  const dom = new JSDOM(`<!doctype html><html lang="zh-CN"><body>
    <button type="button" data-testid="model-selector-trigger" data-model-label="Orchestrator Gemini Neon Extra High">
      <span data-testid="model-selector-trigger-label">Orchestrator Gemini Neon Extra High</span>
    </button>
    <div role="presentation" data-nested="" data-side="right" id="orch-positioner">
      <div role="menu" id="orch-menu">
        <div role="menuitem" data-testid="orchestrator-picker-row">Gemini Neon Extra High</div>
        <div role="menuitem" data-testid="orchestrator-picker-row">Gemini Carbon Medium</div>
      </div>
    </div>
  </body></html>`);
  const doc = dom.window.document;
  const trigger = doc.querySelector('[data-testid="model-selector-trigger"]');
  const nativeLabel = doc.querySelector('[data-testid="model-selector-trigger-label"]');
  const menu = doc.getElementById('orch-menu');
  const firstRow = menu.querySelector('[data-testid="orchestrator-picker-row"]');

  const env = createMockFiberEnv({ withModelCtx: true, initialPlanner: 1535, initialExecutor: 1559 });
  env.attachFiber(trigger);
  env.attachFiber(firstRow);

  const handle = installOrchestratorExecutorMenu(doc, {
    enabled: () => true,
    fiberOf: env.fiberOf,
    getLanguage: () => 'zh-CN'
  });

  try {
    // Planner header & executor section injected
    assert.equal(menu.querySelector('[data-testid="agy-orch-planner-header"]')?.textContent, '规划模型 (当前会话)');
    assert.equal(menu.querySelector('[data-testid="agy-orch-executor-header"]')?.textContent, '执行模型 (全局)');
    const execRows = [...menu.querySelectorAll('[data-testid="agy-orch-executor-row"]')];
    assert.equal(execRows.length, 4);
    assert.equal(execRows[1].getAttribute('data-model-base'), 'Gemini Helium');
    assert.equal(execRows[1].getAttribute('data-selected'), 'true');

    // Trigger combined label rendered without mutating nativeLabel textContent
    assert.equal(nativeLabel.getAttribute('data-agy-fork-orch-hidden'), 'true');
    assert.equal(nativeLabel.textContent, 'Orchestrator Gemini Neon Extra High');
    const forkLabel = trigger.querySelector('[data-testid="agy-orch-trigger-label"]');
    assert.equal(forkLabel?.textContent, 'Orchestrator Neon XH / Helium XH');
    assert.ok(forkLabel?.hasAttribute('data-agy-ext-root'));

    // Hover Gemini Hydrogen -> Level-3 floating submenu appears with Medium & High
    const hydrogenRow = execRows.find(r => r.getAttribute('data-model-base') === 'Gemini Hydrogen');
    hydrogenRow.dispatchEvent(new dom.window.Event('mouseenter'));
    assert.equal(hydrogenRow.getAttribute('data-highlighted'), 'true');

    const submenu = doc.querySelector('[data-testid="agy-orch-executor-submenu"]');
    assert.ok(submenu, 'Level-3 floating submenu should appear on hover');
    assert.equal(submenu.parentElement?.id, 'orch-positioner', 'Level-3 submenu should mount inside Base-UI positioner');
    assert.equal(submenu.style.position, 'absolute');
    assert.equal(submenu.getAttribute('data-side'), 'right');
    const effOpts = [...submenu.querySelectorAll('[data-testid="agy-orch-executor-effort"]')];
    assert.deepEqual(effOpts.map(b => b.getAttribute('data-effort')), ['medium', 'high']);

    // Click Medium -> persists orchestratorExecutorModel = 1526, closes menu, updates trigger
    effOpts[0].click();
    assert.equal(env.prefValues.orchestratorExecutorModel, 1526);
    assert.equal(env.getMenuOpen(), false);
    assert.equal(doc.querySelector('[data-testid="agy-orch-executor-submenu"]'), null);
    assert.equal(trigger.querySelector('[data-testid="agy-orch-trigger-label"]')?.textContent, 'Orchestrator Neon XH / Hydrogen M');

    // Hovering native planner row closes our Level-3 submenu
    hydrogenRow.dispatchEvent(new dom.window.Event('mouseenter'));
    assert.ok(doc.querySelector('[data-testid="agy-orch-executor-submenu"]'));
    firstRow.dispatchEvent(new dom.window.Event('mouseenter'));
    assert.equal(doc.querySelector('[data-testid="agy-orch-executor-submenu"]'), null);

    // Switching away from Orchestrator restores native trigger label cleanly
    trigger.setAttribute('data-model-label', 'Gemini Neon Medium');
    nativeLabel.textContent = 'Gemini Neon Medium';
    env.setSelectedModelDirect({ label: 'Gemini Neon (Medium)', value: 1533, modelId: 'gemini-4-neon-medium' });
    handle.sync();
    assert.equal(nativeLabel.getAttribute('data-agy-fork-orch-hidden'), null);
    assert.equal(trigger.querySelector('[data-testid="agy-orch-trigger-label"]'), null);
  } finally {
    handle.dispose();
  }

  // Cleanup check
  assert.equal(doc.querySelector('[data-agy-powertools-root="orchestrator-executor"]'), null);
  assert.equal(doc.getElementById('agy-fork-orch-style'), null);
  assert.equal(nativeLabel.getAttribute('data-agy-fork-orch-hidden'), null);
});

test('Settings Bvd dropdown without ModelSelectorProvider is strictly ignored', () => {
  const dom = new JSDOM(`<!doctype html><html lang="zh-CN"><body>
    <div role="menu" id="settings-bvd-menu">
      <div role="menuitem" data-testid="orchestrator-picker-row">Gemini Helium Extra High</div>
      <div role="menuitem" data-testid="orchestrator-picker-row">Gemini Hydrogen High</div>
    </div>
  </body></html>`);
  const doc = dom.window.document;
  const menu = doc.getElementById('settings-bvd-menu');
  const firstRow = menu.querySelector('[data-testid="orchestrator-picker-row"]');

  const env = createMockFiberEnv({ withModelCtx: false });
  env.attachFiber(firstRow);

  const handle = installOrchestratorExecutorMenu(doc, {
    enabled: () => true,
    fiberOf: env.fiberOf,
    getLanguage: () => 'zh-CN'
  });

  try {
    assert.equal(menu.querySelector('[data-testid="agy-orch-planner-header"]'), null);
    assert.equal(menu.querySelector('[data-testid="agy-orch-executor-section"]'), null);
  } finally {
    handle.dispose();
  }
});

test('mobile overlay drawer expands inline effort buttons on tap and saves immediately', () => {
  const dom = new JSDOM(`<!doctype html><html lang="en"><body>
    <div class="agy-overlay-panel" id="mobile-drawer">
      <button type="button" class="agy-overlay-item" data-testid="orchestrator-picker-row">Gemini Neon Extra High</button>
      <button type="button" class="agy-overlay-item" data-testid="orchestrator-picker-row">Gemini Carbon Medium</button>
    </div>
  </body></html>`);
  const doc = dom.window.document;
  const drawer = doc.getElementById('mobile-drawer');
  const firstRow = drawer.querySelector('[data-testid="orchestrator-picker-row"]');

  const env = createMockFiberEnv({ withModelCtx: true, initialPlanner: 1535, initialExecutor: 1559 });
  env.attachFiber(firstRow);

  const handle = installOrchestratorExecutorMenu(doc, {
    enabled: () => true,
    fiberOf: env.fiberOf,
    getLanguage: () => 'en'
  });

  try {
    assert.equal(drawer.querySelector('[data-testid="agy-orch-planner-header"]')?.textContent, 'Planning Model (This chat)');
    assert.equal(drawer.querySelector('[data-testid="agy-orch-executor-header"]')?.textContent, 'Execution Model (Global)');
    const heliumRow = [...drawer.querySelectorAll('[data-testid="agy-orch-executor-row"]')]
      .find(r => r.getAttribute('data-model-base') === 'Gemini Helium');
    assert.equal(heliumRow?.getAttribute('data-mobile'), 'true');
    assert.equal(drawer.querySelector('[data-testid="agy-orch-executor-mobile-efforts"]'), null);

    // Tap Helium -> expands inline efforts instead of floating hover menu
    heliumRow.click();
    assert.equal(doc.querySelector('[data-testid="agy-orch-executor-submenu"]'), null);
    const panel = drawer.querySelector('[data-testid="agy-orch-executor-mobile-efforts"]');
    assert.ok(panel);
    const highBtn = panel.querySelector('[data-effort="high"]');
    assert.ok(highBtn);
    highBtn.click();

    assert.equal(env.prefValues.orchestratorExecutorModel, 1556);
    assert.equal(env.getMenuOpen(), false);
  } finally {
    handle.dispose();
  }
});
