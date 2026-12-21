// Zero-conflict Orchestrator Execution Model selector (Scheme B: vertical list + Level-3 hover submenu)
// + Composer trigger combined short label ("Orchestrator Neon XH / Helium XH").
// Self-contained (no imports) so host-bridge.mjs can inline it cleanly alongside project-path-menu.mjs.

export const EFFORT_ORDER = ['none', 'low', 'medium', 'high', 'xhigh', 'max'];

const ORCH_EFFORT_SUFFIX_RE = /-(none|low|medium|high|xhigh|max)(?:-effort)?$/i;
const ORCH_PAREN_EFFORT_RE = /\s*\((off|none|low|medium|high|xhigh|extra\s+high|max)\)\s*$/i;
const ORCH_TRAIL_EFFORT_RE = /\s+(extra\s+high|xhigh|high|medium|low|max|none|off)$/i;
const ORCH_DEFAULT_EFFORT_LABELS = {
  none: 'Off',
  low: 'Low',
  medium: 'Medium',
  high: 'High',
  xhigh: 'Extra High',
  max: 'Max'
};
const ORCH_MENU_LABELS = {
  'zh-CN': {
    plannerHeader: '规划模型 (当前会话)',
    executorHeader: '执行模型 (全局)',
    plannerTooltip: '规划模型',
    executorTooltip: '执行模型'
  },
  'zh-TW': {
    plannerHeader: '規劃模型 (目前對話)',
    executorHeader: '執行模型 (全域)',
    plannerTooltip: '規劃模型',
    executorTooltip: '執行模型'
  },
  en: {
    plannerHeader: 'Planning Model (This chat)',
    executorHeader: 'Execution Model (Global)',
    plannerTooltip: 'Planning',
    executorTooltip: 'Execution'
  }
};

function orchNormalizeEffortToken(raw) {
  const s = String(raw || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!s) return '';
  if (s === 'extra high' || s === 'xhigh') return 'xhigh';
  if (s === 'off' || s === 'none') return 'none';
  if (s === 'low' || s === 'medium' || s === 'high' || s === 'max') return s;
  return '';
}

function orchStripBrandPrefix(name) {
  return String(name || '').trim().replace(/^(?:gemini|claude)\s+/i, '').trim();
}

function orchStripTrailingEffort(label) {
  return String(label || '')
    .trim()
    .replace(ORCH_PAREN_EFFORT_RE, '')
    .trim();
}

export function parseEffortSuffix(modelId = '', label = '') {
  const idMatch = String(modelId || '').trim().match(ORCH_EFFORT_SUFFIX_RE);
  if (idMatch?.[1]) return idMatch[1].toLowerCase();
  const parenMatch = String(label || '').trim().match(ORCH_PAREN_EFFORT_RE);
  if (parenMatch?.[1]) return orchNormalizeEffortToken(parenMatch[1]);
  const trailMatch = String(label || '').trim().match(ORCH_TRAIL_EFFORT_RE);
  if (trailMatch?.[1]) return orchNormalizeEffortToken(trailMatch[1]);
  return '';
}

export function groupExecutorFamilies(executors = [], groupedModels = {}) {
  const list = Array.isArray(executors) ? executors : [];
  const groups = groupedModels && typeof groupedModels === 'object' ? groupedModels : {};
  const byKey = new Map();
  const orderedKeys = [];

  for (const opt of list) {
    if (!opt || typeof opt !== 'object' || opt.disabled) continue;
    const rawId = typeof opt.modelId === 'string' ? opt.modelId.trim() : '';
    const rawLabel = typeof opt.label === 'string' ? opt.label.trim() : '';
    const baseKey = rawId
      ? rawId.replace(ORCH_EFFORT_SUFFIX_RE, '')
      : orchStripTrailingEffort(rawLabel).toLowerCase().replace(/\s+/g, '-');
    if (!baseKey) continue;

    let entry = byKey.get(baseKey);
    if (!entry) {
      const meta = groups[baseKey];
      const displayName = (typeof meta?.displayName === 'string' && meta.displayName.trim())
        ? meta.displayName.trim()
        : (orchStripTrailingEffort(rawLabel) || baseKey);
      entry = {
        key: baseKey,
        displayName,
        iconUri: '',
        rawEfforts: [],
        metaLevels: Array.isArray(meta?.supportedThinkingLevels) ? meta.supportedThinkingLevels : []
      };
      byKey.set(baseKey, entry);
      orderedKeys.push(baseKey);
    }

    if (!entry.iconUri && typeof opt.iconDetails?.uri === 'string' && opt.iconDetails.uri.trim()) {
      entry.iconUri = opt.iconDetails.uri.trim();
    }

    const suffix = parseEffortSuffix(rawId, rawLabel);
    const metaLevel = entry.metaLevels.find(lv => orchNormalizeEffortToken(lv?.thinkingSuffix) === suffix);
    const displayName = (typeof metaLevel?.thinkingDisplayName === 'string' && metaLevel.thinkingDisplayName.trim())
      ? metaLevel.thinkingDisplayName.trim()
      : (ORCH_DEFAULT_EFFORT_LABELS[suffix] || (suffix ? suffix.charAt(0).toUpperCase() + suffix.slice(1) : 'Default'));

    if (!entry.rawEfforts.some(e => e.option?.value === opt.value)) {
      entry.rawEfforts.push({ suffix, displayName, option: opt });
    }
  }

  return orderedKeys.map(key => {
    const entry = byKey.get(key);
    const metaOrder = new Map();
    entry.metaLevels.forEach((lv, idx) => {
      const s = orchNormalizeEffortToken(lv?.thinkingSuffix);
      if (s && !metaOrder.has(s)) metaOrder.set(s, idx);
    });

    const efforts = [...entry.rawEfforts].sort((a, b) => {
      const ma = metaOrder.has(a.suffix) ? metaOrder.get(a.suffix) : -1;
      const mb = metaOrder.has(b.suffix) ? metaOrder.get(b.suffix) : -1;
      if (ma >= 0 && mb >= 0) return ma - mb;
      if (ma >= 0) return -1;
      if (mb >= 0) return 1;
      const oa = EFFORT_ORDER.indexOf(a.suffix);
      const ob = EFFORT_ORDER.indexOf(b.suffix);
      if (oa >= 0 && ob >= 0) return oa - ob;
      if (oa >= 0) return -1;
      if (ob >= 0) return 1;
      return 0;
    });

    const defaultEffort = efforts.find(e => e.suffix === 'high')
      || efforts.find(e => e.suffix === 'medium')
      || efforts[efforts.length - 1]
      || efforts[0]
      || null;

    return {
      key: entry.key,
      displayName: entry.displayName,
      iconUri: entry.iconUri,
      efforts,
      defaultEffort
    };
  });
}

export function resolveActiveExecutor(executors = [], prefValue, groupedModels = {}) {
  const list = (Array.isArray(executors) ? executors : []).filter(e => e && typeof e === 'object' && !e.disabled);
  if (!list.length) return null;

  const numPref = Number(prefValue);
  if (Number.isFinite(numPref) && numPref !== 0) {
    const matched = list.find(e => e.value === numPref);
    if (matched) return matched;
  }

  const families = groupExecutorFamilies(list, groupedModels);
  const firstFamily = families[0];
  if (firstFamily?.efforts?.length) {
    const high = firstFamily.efforts.find(e => e.suffix === 'high');
    if (high) return high.option;
    const sorted = [...firstFamily.efforts].sort((a, b) => EFFORT_ORDER.indexOf(b.suffix) - EFFORT_ORDER.indexOf(a.suffix));
    if (sorted[0]?.option) return sorted[0].option;
  }

  return list[0];
}

export function formatEffortShort(effortSuffixOrLabel = '') {
  const norm = orchNormalizeEffortToken(effortSuffixOrLabel);
  if (norm === 'xhigh') return 'XH';
  if (norm === 'high') return 'H';
  if (norm === 'medium') return 'M';
  if (norm === 'low') return 'L';
  if (norm === 'max') return 'Max';
  return '';
}

export function formatModelShortName(optionOrLabel, groupedModels = {}) {
  const groups = groupedModels && typeof groupedModels === 'object' ? groupedModels : {};
  let baseName = '';
  let effortShort = '';

  if (optionOrLabel && typeof optionOrLabel === 'object') {
    const rawId = typeof optionOrLabel.modelId === 'string' ? optionOrLabel.modelId.trim() : '';
    const rawLabel = typeof optionOrLabel.label === 'string' ? optionOrLabel.label.trim() : '';
    const baseKey = rawId ? rawId.replace(ORCH_EFFORT_SUFFIX_RE, '') : '';
    const meta = baseKey ? groups[baseKey] : null;
    const suffix = parseEffortSuffix(rawId, rawLabel);
    baseName = (typeof meta?.displayName === 'string' && meta.displayName.trim())
      ? meta.displayName.trim()
      : orchStripTrailingEffort(rawLabel);
    effortShort = formatEffortShort(suffix);
  } else {
    let text = String(optionOrLabel || '').trim();
    text = text.replace(/^orchestrator\s+/i, '').trim();
    if (!text) return '';
    if (/^default\b/i.test(text)) return 'Default';

    const parenMatch = text.match(ORCH_PAREN_EFFORT_RE);
    if (parenMatch?.[1]) {
      effortShort = formatEffortShort(parenMatch[1]);
      baseName = text.replace(ORCH_PAREN_EFFORT_RE, '').trim();
    } else {
      const trailMatch = text.match(ORCH_TRAIL_EFFORT_RE);
      if (trailMatch?.[1]) {
        effortShort = formatEffortShort(trailMatch[1]);
        baseName = text.replace(ORCH_TRAIL_EFFORT_RE, '').trim();
      } else {
        baseName = text;
      }
    }
  }

  const shortBase = orchStripBrandPrefix(baseName);
  if (!shortBase) return '';
  return effortShort ? `${shortBase} ${effortShort}` : shortBase;
}

export function buildOrchestratorTriggerParts({ plannerLabel = '', plannerOption = null, executorOption = null, groupedModels = {} } = {}) {
  const cleanedPlannerLabel = String(plannerLabel || '').trim().replace(/^orchestrator\s+/i, '').trim();
  const plannerShort = cleanedPlannerLabel
    ? formatModelShortName(cleanedPlannerLabel, groupedModels)
    : (plannerOption ? formatModelShortName(plannerOption, groupedModels) : '');
  const executorShort = executorOption ? formatModelShortName(executorOption, groupedModels) : '';
  const summary = plannerShort && executorShort
    ? `${plannerShort} / ${executorShort}`
    : (plannerShort || executorShort);

  const fullPlanner = cleanedPlannerLabel || plannerOption?.label || '';
  const fullExecutor = executorOption?.label || '';
  const tooltip = fullPlanner && fullExecutor
    ? `Orchestrator: ${fullPlanner} / ${fullExecutor}`
    : `Orchestrator: ${fullPlanner || fullExecutor}`;

  return { prefix: 'Orchestrator', summary, tooltip };
}

function orchCreateSvg(doc, size, paths) {
  const svg = doc.createElementNS('http://www.w3.org/2000/svg', 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');
  svg.style.display = 'block';
  svg.style.flexShrink = '0';
  for (const d of paths) {
    const p = doc.createElementNS('http://www.w3.org/2000/svg', 'path');
    p.setAttribute('d', d);
    svg.appendChild(p);
  }
  return svg;
}

function orchCheckIcon(doc, size = 14) {
  return orchCreateSvg(doc, size, ['M20 6 9 17l-5-5']);
}

function orchChevronIcon(doc, size = 14) {
  return orchCreateSvg(doc, size, ['m9 18 6-6-6-6']);
}

function orchMarkExt(el) {
  el.setAttribute('data-agy-powertools-root', 'orchestrator-executor');
  el.setAttribute('data-agy-ext-root', 'orchestrator-executor');
  return el;
}

function orchDefaultFiberOf(el) {
  if (!el || typeof el !== 'object') return null;
  for (const key of Object.keys(el)) {
    if (key.startsWith('__reactFiber$') || key.startsWith('__reactInternalInstance$')) {
      return el[key];
    }
  }
  return null;
}

function orchResolveLanguage(doc, menuEl, getLanguage) {
  try {
    const explicit = String(getLanguage?.() || '').trim();
    if (explicit === 'zh-TW') return 'zh-TW';
    if (explicit.startsWith('zh')) return 'zh-CN';
    if (explicit.startsWith('en')) return 'en';
  } catch {}
  try {
    const htmlLang = String(doc?.documentElement?.lang || '').trim();
    if (htmlLang === 'zh-TW' || htmlLang === 'zh-Hant') return 'zh-TW';
    if (htmlLang.startsWith('zh')) return 'zh-CN';
  } catch {}
  const sample = String(menuEl?.textContent || doc?.body?.textContent?.slice(0, 600) || '');
  if (/[\u4e00-\u9fff]/.test(sample)) return 'zh-CN';
  return 'en';
}

export function installOrchestratorExecutorMenu(doc = document, options = {}) {
  if (!doc || typeof doc.querySelectorAll !== 'function' || !doc.body) {
    return { dispose() {}, sync() {} };
  }

  const win = doc.defaultView || (typeof window === 'object' ? window : null);
  const enabled = typeof options.enabled === 'function' ? options.enabled : () => true;
  const fiberOf = typeof options.fiberOf === 'function' ? options.fiberOf : orchDefaultFiberOf;
  const getLanguage = typeof options.getLanguage === 'function' ? options.getLanguage : null;
  const signal = options.signal || null;

  let disposed = false;
  let syncTimer = null;
  let submenuCloseTimer = null;
  let floatingSubmenu = null;
  let activeMenuContainer = null;
  let activeRowEl = null;
  let activeFamilyKey = '';
  let mobileExpandedKey = '';
  let unsubSettings = null;
  let unsubRedux = null;
  let boundSettingsCtx = null;
  let boundReduxStore = null;

  const ensureStyle = () => {
    if (!doc.head || doc.getElementById('agy-fork-orch-style')) return;
    const style = doc.createElement('style');
    style.id = 'agy-fork-orch-style';
    orchMarkExt(style);
    style.textContent = [
      '[data-agy-fork-orch-hidden="true"]{display:none!important}',
      '.agy-orch-section-header{font-size:11px;font-weight:500;line-height:16px;padding:6px 8px 3px;color:var(--muted-foreground);user-select:none;pointer-events:none;letter-spacing:0.01em}',
      '.agy-orch-divider{height:1px;margin:4px 0;background:var(--border);border:0;flex-shrink:0}',
      '.agy-orch-exec-section{display:flex;flex-direction:column;width:100%}',
      '.agy-orch-exec-row{display:flex;align-items:center;gap:6px;width:100%;min-height:28px;padding:5px 8px;border:0;border-radius:6px;background:transparent;color:var(--foreground);font:inherit;font-size:13px;line-height:18px;text-align:left;cursor:pointer;outline:none;user-select:none;box-sizing:border-box;transition:background-color 100ms ease,color 100ms ease}',
      '.agy-orch-exec-row[data-mobile="true"]{min-height:44px;padding:8px 10px;border-radius:8px;font-size:14px}',
      '.agy-orch-exec-row:hover,.agy-orch-exec-row:focus-visible,.agy-orch-exec-row[data-highlighted="true"]{background:var(--secondary);color:var(--foreground)}',
      '.agy-orch-exec-icon{width:14px;height:14px;object-fit:contain;flex-shrink:0;display:block}',
      '.agy-orch-exec-icon-slot{width:14px;height:14px;flex-shrink:0;display:inline-block}',
      '.agy-orch-exec-name{min-width:0;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;text-align:left}',
      '.agy-orch-exec-effort{flex-shrink:0;opacity:0.7;font-size:12px;white-space:nowrap}',
      '.agy-orch-exec-right{margin-left:auto;display:inline-flex;align-items:center;gap:4px;flex-shrink:0;color:var(--muted-foreground)}',
      '.agy-orch-exec-check{color:var(--foreground);display:inline-flex;align-items:center}',
      '.agy-orch-exec-chevron{opacity:0.55;display:inline-flex;align-items:center}',
      '.agy-orch-submenu{position:fixed;min-width:152px;max-width:240px;padding:4px;border-radius:10px;background:var(--popover,var(--card,#1f2023));color:var(--popover-foreground,var(--foreground));border:1px solid var(--border);box-shadow:0 10px 28px rgba(0,0,0,.22),0 2px 6px rgba(0,0,0,.12);display:flex;flex-direction:column;gap:1px;box-sizing:border-box}',
      '.agy-orch-submenu[data-side="right"]::before{content:"";position:absolute;top:0;bottom:0;left:-8px;width:8px}',
      '.agy-orch-submenu[data-side="left"]::before{content:"";position:absolute;top:0;bottom:0;right:-8px;width:8px}',
      '.agy-orch-effort-opt{display:flex;align-items:center;justify-content:space-between;gap:12px;width:100%;min-height:28px;padding:5px 8px;border:0;border-radius:6px;background:transparent;color:var(--foreground);font:inherit;font-size:13px;line-height:18px;text-align:left;cursor:pointer;outline:none;user-select:none;box-sizing:border-box}',
      '.agy-orch-effort-opt:hover,.agy-orch-effort-opt:focus-visible{background:var(--secondary);color:var(--foreground)}',
      '.agy-orch-mobile-efforts{display:flex;flex-direction:column;gap:2px;margin:2px 0 6px 20px;padding:4px 0 4px 8px;border-left:2px solid var(--border)}',
      '.agy-orch-mobile-effort-btn{display:flex;align-items:center;justify-content:space-between;gap:8px;width:100%;min-height:40px;padding:6px 10px;border:0;border-radius:8px;background:transparent;color:var(--foreground);font:inherit;font-size:13px;text-align:left;cursor:pointer;outline:none;box-sizing:border-box}',
      '.agy-orch-mobile-effort-btn:hover,.agy-orch-mobile-effort-btn:active,.agy-orch-mobile-effort-btn[aria-checked="true"]{background:var(--secondary)}',
      '.agy-orch-trigger-label{min-width:0;overflow-x:clip;text-overflow:ellipsis;white-space:nowrap}'
    ].join('\n');
    doc.head.appendChild(style);
  };

  const findContexts = startEl => {
    let settingsCtx = null;
    let reduxStore = null;
    let modelCtx = null;

    let domCursor = startEl;
    let startFiber = null;
    let domSteps = 0;
    while (domCursor && domSteps < 12) {
      startFiber = fiberOf(domCursor) || orchDefaultFiberOf(domCursor);
      if (startFiber) break;
      domCursor = domCursor.parentElement;
      domSteps++;
    }

    let cur = startFiber;
    let steps = 0;
    while (cur && steps < 400) {
      const v = cur.memoizedProps?.value;
      if (v && typeof v === 'object') {
        if (!settingsCtx && typeof v.getState === 'function' && typeof v.getState()?.setPrefValue === 'function') {
          settingsCtx = v;
        }
        if (!reduxStore) {
          if (v.store && typeof v.store.getState === 'function' && v.store.getState()?.userStatus) {
            reduxStore = v.store;
          } else if (typeof v.getState === 'function' && v.getState()?.userStatus) {
            reduxStore = v;
          }
        }
        if (!modelCtx && Array.isArray(v.orchestratorExecutors)) {
          modelCtx = v;
        }
      }
      if (settingsCtx && reduxStore && modelCtx) break;
      cur = cur.return;
      steps++;
    }

    if (settingsCtx && settingsCtx !== boundSettingsCtx && typeof settingsCtx.onDidChange === 'function') {
      try { unsubSettings?.(); } catch {}
      boundSettingsCtx = settingsCtx;
      const sub = settingsCtx.onDidChange(() => { if (!disposed) scheduleSync(); });
      unsubSettings = typeof sub === 'function' ? sub : (typeof sub?.dispose === 'function' ? () => sub.dispose() : null);
    }

    if (reduxStore && reduxStore !== boundReduxStore && typeof reduxStore.subscribe === 'function') {
      try { unsubRedux?.(); } catch {}
      boundReduxStore = reduxStore;
      const unsub = reduxStore.subscribe(() => { if (!disposed) scheduleSync(); });
      unsubRedux = typeof unsub === 'function' ? unsub : null;
    }

    return { settingsCtx, reduxStore, modelCtx };
  };

  const clearCloseTimer = () => {
    if (submenuCloseTimer) {
      clearTimeout(submenuCloseTimer);
      submenuCloseTimer = null;
    }
  };

  const clearRowHighlights = container => {
    if (!container) return;
    for (const r of container.querySelectorAll('.agy-orch-exec-row[data-highlighted="true"]')) {
      r.removeAttribute('data-highlighted');
    }
  };

  const closeFloatingSubmenu = () => {
    clearCloseTimer();
    if (floatingSubmenu) {
      floatingSubmenu.remove();
      floatingSubmenu = null;
    }
    if (activeMenuContainer) clearRowHighlights(activeMenuContainer);
    activeRowEl = null;
    activeFamilyKey = '';
  };

  const scheduleCloseFloatingSubmenu = () => {
    clearCloseTimer();
    submenuCloseTimer = setTimeout(() => {
      submenuCloseTimer = null;
      closeFloatingSubmenu();
    }, 160);
  };

  const resolvePopupZIndex = el => {
    let maxZ = 50;
    let cur = el;
    let steps = 0;
    while (cur && cur !== doc.body && steps < 10) {
      try {
        const z = parseInt(win?.getComputedStyle?.(cur)?.zIndex || '', 10);
        if (Number.isFinite(z) && z > maxZ) maxZ = z;
      } catch {}
      cur = cur.parentElement;
      steps++;
    }
    return Math.max(10000, maxZ + 10);
  };

  const closeMenu = modelCtx => {
    closeFloatingSubmenu();
    mobileExpandedKey = '';
    if (typeof modelCtx?.setIsOpen === 'function') {
      modelCtx.setIsOpen(false);
      return;
    }
    const target = doc.activeElement || doc.body;
    if (target && typeof target.dispatchEvent === 'function' && typeof KeyboardEvent === 'function') {
      target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    }
  };

  const selectExecutorOption = (option, ctxs) => {
    if (!option || option.value === undefined) return false;
    const { settingsCtx, modelCtx } = ctxs;
    const prefs = settingsCtx?.getState?.();
    if (!prefs || typeof prefs.setPrefValue !== 'function') return false;

    const plannerPref = prefs.getPrefValue?.('orchestratorModel');
    const defaultPlannerVal = modelCtx?.orchestratorDefaultPlanner?.value;
    if ((!plannerPref || plannerPref === 0) && typeof prefs.setPrefValues === 'function' && defaultPlannerVal) {
      prefs.setPrefValues({
        orchestratorModel: defaultPlannerVal,
        orchestratorExecutorModel: option.value
      });
    } else {
      prefs.setPrefValue('orchestratorExecutorModel', option.value);
    }

    const curSel = modelCtx?.selectedModel;
    const isOnOrch = /orchestrator/i.test(String(curSel?.modelId || curSel?.label || ''));
    if (!isOnOrch && Array.isArray(modelCtx?.modelOptions) && typeof modelCtx?.setSelectedModel === 'function') {
      const orchOpt = modelCtx.modelOptions.find(m => m && !m.disabled && /orchestrator/i.test(String(m.modelId || m.label || '')));
      if (orchOpt) modelCtx.setSelectedModel(orchOpt);
    }

    closeMenu(modelCtx);
    syncTriggerLabels();
    return true;
  };

  const resolveSubmenuMountHost = menuContainer => {
    const parent = menuContainer?.parentElement;
    if (parent && parent !== doc.body && (
      parent.getAttribute?.('role') === 'presentation'
      || parent.hasAttribute?.('data-nested')
      || parent.hasAttribute?.('data-side')
    )) {
      return parent;
    }
    return doc.body;
  };

  const openFloatingSubmenu = (menuContainer, rowEl, family, activeOption, ctxs) => {
    clearCloseTimer();
    clearRowHighlights(menuContainer);
    rowEl.setAttribute('data-highlighted', 'true');
    activeMenuContainer = menuContainer;
    activeRowEl = rowEl;
    activeFamilyKey = family.key;

    const mountHost = resolveSubmenuMountHost(menuContainer);
    if (!floatingSubmenu) {
      floatingSubmenu = doc.createElement('div');
      floatingSubmenu.className = 'agy-orch-submenu';
      floatingSubmenu.setAttribute('role', 'menu');
      floatingSubmenu.setAttribute('data-testid', 'agy-orch-executor-submenu');
      orchMarkExt(floatingSubmenu);
      floatingSubmenu.addEventListener('pointerenter', clearCloseTimer);
      floatingSubmenu.addEventListener('mouseenter', clearCloseTimer);
      floatingSubmenu.addEventListener('pointerleave', scheduleCloseFloatingSubmenu);
      floatingSubmenu.addEventListener('mouseleave', scheduleCloseFloatingSubmenu);
    }
    if (floatingSubmenu.parentNode !== mountHost) {
      mountHost.appendChild(floatingSubmenu);
    }

    if (mountHost !== doc.body) {
      floatingSubmenu.style.position = 'absolute';
      floatingSubmenu.style.zIndex = '20';
    } else {
      floatingSubmenu.style.position = 'fixed';
      floatingSubmenu.style.zIndex = String(resolvePopupZIndex(menuContainer));
    }
    floatingSubmenu.textContent = '';

    for (const eff of family.efforts) {
      const isSelected = Boolean(activeOption && activeOption.value === eff.option.value);
      const optBtn = doc.createElement('button');
      optBtn.type = 'button';
      optBtn.className = 'agy-orch-effort-opt';
      optBtn.setAttribute('role', 'menuitemradio');
      optBtn.setAttribute('aria-checked', isSelected ? 'true' : 'false');
      optBtn.setAttribute('data-testid', 'agy-orch-executor-effort');
      optBtn.setAttribute('data-effort', eff.suffix);

      const labelSpan = doc.createElement('span');
      labelSpan.textContent = eff.displayName;
      optBtn.appendChild(labelSpan);

      if (isSelected) {
        const ck = doc.createElement('span');
        ck.className = 'agy-orch-exec-check';
        ck.appendChild(orchCheckIcon(doc, 14));
        optBtn.appendChild(ck);
      }

      optBtn.addEventListener('mousedown', ev => { ev.preventDefault(); });
      optBtn.addEventListener('click', ev => {
        ev.preventDefault();
        ev.stopPropagation();
        selectExecutorOption(eff.option, ctxs);
      });
      floatingSubmenu.appendChild(optBtn);
    }

    // Position flush next to menuContainer right edge (flip left if overflowing viewport)
    const menuRect = menuContainer.getBoundingClientRect?.() || { left: 0, right: 200, top: 0, bottom: 200 };
    const rowRect = rowEl.getBoundingClientRect?.() || { top: menuRect.top, bottom: menuRect.top + 28 };
    const vw = win?.innerWidth || 1280;
    const vh = win?.innerHeight || 800;
    const subRect = floatingSubmenu.getBoundingClientRect?.() || { width: 160, height: family.efforts.length * 30 + 10 };
    const subW = subRect.width || 160;
    const subH = subRect.height || (family.efforts.length * 30 + 10);

    let targetLeft = menuRect.right + 2;
    let side = 'right';
    if (targetLeft + subW > vw - 8 && menuRect.left - 2 - subW >= 8) {
      targetLeft = menuRect.left - 2 - subW;
      side = 'left';
    }
    targetLeft = Math.max(8, Math.min(targetLeft, vw - subW - 8));
    const targetTop = Math.max(8, Math.min(rowRect.top - 4, vh - subH - 8));
    floatingSubmenu.setAttribute('data-side', side);

    if (mountHost !== doc.body) {
      const hostRect = mountHost.getBoundingClientRect?.() || { left: 0, top: 0 };
      floatingSubmenu.style.left = `${Math.round(targetLeft - hostRect.left)}px`;
      floatingSubmenu.style.top = `${Math.round(targetTop - hostRect.top)}px`;
    } else {
      floatingSubmenu.style.left = `${Math.round(targetLeft)}px`;
      floatingSubmenu.style.top = `${Math.round(targetTop)}px`;
    }
  };

  const findMenuContainer = row => {
    const roleMenu = row.closest?.('[role="menu"]');
    if (roleMenu) return roleMenu;
    // Mobile overlay container: ascend to parent that holds all sibling orchestrator-picker-row elements
    let cur = row.parentElement;
    while (cur && cur !== doc.body) {
      const rows = cur.querySelectorAll?.('[data-testid="orchestrator-picker-row"]');
      if (rows && rows.length > 1) return cur;
      if (cur.classList?.contains?.('agy-overlay-panel') || cur.getAttribute?.('role') === 'dialog') return cur;
      cur = cur.parentElement;
    }
    return row.parentElement || null;
  };

  const findDirectChildContaining = (container, node) => {
    let cur = node;
    while (cur && cur.parentElement && cur.parentElement !== container) {
      cur = cur.parentElement;
    }
    return cur?.parentElement === container ? cur : node;
  };

  const enhanceOrchestratorMenu = (menuContainer, firstRow) => {
    if (!enabled() || !menuContainer || !firstRow) return;
    if (menuContainer.closest?.('[data-agy-powertools-root="orchestrator-executor"]')) return;

    const ctxs = findContexts(firstRow);
    const { settingsCtx, reduxStore, modelCtx } = ctxs;
    // CRITICAL guard: Settings Bvd dropdowns also render [data-testid="orchestrator-picker-row"]
    // without ModelSelectorProvider (orchestratorExecutors). Skip them completely!
    if (!modelCtx || !Array.isArray(modelCtx.orchestratorExecutors) || !modelCtx.orchestratorExecutors.length) {
      return;
    }

    ensureStyle();

    const isMobile = (
      (firstRow.tagName === 'BUTTON' && firstRow.classList?.contains?.('agy-overlay-item') && !menuContainer.matches?.('[role="menu"]'))
      || ((win?.innerWidth || 1280) < 640 && !menuContainer.matches?.('[role="menu"]'))
    );

    const lang = orchResolveLanguage(doc, menuContainer, getLanguage);
    const L = ORCH_MENU_LABELS[lang] || ORCH_MENU_LABELS.en;
    const groupedModels = reduxStore?.getState?.()?.userStatus?.cascadeModelConfigData?.groupedModels || {};
    const executors = modelCtx.orchestratorExecutors;
    const executorPref = settingsCtx?.getState?.()?.getPrefValue?.('orchestratorExecutorModel');
    const activeOption = resolveActiveExecutor(executors, executorPref, groupedModels);
    const families = groupExecutorFamilies(executors, groupedModels);
    if (!families.length) return;

    const hasAnyIcon = families.some(f => Boolean(f.iconUri));

    // Close our Level-3 submenu whenever user hovers any native planner row
    for (const plannerRow of menuContainer.querySelectorAll('[data-testid="orchestrator-picker-row"]')) {
      if (plannerRow.__agyForkOrchBound) continue;
      plannerRow.__agyForkOrchBound = true;
      plannerRow.addEventListener('pointerenter', closeFloatingSubmenu);
      plannerRow.addEventListener('mouseenter', closeFloatingSubmenu);
    }

    // 1. Insert planner header above first native orchestrator row
    let plannerHeader = menuContainer.querySelector('[data-testid="agy-orch-planner-header"]');
    if (!plannerHeader) {
      plannerHeader = doc.createElement('div');
      plannerHeader.className = 'agy-orch-section-header';
      plannerHeader.setAttribute('data-testid', 'agy-orch-planner-header');
      orchMarkExt(plannerHeader);
      const anchor = findDirectChildContaining(menuContainer, firstRow);
      if (anchor?.parentNode) {
        anchor.parentNode.insertBefore(plannerHeader, anchor);
      }
    }
    if (plannerHeader.textContent !== L.plannerHeader) {
      plannerHeader.textContent = L.plannerHeader;
    }

    // 2. Append or refresh executor section
    let section = menuContainer.querySelector('[data-testid="agy-orch-executor-section"]');
    const signature = JSON.stringify({
      lang,
      isMobile,
      activeVal: activeOption?.value ?? null,
      mobileExpandedKey,
      families: families.map(f => [f.key, f.displayName, f.iconUri, f.efforts.map(e => [e.suffix, e.displayName, e.option.value])])
    });

    if (section && section.getAttribute('data-agy-orch-sig') === signature) {
      return;
    }

    if (!section) {
      section = doc.createElement('div');
      section.className = 'agy-orch-exec-section';
      section.setAttribute('data-testid', 'agy-orch-executor-section');
      orchMarkExt(section);
      menuContainer.appendChild(section);
    }
    section.setAttribute('data-agy-orch-sig', signature);
    section.textContent = '';

    const divider = doc.createElement('div');
    divider.className = 'agy-orch-divider';
    divider.setAttribute('role', 'separator');
    section.appendChild(divider);

    const execHeader = doc.createElement('div');
    execHeader.className = 'agy-orch-section-header';
    execHeader.setAttribute('data-testid', 'agy-orch-executor-header');
    execHeader.textContent = L.executorHeader;
    section.appendChild(execHeader);

    for (const family of families) {
      const activeInFamily = activeOption ? family.efforts.find(e => e.option.value === activeOption.value) : null;
      const isFamilyActive = Boolean(activeInFamily);
      const displayEffort = activeInFamily || family.defaultEffort;

      const row = doc.createElement('button');
      row.type = 'button';
      row.className = 'agy-orch-exec-row';
      row.setAttribute('data-testid', 'agy-orch-executor-row');
      row.setAttribute('data-model-base', family.displayName);
      if (isMobile) {
        row.setAttribute('data-mobile', 'true');
        row.setAttribute('aria-expanded', mobileExpandedKey === family.key ? 'true' : 'false');
      } else {
        row.setAttribute('role', 'menuitem');
        row.setAttribute('aria-haspopup', 'menu');
      }
      if (isFamilyActive) row.setAttribute('data-selected', 'true');

      if (family.iconUri) {
        const img = doc.createElement('img');
        img.className = 'agy-orch-exec-icon';
        img.src = family.iconUri;
        img.alt = '';
        img.setAttribute('aria-hidden', 'true');
        row.appendChild(img);
      } else if (hasAnyIcon) {
        const slot = doc.createElement('span');
        slot.className = 'agy-orch-exec-icon-slot';
        slot.setAttribute('aria-hidden', 'true');
        row.appendChild(slot);
      }

      const nameSpan = doc.createElement('span');
      nameSpan.className = 'agy-orch-exec-name';
      nameSpan.textContent = family.displayName;
      row.appendChild(nameSpan);

      if (displayEffort?.displayName) {
        const effSpan = doc.createElement('span');
        effSpan.className = 'agy-orch-exec-effort';
        effSpan.textContent = displayEffort.displayName;
        row.appendChild(effSpan);
      }

      const right = doc.createElement('span');
      right.className = 'agy-orch-exec-right';
      if (isFamilyActive) {
        const ck = doc.createElement('span');
        ck.className = 'agy-orch-exec-check';
        ck.appendChild(orchCheckIcon(doc, isMobile ? 16 : 14));
        right.appendChild(ck);
      }
      const chev = doc.createElement('span');
      chev.className = 'agy-orch-exec-chevron';
      chev.appendChild(orchChevronIcon(doc, isMobile ? 16 : 14));
      if (isMobile && mobileExpandedKey === family.key) {
        chev.style.transform = 'rotate(90deg)';
      }
      right.appendChild(chev);
      row.appendChild(right);

      if (isMobile) {
        row.addEventListener('click', ev => {
          ev.preventDefault();
          ev.stopPropagation();
          mobileExpandedKey = mobileExpandedKey === family.key ? '' : family.key;
          enhanceOrchestratorMenu(menuContainer, firstRow);
        });
        section.appendChild(row);

        if (mobileExpandedKey === family.key) {
          const panel = doc.createElement('div');
          panel.className = 'agy-orch-mobile-efforts';
          panel.setAttribute('data-testid', 'agy-orch-executor-mobile-efforts');
          for (const eff of family.efforts) {
            const isSel = Boolean(activeOption && activeOption.value === eff.option.value);
            const btn = doc.createElement('button');
            btn.type = 'button';
            btn.className = 'agy-orch-mobile-effort-btn';
            btn.setAttribute('role', 'radio');
            btn.setAttribute('aria-checked', isSel ? 'true' : 'false');
            btn.setAttribute('data-testid', 'agy-orch-executor-effort');
            btn.setAttribute('data-effort', eff.suffix);

            const txt = doc.createElement('span');
            txt.textContent = eff.displayName;
            btn.appendChild(txt);
            if (isSel) {
              const ck = doc.createElement('span');
              ck.className = 'agy-orch-exec-check';
              ck.appendChild(orchCheckIcon(doc, 15));
              btn.appendChild(ck);
            }
            btn.addEventListener('click', ev => {
              ev.preventDefault();
              ev.stopPropagation();
              selectExecutorOption(eff.option, ctxs);
            });
            panel.appendChild(btn);
          }
          section.appendChild(panel);
        }
      } else {
        const handleEnter = () => openFloatingSubmenu(menuContainer, row, family, activeOption, ctxs);
        row.addEventListener('pointerenter', handleEnter);
        row.addEventListener('mouseenter', handleEnter);
        row.addEventListener('focus', handleEnter);
        row.addEventListener('pointerleave', scheduleCloseFloatingSubmenu);
        row.addEventListener('mouseleave', scheduleCloseFloatingSubmenu);
        row.addEventListener('mousedown', ev => { ev.preventDefault(); });
        row.addEventListener('click', ev => {
          ev.preventDefault();
          ev.stopPropagation();
          const chosen = activeInFamily?.option || family.defaultEffort?.option;
          if (chosen) selectExecutorOption(chosen, ctxs);
        });
        section.appendChild(row);
      }
    }
  };

  const restoreTriggerLabel = btn => {
    const nativeLabel = btn.querySelector?.('[data-testid="model-selector-trigger-label"]');
    if (nativeLabel) nativeLabel.removeAttribute('data-agy-fork-orch-hidden');
    for (const sib of [...(btn.querySelectorAll?.('[data-testid="agy-orch-trigger-label"]') || [])]) {
      sib.remove();
    }
  };

  const syncTriggerLabels = () => {
    const triggers = doc.querySelectorAll('[data-testid="model-selector-trigger"]');
    for (const btn of triggers) {
      const nativeLabel = btn.querySelector?.('[data-testid="model-selector-trigger-label"]');
      if (!nativeLabel) continue;
      if (!enabled()) {
        restoreTriggerLabel(btn);
        continue;
      }

      const { settingsCtx, reduxStore, modelCtx } = findContexts(btn);
      const rawAttrLabel = String(btn.getAttribute('data-model-label') || '').trim();
      const rawNativeText = String(nativeLabel.textContent || '').trim();
      const selectedModel = modelCtx?.selectedModel;
      const isOrch = /^orchestrator\b/i.test(rawAttrLabel || rawNativeText)
        || /orchestrator/i.test(String(selectedModel?.modelId || selectedModel?.label || ''));

      const executors = modelCtx?.orchestratorExecutors;
      if (!isOrch || !Array.isArray(executors) || !executors.length) {
        restoreTriggerLabel(btn);
        continue;
      }

      const groupedModels = reduxStore?.getState?.()?.userStatus?.cascadeModelConfigData?.groupedModels || {};
      const executorPref = settingsCtx?.getState?.()?.getPrefValue?.('orchestratorExecutorModel');
      const activeExecutor = resolveActiveExecutor(executors, executorPref, groupedModels);
      if (!activeExecutor) {
        restoreTriggerLabel(btn);
        continue;
      }

      ensureStyle();
      const plannerPref = settingsCtx?.getState?.()?.getPrefValue?.('orchestratorModel');
      const plannerOption = (Array.isArray(modelCtx?.orchestratorPlanners)
        ? modelCtx.orchestratorPlanners.find(p => p && p.value === plannerPref)
        : null) || modelCtx?.orchestratorDefaultPlanner || null;

      const { prefix, summary, tooltip } = buildOrchestratorTriggerParts({
        plannerLabel: rawAttrLabel || rawNativeText,
        plannerOption,
        executorOption: activeExecutor,
        groupedModels
      });

      nativeLabel.setAttribute('data-agy-fork-orch-hidden', 'true');
      let forkLabel = btn.querySelector('[data-testid="agy-orch-trigger-label"]');
      if (!forkLabel) {
        forkLabel = doc.createElement('span');
        forkLabel.className = 'agy-orch-trigger-label';
        forkLabel.setAttribute('data-testid', 'agy-orch-trigger-label');
        orchMarkExt(forkLabel);
        nativeLabel.insertAdjacentElement('afterend', forkLabel);
      }
      const nextSig = `${prefix}|${summary}|${tooltip}`;
      if (forkLabel.getAttribute('data-agy-orch-sig') !== nextSig) {
        forkLabel.setAttribute('data-agy-orch-sig', nextSig);
        forkLabel.setAttribute('title', tooltip);
        forkLabel.textContent = '';
        forkLabel.appendChild(doc.createTextNode(prefix));
        if (summary) {
          const sumSpan = doc.createElement('span');
          sumSpan.className = 'opacity-70';
          sumSpan.textContent = ` ${summary}`;
          forkLabel.appendChild(sumSpan);
        }
      }
    }
  };

  const sync = () => {
    if (disposed) return;
    if (!enabled()) {
      closeFloatingSubmenu();
      mobileExpandedKey = '';
      for (const btn of doc.querySelectorAll('[data-testid="model-selector-trigger"]')) {
        restoreTriggerLabel(btn);
      }
      for (const el of doc.querySelectorAll('[data-agy-powertools-root="orchestrator-executor"]')) {
        el.remove();
      }
      return;
    }

    if (activeMenuContainer && !activeMenuContainer.isConnected) {
      closeFloatingSubmenu();
    }

    const seenContainers = new Set();
    for (const row of doc.querySelectorAll('[data-testid="orchestrator-picker-row"]')) {
      const container = findMenuContainer(row);
      if (!container || seenContainers.has(container)) continue;
      seenContainers.add(container);
      enhanceOrchestratorMenu(container, row);
    }

    syncTriggerLabels();
  };

  const scheduleSync = () => {
    if (disposed || syncTimer) return;
    syncTimer = setTimeout(() => {
      syncTimer = null;
      sync();
    }, 20);
  };

  let observer = null;
  if (typeof MutationObserver === 'function') {
    observer = new MutationObserver(records => {
      if (disposed) return;
      for (const r of records) {
        if (r.target?.closest?.('[data-agy-powertools-root="orchestrator-executor"]')) continue;
        scheduleSync();
        return;
      }
    });
    observer.observe(doc.body, { childList: true, subtree: true });
  }

  const dispose = () => {
    if (disposed) return;
    disposed = true;
    if (syncTimer) { clearTimeout(syncTimer); syncTimer = null; }
    closeFloatingSubmenu();
    observer?.disconnect?.();
    observer = null;
    try { unsubSettings?.(); } catch {}
    unsubSettings = null;
    boundSettingsCtx = null;
    try { unsubRedux?.(); } catch {}
    unsubRedux = null;
    boundReduxStore = null;
    for (const el of [...doc.querySelectorAll('[data-agy-fork-orch-hidden="true"]')]) {
      el.removeAttribute('data-agy-fork-orch-hidden');
    }
    for (const el of [...doc.querySelectorAll('[data-agy-powertools-root="orchestrator-executor"]')]) {
      el.remove();
    }
    doc.getElementById?.('agy-fork-orch-style')?.remove?.();
  };

  signal?.addEventListener?.('abort', dispose, { once: true });
  sync();
  return { dispose, sync };
}
