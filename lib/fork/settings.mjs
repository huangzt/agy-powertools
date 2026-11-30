// Standalone fork settings store (plugin_data/agy-powertools/fork-settings.json).
// Kept completely separate from upstream lib/settings.mjs to eliminate merge conflicts.

import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';

export const ACCOUNT_AUTO_REFRESH_INTERVALS = Object.freeze([5, 10, 15, 30, 60]);

export const DEFAULT_FORK_SETTINGS = Object.freeze({
  accountAutoRefresh: true,
  accountAutoRefreshMinutes: 30
});

export function normalizeForkSettings(raw = {}) {
  const src = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const autoRefresh = typeof src.accountAutoRefresh === 'boolean'
    ? src.accountAutoRefresh
    : DEFAULT_FORK_SETTINGS.accountAutoRefresh;
  const mins = Number(src.accountAutoRefreshMinutes);
  const autoRefreshMinutes = ACCOUNT_AUTO_REFRESH_INTERVALS.includes(mins)
    ? mins
    : DEFAULT_FORK_SETTINGS.accountAutoRefreshMinutes;
  return {
    accountAutoRefresh: autoRefresh,
    accountAutoRefreshMinutes: autoRefreshMinutes
  };
}

export function createForkSettingsStore(
  directory = join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-powertools')
) {
  const filePath = join(directory, 'fork-settings.json');
  const legacyPath = join(directory, 'settings.json');

  function readRaw() {
    if (existsSync(filePath)) {
      return JSON.parse(readFileSync(filePath, 'utf8'));
    }
    // One-time seamless migration from legacy settings.json keys if present.
    if (existsSync(legacyPath)) {
      const legacy = JSON.parse(readFileSync(legacyPath, 'utf8'));
      if (legacy && (typeof legacy.accountAutoRefresh === 'boolean' || ACCOUNT_AUTO_REFRESH_INTERVALS.includes(legacy.accountAutoRefreshMinutes))) {
        return {
          accountAutoRefresh: legacy.accountAutoRefresh,
          accountAutoRefreshMinutes: legacy.accountAutoRefreshMinutes
        };
      }
    }
    return {};
  }

  return {
    get() {
      try {
        return normalizeForkSettings(readRaw());
      } catch {
        return { ...DEFAULT_FORK_SETTINGS };
      }
    },
    set(patch = {}) {
      if (!patch || typeof patch !== 'object' || Array.isArray(patch)) {
        throw new Error('扩展设置格式无效');
      }
      const next = normalizeForkSettings({ ...this.get(), ...patch });
      mkdirSync(directory, { recursive: true });
      writeFileSync(`${filePath}.tmp`, JSON.stringify(next, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
      renameSync(`${filePath}.tmp`, filePath);
      return next;
    }
  };
}
