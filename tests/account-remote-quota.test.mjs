import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAccountsStore } from '../lib/accounts.mjs';
import { subscriptionIdentity } from '../lib/dashboard.mjs';
import { extractCredentialMeta } from '../lib/credential-vault.mjs';
import {
  parseOAuthCredential,
  resolveOAuthClientConfig,
  exchangeRefreshToken,
  normalizeQuotaSummaryPayload,
  normalizeAvailableModelsPayload,
  fetchRemoteAccountQuota,
  refreshAccountsRemoteQuotas,
  buildAntigravityKeyringPayload,
  importAccountFromRefreshToken
} from '../lib/fork/remote-quota.mjs';

function makeJsonResponse(status, body) {
  const text = typeof body === 'string' ? body : JSON.stringify(body);
  return {
    ok: status >= 200 && status < 300,
    status,
    text: async () => text
  };
}

test('parseOAuthCredential unwraps direct JSON, go-keyring-base64, and WSL envelopes', () => {
  const payload = {
    id_token_email: 'User@Example.com',
    token: {
      access_token: 'ya29.abc',
      refresh_token: '1//rt-xyz',
      expiry: '2026-12-01T12:00:00Z'
    }
  };
  const direct = parseOAuthCredential(JSON.stringify(payload));
  assert.equal(direct.email, 'user@example.com');
  assert.equal(direct.accessToken, 'ya29.abc');
  assert.equal(direct.refreshToken, '1//rt-xyz');
  assert.equal(direct.expiryMs, Date.parse('2026-12-01T12:00:00Z'));

  const goKeyring = 'go-keyring-base64:' + Buffer.from(JSON.stringify(payload), 'utf8').toString('base64');
  const fromKeyring = parseOAuthCredential(goKeyring);
  assert.equal(fromKeyring.email, 'user@example.com');
  assert.equal(fromKeyring.refreshToken, '1//rt-xyz');

  const wslEnvelope = JSON.stringify({
    v: 1,
    token: Buffer.from(goKeyring, 'utf8').toString('base64'),
    scope: null
  });
  const fromWsl = parseOAuthCredential(wslEnvelope);
  assert.equal(fromWsl.email, 'user@example.com');
  assert.equal(fromWsl.accessToken, 'ya29.abc');
  assert.equal(fromWsl.refreshToken, '1//rt-xyz');
});

test('normalizeQuotaSummaryPayload handles proto3 omitted zero fraction and disabled buckets', () => {
  const nowMs = Date.parse('2026-11-29T00:00:00Z');
  const groups = normalizeQuotaSummaryPayload({
    groups: [
      {
        displayName: 'Gemini Models',
        buckets: [
          { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.74, resetTime: '2026-12-04T00:00:00Z' },
          { bucketId: 'gemini-5h', window: '5h', resetTime: '2026-11-29T04:00:00Z' },
          { bucketId: 'gemini-disabled', window: '5h', disabled: true, remainingFraction: 0.5 }
        ]
      }
    ]
  }, { nowMs });

  assert.equal(groups.length, 1);
  assert.equal(groups[0].buckets.length, 2);
  assert.equal(groups[0].buckets[0].remainingFraction, 0.74);
  assert.equal(groups[0].buckets[1].remainingFraction, 0);
  assert.equal(groups[0].buckets[1].resetTimeMs, Date.parse('2026-11-29T04:00:00Z'));
});

test('fetchRemoteAccountQuota exchanges expired token, sends Antigravity 2.x UA, and guards email mismatch', async () => {
  const nowMs = Date.parse('2026-11-29T00:00:00Z');
  const calls = [];
  const fetcher = async (url, opts) => {
    calls.push({ url, headers: opts.headers, body: opts.body });
    if (url.includes('oauth2.googleapis.com/token')) {
      return makeJsonResponse(200, { access_token: 'ya29.fresh', expires_in: 3600 });
    }
    if (url.includes(':loadCodeAssist')) {
      return makeJsonResponse(200, {
        cloudaicompanionProject: 'proj-123',
        upgradeSubscriptionUri: 'https://codeassist.google.com/upgrade',
        currentTier: {
          id: 'free-tier',
          name: 'Antigravity',
          upgradeSubscriptionUri: 'https://codeassist.google.com/upgrade'
        },
        paidTier: {
          id: 'g1-ultra-tier',
          name: 'Google AI Ultra',
          description: 'Google AI Ultra',
          upgradeSubscriptionText: 'You are subscribed to the best Google AI plan.'
        }
      });
    }
    if (url.includes(':retrieveUserQuotaSummary')) {
      return makeJsonResponse(200, {
        groups: [
          {
            displayName: 'Gemini Models',
            buckets: [
              { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.88, resetTime: '2026-12-05T00:00:00Z' },
              { bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.95, resetTime: '2026-11-29T05:00:00Z' }
            ]
          },
          {
            displayName: 'Claude and GPT models',
            buckets: [
              { bucketId: '3p-weekly', window: 'weekly', remainingFraction: 0.62, resetTime: '2026-12-04T00:00:00Z' },
              { bucketId: '3p-5h', window: '5h', remainingFraction: 1.0 }
            ]
          }
        ]
      });
    }
    return makeJsonResponse(404, {});
  };

  const expiredCred = JSON.stringify({
    id_token_email: 'backup@example.com',
    token: { access_token: 'ya29.old', refresh_token: '1//rt-ok', expiry: '2026-11-28T00:00:00Z' }
  });

  const mismatch = await fetchRemoteAccountQuota({
    credentialText: expiredCred,
    expectedEmail: 'other@example.com',
    fetcher,
    now: () => nowMs
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.mismatch, true);

  const res = await fetchRemoteAccountQuota({
    credentialText: expiredCred,
    expectedEmail: 'backup@example.com',
    fetcher,
    clientId: 'test-client-id',
    clientSecret: 'test-client-secret',
    clientVersion: '2.36.0',
    now: () => nowMs
  });
  assert.equal(res.ok, true);
  assert.equal(res.groups.length, 2);
  assert.equal(res.tier?.id, 'g1-ultra-tier');
  assert.equal(res.tier?.upgradeSubscriptionText, 'You are subscribed to the best Google AI plan.');
  assert.equal(res.tier?.upgradeSubscriptionUri, undefined);
  assert.deepEqual(subscriptionIdentity(res.tier), {
    family: 'ultra',
    multiplier: 20,
    style: 'ultra20',
    label: 'Google AI Ultra 20x',
    id: 'g1-ultra-tier'
  });
  assert.equal(calls.length, 3);
  assert.equal(calls[2].headers['User-Agent'], 'antigravity/hub/2.36.0');
  assert.equal(calls[2].headers.Authorization, 'Bearer ya29.fresh');
});

test('fetchRemoteAccountQuota supplements missing family from fetchAvailableModels and handles invalid_grant', async () => {
  const nowMs = Date.parse('2026-11-29T00:00:00Z');
  const badRes = await exchangeRefreshToken({
    refreshToken: '1//revoked',
    clientId: 'test-client-id',
    clientSecret: 'test-client-secret',
    fetcher: async () => makeJsonResponse(400, { error: 'invalid_grant' })
  });
  assert.equal(badRes.ok, false);
  assert.equal(badRes.authError, true);

  const fetcher = async url => {
    if (url.includes(':loadCodeAssist')) return makeJsonResponse(200, { cloudaicompanionProject: 'p1' });
    if (url.includes(':retrieveUserQuotaSummary')) {
      return makeJsonResponse(200, {
        groups: [{
          displayName: 'Claude and GPT models',
          buckets: [{ bucketId: '3p-weekly', window: 'weekly', remainingFraction: 0.5, resetTime: '2026-12-03T00:00:00Z' }]
        }]
      });
    }
    if (url.includes(':fetchAvailableModels')) {
      return makeJsonResponse(200, {
        models: {
          'gemini-3.5-pro': { quotaInfo: { remainingFraction: 0.91, resetTime: '2026-11-29T04:00:00Z' } }
        }
      });
    }
    return makeJsonResponse(404, {});
  };

  const freshCred = JSON.stringify({
    id_token_email: 'backup@example.com',
    token: { access_token: 'ya29.valid', refresh_token: '1//rt', expiry: '2026-11-29T05:00:00Z' }
  });
  const res = await fetchRemoteAccountQuota({
    credentialText: freshCred,
    expectedEmail: 'backup@example.com',
    fetcher,
    now: () => nowMs
  });
  assert.equal(res.ok, true);
  assert.equal(res.groups.length, 2);
  assert.ok(res.groups.some(g => g.displayName === 'Gemini Models' && g.buckets[0].remainingFraction === 0.91));
});

test('refreshAccountsRemoteQuotas updates inactive accounts without overwriting activeId, lastUsedAtMs, or existing tier', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-remote-quota-'));
  try {
    let clock = Date.parse('2026-11-29T00:00:00Z');
    const saved = new Map();
    const credFor = email => JSON.stringify({
      id_token_email: email,
      token: { access_token: `tok-${email}`, refresh_token: `rt-${email}`, expiry: '2026-11-29T06:00:00Z' }
    });
    const hashFor = raw => {
      const email = JSON.parse(raw).id_token_email;
      return email.startsWith('backup') ? 'aaaaaaaaaaaa' : 'bbbbbbbbbbbb';
    };
    let activeCred = credFor('backup@example.com');
    const vault = {
      supported: true,
      backend: 'mock',
      probe: () => ({ supported: true, backend: 'mock', reason: '' }),
      inspectActive: () => ({ exists: true, hash: `H-${hashFor(activeCred)}`, email: JSON.parse(activeCred).id_token_email, refreshHash: hashFor(activeCred) }),
      inspectSaved: id => {
        const raw = saved.get(id);
        return raw ? { exists: true, hash: `H-${id}`, email: JSON.parse(raw).id_token_email, refreshHash: hashFor(raw) } : { exists: false, hash: '' };
      },
      saveActiveTo: id => {
        saved.set(id, activeCred);
        return { ok: true, hash: `H-${id}`, email: JSON.parse(activeCred).id_token_email, refreshHash: hashFor(activeCred) };
      },
      restoreToActive: id => {
        activeCred = saved.get(id);
        return { ok: true };
      },
      hasSaved: id => saved.has(id),
      readSavedRaw: id => saved.has(id) ? { ok: true, exists: true, text: saved.get(id) } : { ok: true, exists: false, text: '' },
      removeSaved: id => { saved.delete(id); return { ok: true }; }
    };

    const store = createAccountsStore(dir, { now: () => clock, vault, appStoragePath: null });
    store.syncActive({
      email: 'backup@example.com',
      name: 'Backup',
      tier: { id: 'g1-ultra-tier', name: 'Google AI Ultra' },
      groups: [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.4, resetTimeMs: clock + 86400_000 }] }]
    });
    const backupId = store.list().accounts[0].id;
    const origLastUsed = store.list().accounts[0].lastUsedAtMs;
    saved.set(backupId, credFor('backup@example.com'));

    // Switch active to active@example.com
    clock += 60_000;
    activeCred = credFor('active@example.com');
    store.syncActive({
      email: 'active@example.com',
      name: 'Active',
      tier: { id: 'g1-pro-tier', name: 'Google AI Pro' },
      groups: [{ displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.9, resetTimeMs: clock + 86400_000 }] }]
    });
    const activeId = store.list().activeId;
    assert.notEqual(activeId, backupId);

    clock += 120_000;
    const fetcher = async url => {
      if (url.includes(':loadCodeAssist')) {
        return makeJsonResponse(200, { cloudaicompanionProject: 'p-backup', currentTier: { id: 'free-tier', name: 'Free' } });
      }
      if (url.includes(':retrieveUserQuotaSummary')) {
        return makeJsonResponse(200, {
          groups: [
            { displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.77, resetTime: '2026-12-04T00:00:00Z' }] },
            { displayName: 'Claude and GPT models', buckets: [{ bucketId: '3p-weekly', window: 'weekly', remainingFraction: 0.55, resetTime: '2026-12-04T00:00:00Z' }] }
          ]
        });
      }
      return makeJsonResponse(404, {});
    };

    const result = await refreshAccountsRemoteQuotas({
      dataDir: dir,
      readCredential: id => vault.readSavedRaw(id),
      fetcher,
      now: () => clock,
      staggerMs: 0
    });

    assert.equal(result.ok, true);
    assert.equal(result.refreshed, 1);
    assert.equal(result.failed, 0);
    const updatedList = store.list();
    assert.equal(updatedList.activeId, activeId);
    const updatedBackup = updatedList.accounts.find(a => a.id === backupId);
    assert.equal(updatedBackup.tier.id, 'g1-ultra-tier');
    assert.equal(updatedBackup.lastUsedAtMs, origLastUsed);
    assert.equal(updatedBackup.syncedAtMs, clock);
    assert.equal(updatedBackup.groups[0].buckets[0].remainingFraction, 0.77);
    assert.equal(updatedBackup.groups[1].buckets[0].remainingFraction, 0.55);

    // Enrich existing g1-ultra-tier with Ultra 20x metadata from paidTier
    clock += 60_000;
    const enrich20x = await refreshAccountsRemoteQuotas({
      dataDir: dir,
      readCredential: id => vault.readSavedRaw(id),
      fetcher: async url => {
        if (url.includes(':loadCodeAssist')) {
          return makeJsonResponse(200, {
            cloudaicompanionProject: 'p-backup',
            paidTier: {
              id: 'g1-ultra-tier',
              name: 'Google AI Ultra',
              description: 'Google AI Ultra',
              upgradeSubscriptionText: 'You are subscribed to the best Google AI plan.'
            }
          });
        }
        if (url.includes(':retrieveUserQuotaSummary')) {
          return makeJsonResponse(200, {
            groups: [
              { displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.75, resetTime: '2026-12-04T00:00:00Z' }] },
              { displayName: 'Claude and GPT models', buckets: [{ bucketId: '3p-weekly', window: 'weekly', remainingFraction: 0.5, resetTime: '2026-12-04T00:00:00Z' }] }
            ]
          });
        }
        return makeJsonResponse(404, {});
      },
      now: () => clock,
      staggerMs: 0
    });
    assert.equal(enrich20x.ok, true);
    const after20x = store.list().accounts.find(a => a.id === backupId);
    assert.equal(subscriptionIdentity(after20x.tier).multiplier, 20);
    assert.equal(subscriptionIdentity(after20x.tier).style, 'ultra20');

    // Subsequent response without enrichment preserves existing 20x metadata
    clock += 60_000;
    await refreshAccountsRemoteQuotas({
      dataDir: dir,
      readCredential: id => vault.readSavedRaw(id),
      fetcher: async url => {
        if (url.includes(':loadCodeAssist')) {
          return makeJsonResponse(200, {
            cloudaicompanionProject: 'p-backup',
            paidTier: { id: 'g1-ultra-tier', name: 'Google AI Ultra' }
          });
        }
        if (url.includes(':retrieveUserQuotaSummary')) {
          return makeJsonResponse(200, {
            groups: [
              { displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.74, resetTime: '2026-12-04T00:00:00Z' }] },
              { displayName: 'Claude and GPT models', buckets: [{ bucketId: '3p-weekly', window: 'weekly', remainingFraction: 0.5, resetTime: '2026-12-04T00:00:00Z' }] }
            ]
          });
        }
        return makeJsonResponse(404, {});
      },
      now: () => clock,
      staggerMs: 0
    });
    const afterPlain = store.list().accounts.find(a => a.id === backupId);
    assert.equal(subscriptionIdentity(afterPlain.tier).multiplier, 20);

    // Explicit 5x upgrade metadata updates tier cleanly to Ultra 5x
    clock += 60_000;
    await refreshAccountsRemoteQuotas({
      dataDir: dir,
      readCredential: id => vault.readSavedRaw(id),
      fetcher: async url => {
        if (url.includes(':loadCodeAssist')) {
          return makeJsonResponse(200, {
            cloudaicompanionProject: 'p-backup',
            paidTier: {
              id: 'g1-ultra-tier',
              name: 'Google AI Ultra',
              upgradeSubscriptionUri: 'https://one.google.com/upgrade',
              upgradeSubscriptionText: 'Upgrade to higher Google AI Ultra limits'
            }
          });
        }
        if (url.includes(':retrieveUserQuotaSummary')) {
          return makeJsonResponse(200, {
            groups: [
              { displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.73, resetTime: '2026-12-04T00:00:00Z' }] },
              { displayName: 'Claude and GPT models', buckets: [{ bucketId: '3p-weekly', window: 'weekly', remainingFraction: 0.5, resetTime: '2026-12-04T00:00:00Z' }] }
            ]
          });
        }
        return makeJsonResponse(404, {});
      },
      now: () => clock,
      staggerMs: 0
    });
    const after5x = store.list().accounts.find(a => a.id === backupId);
    assert.equal(subscriptionIdentity(after5x.tier).multiplier, 5);
    assert.equal(subscriptionIdentity(after5x.tier).style, 'ultra5');
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('unified OAuth credentials select unified client config and report clear clientMismatch error on unauthorized_client', async () => {
  const unifiedCred = parseOAuthCredential(JSON.stringify({
    id_token_email: 'u@example.com',
    unified: true,
    token: { access_token: 'ya29.old', refresh_token: '1//urt', expiry: '2026-11-28T00:00:00Z' }
  }));
  assert.equal(unifiedCred.unified, true);
  assert.equal(parseOAuthCredential(JSON.stringify({ token: { access_token: 'a' } })).unified, false);

  const dir = mkdtempSync(join(tmpdir(), 'agy-unified-oauth-'));
  try {
    writeFileSync(join(dir, 'oauth-client.json'), JSON.stringify({
      clientId: 'legacy-id',
      clientSecret: 'legacy-secret',
      unified: { clientId: 'unified-id', clientSecret: 'unified-secret' }
    }));
    assert.deepEqual(resolveOAuthClientConfig({ dataDir: dir, env: {}, unified: false }), {
      clientId: 'legacy-id',
      clientSecret: 'legacy-secret'
    });
    assert.deepEqual(resolveOAuthClientConfig({ dataDir: dir, env: {}, unified: true }), {
      clientId: 'unified-id',
      clientSecret: 'unified-secret'
    });

    // Incomplete unified block must not mix with legacy secret
    writeFileSync(join(dir, 'oauth-client.json'), JSON.stringify({
      clientId: 'legacy-id',
      clientSecret: 'legacy-secret',
      unified: { clientId: 'only-id' }
    }));
    assert.deepEqual(resolveOAuthClientConfig({ dataDir: dir, env: {}, unified: true }), {
      clientId: 'legacy-id',
      clientSecret: 'legacy-secret'
    });

    const mismatch = await exchangeRefreshToken({
      refreshToken: '1//urt',
      dataDir: dir,
      env: {},
      unified: true,
      fetcher: async () => makeJsonResponse(401, { error: 'unauthorized_client', error_description: 'Unauthorized' })
    });
    assert.equal(mismatch.ok, false);
    assert.equal(mismatch.clientMismatch, true);
    assert.match(mismatch.error, /unified|统一登录/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('fetchRemoteAccountQuota sends X-Aicode-Account-Track for unified credentials and guards GOOGLE_TOS_NOT_SUPPORTED_BY_CLIENT', async () => {
  const nowMs = Date.parse('2026-12-26T16:30:00Z');
  const unifiedCred = JSON.stringify({
    id_token_email: 'u@example.com',
    auth_method: 'consumer',
    unified: true,
    token: { access_token: 'ya29.unified', refresh_token: '1//urt', expiry: '2026-12-26T18:00:00Z' }
  });
  const seenHeaders = [];
  const res = await fetchRemoteAccountQuota({
    credentialText: unifiedCred,
    expectedEmail: 'u@example.com',
    now: () => nowMs,
    clientVersion: '2.43.0',
    fetcher: async (url, init) => {
      seenHeaders.push({ url, track: init.headers['X-Aicode-Account-Track'] });
      if (url.includes(':loadCodeAssist')) {
        return makeJsonResponse(200, {
          cloudaicompanionProject: 'aicode-consumers',
          paidTier: { id: 'g1-ultra-tier', name: 'Google AI Ultra' }
        });
      }
      if (url.includes(':retrieveUserQuotaSummary')) {
        return makeJsonResponse(200, {
          groups: [
            { displayName: 'Gemini Models', buckets: [{ bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.45, resetTime: '2026-12-27T02:54:13Z' }] },
            { displayName: 'Claude and GPT models', buckets: [{ bucketId: '3p-weekly', window: 'weekly', remainingFraction: 1 }] }
          ]
        });
      }
      return makeJsonResponse(404, {});
    }
  });
  assert.equal(res.ok, true);
  assert.equal(res.groups[0].buckets[0].remainingFraction, 0.45);
  assert.ok(seenHeaders.length >= 2);
  assert.ok(seenHeaders.every(h => h.track === 'consumer'));

  // Must refuse to overwrite quotas if loadCodeAssist rejects client TOS without project/tier
  let summaryCalled = false;
  const blocked = await fetchRemoteAccountQuota({
    credentialText: unifiedCred,
    expectedEmail: 'u@example.com',
    now: () => nowMs,
    endpoints: ['https://daily-cloudcode-pa.googleapis.com'],
    fetcher: async url => {
      if (url.includes(':loadCodeAssist')) {
        return makeJsonResponse(200, {
          ineligibleTiers: [{ reasonCode: 'GOOGLE_TOS_NOT_SUPPORTED_BY_CLIENT' }]
        });
      }
      summaryCalled = true;
      return makeJsonResponse(200, { groups: [{ displayName: 'All Models', buckets: [{ bucketId: 'x', remainingFraction: 1 }] }] });
    }
  });
  assert.equal(blocked.ok, false);
  assert.equal(summaryCalled, false);
  assert.match(blocked.error, /GOOGLE_TOS_NOT_SUPPORTED_BY_CLIENT/);
});

test('importAccountFromRefreshToken imports legacy and unified tokens, writes compatible keyring hashes, and updates existing email in-place', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'agy-import-rt-'));
  try {
    writeFileSync(join(dir, 'oauth-client.json'), JSON.stringify({
      clientId: 'legacy-id',
      clientSecret: 'legacy-secret',
      unified: { clientId: 'unified-id', clientSecret: 'unified-secret' }
    }));

    const written = new Map();
    const nowMs = Date.parse('2026-12-27T01:00:00Z');
    const seenTracks = [];

    const fetcher = async (url, init) => {
      if (url.includes('oauth2.googleapis.com/token')) {
        const params = new URLSearchParams(String(init.body || ''));
        const rt = params.get('refresh_token');
        const cid = params.get('client_id');
        if (rt === '1//legacy-rt' && cid === 'legacy-id') {
          return makeJsonResponse(200, { access_token: 'ya29.legacy', expires_in: 3600 });
        }
        if (rt === '1//unified-rt' && cid === 'legacy-id') {
          return makeJsonResponse(401, { error: 'unauthorized_client' });
        }
        if (rt === '1//unified-rt' && cid === 'unified-id') {
          return makeJsonResponse(200, { access_token: 'ya29.unified', expires_in: 3600 });
        }
        return makeJsonResponse(400, { error: 'invalid_grant' });
      }
      if (url.includes('/oauth2/v2/userinfo')) {
        return makeJsonResponse(200, {
          email: 'Imported@Example.com',
          name: 'Imported User',
          picture: 'https://example.com/avatar.png'
        });
      }
      if (url.includes(':loadCodeAssist')) {
        seenTracks.push(init.headers['X-Aicode-Account-Track'] || '');
        return makeJsonResponse(200, {
          cloudaicompanionProject: 'aicode-consumers',
          paidTier: {
            id: 'g1-ultra-tier',
            name: 'Google AI Ultra',
            upgradeSubscriptionText: 'You are subscribed to the best Google AI plan.'
          }
        });
      }
      if (url.includes(':retrieveUserQuotaSummary')) {
        return makeJsonResponse(200, {
          groups: [
            {
              displayName: 'Gemini Models',
              buckets: [
                { bucketId: 'gemini-5h', window: '5h', remainingFraction: 0.92, resetTime: '2026-12-27T05:00:00Z' },
                { bucketId: 'gemini-weekly', window: 'weekly', remainingFraction: 0.64, resetTime: '2027-01-01T00:00:00Z' }
              ]
            },
            {
              displayName: 'Claude and GPT models',
              buckets: [{ bucketId: '3p-weekly', window: 'weekly', remainingFraction: 1 }]
            }
          ]
        });
      }
      return makeJsonResponse(404, {});
    };

    // 1. Import raw legacy refresh token
    const res1 = await importAccountFromRefreshToken({
      refreshTokenInput: '  1//legacy-rt  ',
      alias: '备用号1',
      dataDir: dir,
      env: {},
      now: () => nowMs,
      fetcher,
      wrapGoKeyringBase64: true,
      writeCredential: (id, payload) => {
        written.set(id, payload);
        return { ok: true };
      }
    });
    assert.equal(res1.ok, true);
    assert.equal(res1.updated, false);
    assert.equal(res1.account.email, 'imported@example.com');
    assert.equal(res1.account.unified, false);
    assert.equal(seenTracks[0], '');

    const storedPayload1 = written.get(res1.account.id);
    assert.ok(storedPayload1.startsWith('go-keyring-base64:'));
    const vaultMeta1 = extractCredentialMeta(storedPayload1);
    assert.equal(vaultMeta1.email, 'imported@example.com');
    assert.match(vaultMeta1.refreshHash, /^[0-9a-f]{12}$/);

    const store = createAccountsStore(dir);
    const list1 = store.list();
    assert.equal(list1.accounts.length, 1);
    assert.equal(list1.accounts[0].alias, '备用号1');
    assert.equal(list1.accounts[0].hasCredential, true);
    assert.equal(list1.accounts[0].groups[0].buckets[0].remainingFraction, 0.92);
    assert.equal(subscriptionIdentity(list1.accounts[0].tier).multiplier, 20);

    // 2. Re-import same email with unified refresh token -> auto-fallback to unified client, sends X-Aicode-Account-Track: consumer, reuses account id
    const res2 = await importAccountFromRefreshToken({
      refreshTokenInput: '1//unified-rt',
      alias: '升级统一号',
      dataDir: dir,
      env: {},
      now: () => nowMs + 60_000,
      fetcher,
      wrapGoKeyringBase64: true,
      writeCredential: (id, payload) => {
        written.set(id, payload);
        return { ok: true };
      }
    });
    assert.equal(res2.ok, true);
    assert.equal(res2.updated, true);
    assert.equal(res2.account.id, res1.account.id);
    assert.equal(res2.account.unified, true);
    assert.equal(seenTracks[1], 'consumer');

    const parsedStored2 = parseOAuthCredential(written.get(res2.account.id));
    assert.equal(parsedStored2.unified, true);
    assert.equal(parsedStored2.refreshToken, '1//unified-rt');

    const built = buildAntigravityKeyringPayload({
      accessToken: 'ya29.x',
      refreshToken: '1//rt',
      expiryMs: nowMs + 3600_000,
      email: 'a@b.com',
      unified: false,
      wrapGoKeyringBase64: true
    });
    assert.match(built.credHash, /^[0-9A-F]{12}$/);
    assert.equal(extractCredentialMeta(built.payloadText).refreshHash, built.refreshHash);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
