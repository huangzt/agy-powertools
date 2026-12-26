// Standalone remote background quota fetcher for saved (inactive) Antigravity accounts.
// Reads saved OAuth credentials directly from the OS keyring and updates accounts.json atomically
// without modifying upstream lib/accounts.mjs or lib/credential-vault.mjs.

import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { VAULT_SERVICE, vaultTargetFor } from '../credential-vault.mjs';
import { isWslEnvironment, wslDistroName } from '../wsl.mjs';

const GO_KEYRING_B64_PREFIX = 'go-keyring-base64:';
const BASE64_BODY_RE = /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;
const MAX_UNWRAP_DEPTH = 3;
const DEFAULT_CLIENT_VERSION = '2.37.0';

export const DEFAULT_OAUTH_TOKEN_URL = 'https://oauth2.googleapis.com/token';
export const DEFAULT_USERINFO_URL = 'https://www.googleapis.com/oauth2/v2/userinfo';
export const DEFAULT_OAUTH_CONFIG_FILE = 'oauth-client.json';
export const DEFAULT_OAUTH_UNIFIED_CONFIG_FILE = 'oauth-client-unified.json';
export const DEFAULT_CLOUDCODE_ENDPOINTS = Object.freeze([
  'https://daily-cloudcode-pa.googleapis.com',
  'https://cloudcode-pa.googleapis.com'
]);

export function resolveOAuthClientConfig({
  clientId = '',
  clientSecret = '',
  dataDir = join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-powertools'),
  env = process.env,
  unified = false
} = {}) {
  let id = String(clientId || '').trim();
  let secret = String(clientSecret || '').trim();
  if (unified && (!id || !secret)) {
    const envUid = typeof env?.AGY_OAUTH_UNIFIED_CLIENT_ID === 'string' ? env.AGY_OAUTH_UNIFIED_CLIENT_ID.trim() : '';
    const envUsec = typeof env?.AGY_OAUTH_UNIFIED_CLIENT_SECRET === 'string' ? env.AGY_OAUTH_UNIFIED_CLIENT_SECRET.trim() : '';
    if (envUid && envUsec) return { clientId: envUid, clientSecret: envUsec };
    if (dataDir) {
      try {
        const cfgPath = join(dataDir, DEFAULT_OAUTH_CONFIG_FILE);
        if (existsSync(cfgPath)) {
          const parsed = JSON.parse(readFileSync(cfgPath, 'utf8'));
          const u = parsed?.unified && typeof parsed.unified === 'object' ? parsed.unified : null;
          const uid = typeof u?.clientId === 'string' ? u.clientId.trim() : '';
          const usec = typeof u?.clientSecret === 'string' ? u.clientSecret.trim() : '';
          if (uid && usec) return { clientId: uid, clientSecret: usec };
        }
      } catch {}
      try {
        const uPath = join(dataDir, DEFAULT_OAUTH_UNIFIED_CONFIG_FILE);
        if (existsSync(uPath)) {
          const parsed = JSON.parse(readFileSync(uPath, 'utf8'));
          const uid = typeof parsed?.clientId === 'string' ? parsed.clientId.trim() : '';
          const usec = typeof parsed?.clientSecret === 'string' ? parsed.clientSecret.trim() : '';
          if (uid && usec) return { clientId: uid, clientSecret: usec };
        }
      } catch {}
    }
  }
  if (!id && typeof env?.AGY_OAUTH_CLIENT_ID === 'string') id = env.AGY_OAUTH_CLIENT_ID.trim();
  if (!secret && typeof env?.AGY_OAUTH_CLIENT_SECRET === 'string') secret = env.AGY_OAUTH_CLIENT_SECRET.trim();
  if ((!id || !secret) && dataDir) {
    try {
      const cfgPath = join(dataDir, DEFAULT_OAUTH_CONFIG_FILE);
      if (existsSync(cfgPath)) {
        const parsed = JSON.parse(readFileSync(cfgPath, 'utf8'));
        if (!id && typeof parsed?.clientId === 'string') id = parsed.clientId.trim();
        if (!secret && typeof parsed?.clientSecret === 'string') secret = parsed.clientSecret.trim();
      }
    } catch {}
  }
  return { clientId: id, clientSecret: secret };
}

function buildApiHeaders(clientVersion = '', { accountTrack = '' } = {}) {
  const cleanVer = String(clientVersion || '').trim().match(/^\d+\.\d+\.\d+/)?.[0] || DEFAULT_CLIENT_VERSION;
  const headers = {
    'Content-Type': 'application/json',
    'User-Agent': `antigravity/hub/${cleanVer}`
  };
  if (accountTrack) {
    headers['X-Aicode-Account-Track'] = accountTrack;
  }
  return headers;
}

function normalizeEmail(email) {
  return typeof email === 'string' ? email.trim().toLowerCase() : '';
}

function decodeStrictBase64(value) {
  const clean = String(value || '').trim();
  if (!clean || clean.length % 4 !== 0 || !BASE64_BODY_RE.test(clean)) return null;
  const decoded = Buffer.from(clean, 'base64');
  return decoded.length ? decoded : null;
}

function parseTimestampMs(raw) {
  if (raw == null || raw === '') return null;
  if (typeof raw === 'number' && Number.isFinite(raw)) {
    return raw > 1e12 ? Math.round(raw) : Math.round(raw * 1000);
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return null;
    if (/^\d+$/.test(trimmed)) {
      const num = Number(trimmed);
      if (Number.isFinite(num)) return num > 1e12 ? num : num * 1000;
    }
    const parsed = Date.parse(trimmed);
    return Number.isFinite(parsed) ? parsed : null;
  }
  if (typeof raw === 'object' && raw.seconds != null) {
    const sec = Number(raw.seconds);
    const nanos = Number(raw.nanos || 0);
    if (Number.isFinite(sec)) {
      return Math.round(sec * 1000 + (Number.isFinite(nanos) ? nanos / 1e6 : 0));
    }
  }
  return null;
}

export function parseOAuthCredential(bufferOrText, depth = 0) {
  const empty = { email: '', accessToken: '', refreshToken: '', expiryMs: null, clientId: '', clientSecret: '', unified: false, authMethod: '' };
  if (!bufferOrText || depth > MAX_UNWRAP_DEPTH) return empty;
  try {
    const text = Buffer.isBuffer(bufferOrText) ? bufferOrText.toString('utf8') : String(bufferOrText);
    const trimmed = text.trim();
    if (trimmed.startsWith(GO_KEYRING_B64_PREFIX)) {
      const decoded = decodeStrictBase64(trimmed.slice(GO_KEYRING_B64_PREFIX.length));
      if (!decoded) return empty;
      try {
        return parseOAuthCredential(decoded, depth + 1);
      } finally {
        decoded.fill(0);
      }
    }
    if (!trimmed.startsWith('{')) return empty;
    const parsed = JSON.parse(trimmed);
    if (!parsed || typeof parsed !== 'object') return empty;

    const tokenObj = parsed.token && typeof parsed.token === 'object' ? parsed.token : null;
    let email = normalizeEmail(parsed.id_token_email || parsed.email || tokenObj?.id_token_email || tokenObj?.email);
    let accessToken = typeof tokenObj?.access_token === 'string'
      ? tokenObj.access_token.trim()
      : (typeof parsed.access_token === 'string' ? parsed.access_token.trim() : '');
    let refreshToken = typeof tokenObj?.refresh_token === 'string'
      ? tokenObj.refresh_token.trim()
      : (typeof parsed.refresh_token === 'string' ? parsed.refresh_token.trim() : '');
    let expiryMs = parseTimestampMs(
      tokenObj?.expiry ?? tokenObj?.expiry_date ?? tokenObj?.expires_at ?? parsed.expiry ?? parsed.expiry_date ?? parsed.expires_at
    );
    let clientId = typeof parsed.client_id === 'string'
      ? parsed.client_id.trim()
      : (typeof tokenObj?.client_id === 'string' ? tokenObj.client_id.trim() : '');
    let clientSecret = typeof tokenObj?.client_secret === 'string'
      ? tokenObj.client_secret.trim()
      : (typeof parsed.client_secret === 'string' ? parsed.client_secret.trim() : '');
    let unified = parsed.unified === true;
    let authMethod = typeof parsed.auth_method === 'string' ? parsed.auth_method.trim().toLowerCase() : '';

    if ((!refreshToken || !accessToken || !email) && typeof parsed.token === 'string' && parsed.token && depth < MAX_UNWRAP_DEPTH) {
      const inner = decodeStrictBase64(parsed.token);
      if (inner) {
        try {
          const nested = parseOAuthCredential(inner, depth + 1);
          if (!email) email = nested.email;
          if (!accessToken) accessToken = nested.accessToken;
          if (!refreshToken) refreshToken = nested.refreshToken;
          if (expiryMs == null) expiryMs = nested.expiryMs;
          if (!clientId) clientId = nested.clientId;
          if (!clientSecret) clientSecret = nested.clientSecret;
          if (!unified && nested.unified) unified = true;
          if (!authMethod && nested.authMethod) authMethod = nested.authMethod;
        } finally {
          inner.fill(0);
        }
      }
    }

    return { email, accessToken, refreshToken, expiryMs, clientId, clientSecret, unified, authMethod };
  } catch {
    return empty;
  }
}

function buildMacReadJxa(service, account) {
  return `
ObjC.import('Foundation');
ObjC.import('Security');
var query = $.NSMutableDictionary.dictionary;
query.setObjectForKey($.kSecClassGenericPassword, $.kSecClass);
query.setObjectForKey($( ${JSON.stringify(service)} ), $.kSecAttrService);
query.setObjectForKey($( ${JSON.stringify(account)} ), $.kSecAttrAccount);
query.setObjectForKey($.kCFBooleanTrue, $.kSecReturnData);
query.setObjectForKey($.kSecMatchLimitOne, $.kSecMatchLimit);
var result = Ref();
var status = $.SecItemCopyMatching(query, result);
if (status === 0 && result[0]) {
  var data = ObjC.castRefToObject(result[0]);
  ObjC.unwrap(data.base64EncodedStringWithOptions(0));
} else {
  '';
}
`;
}

export function readSavedAccountCredential(accountId, {
  platform = process.platform,
  env = process.env,
  runSpawn = spawnSync
} = {}) {
  const id = String(accountId || '').trim();
  if (!id || !/^[a-zA-Z0-9_-]{1,64}$/.test(id)) {
    return { ok: false, exists: false, text: '', error: '账号标识无效' };
  }
  const wsl = platform === 'linux' && isWslEnvironment({ platform, env });

  if (platform === 'darwin') {
    const jxa = runSpawn('/usr/bin/osascript', ['-l', 'JavaScript'], {
      input: buildMacReadJxa(VAULT_SERVICE, id),
      stdio: ['pipe', 'pipe', 'pipe'],
      timeout: 8000
    });
    if (jxa.status === 0 && jxa.stdout) {
      const b64 = Buffer.from(jxa.stdout).toString('utf8').trim();
      if (b64) {
        try {
          const buf = Buffer.from(b64, 'base64');
          const text = buf.toString('utf8');
          buf.fill(0);
          if (text) return { ok: true, exists: true, text };
        } catch {}
      }
    }
    const sec = runSpawn('/usr/bin/security', ['find-generic-password', '-s', VAULT_SERVICE, '-a', id, '-w'], {
      timeout: 8000
    });
    if (sec.status === 0 && sec.stdout) {
      return { ok: true, exists: true, text: Buffer.from(sec.stdout).toString('utf8').replace(/[\r\n]+$/, '') };
    }
    return { ok: true, exists: false, text: '' };
  }

  if (platform === 'win32' || wsl) {
    const target = vaultTargetFor(id, { wslDistro: wsl ? wslDistroName({ env }) : '' });
    const psExe = wsl ? 'powershell.exe' : 'powershell';
    const psScript = `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class AgyForkCredRead {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct CREDENTIAL {
    public uint Flags; public uint Type; public string TargetName; public string Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public uint CredentialBlobSize; public IntPtr CredentialBlob; public uint Persist;
    public uint AttributeCount; public IntPtr Attributes; public string TargetAlias; public string UserName;
  }
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool CredRead(string target, uint type, uint reserved, out IntPtr credPtr);
  [DllImport("advapi32.dll", SetLastError = true)]
  public static extern void CredFree(IntPtr credPtr);
  public static string ReadB64(string target) {
    IntPtr ptr;
    if (!CredRead(target, 1, 0, out ptr)) return "";
    try {
      var c = Marshal.PtrToStructure<CREDENTIAL>(ptr);
      if (c.CredentialBlobSize == 0 || c.CredentialBlob == IntPtr.Zero) return "";
      var bytes = new byte[c.CredentialBlobSize];
      Marshal.Copy(c.CredentialBlob, bytes, 0, (int)c.CredentialBlobSize);
      return Convert.ToBase64String(bytes);
    } finally { CredFree(ptr); }
  }
}
"@
[AgyForkCredRead]::ReadB64(${JSON.stringify(target)})
`;
    const res = runSpawn(psExe, ['-NoProfile', '-NonInteractive', '-Command', psScript], { timeout: 10000 });
    if (res.status !== 0) return { ok: false, exists: false, text: '', error: '读取 Windows 凭据管理器失败' };
    const b64 = Buffer.from(res.stdout || '').toString('utf8').trim();
    if (!b64) return { ok: true, exists: false, text: '' };
    const buf = Buffer.from(b64, 'base64');
    const text = buf.toString('utf8');
    buf.fill(0);
    return { ok: true, exists: true, text };
  }

  const res = runSpawn('secret-tool', ['lookup', 'service', VAULT_SERVICE, 'username', id], { timeout: 8000 });
  if (res.status !== 0 || !res.stdout) return { ok: true, exists: false, text: '' };
  return { ok: true, exists: true, text: Buffer.from(res.stdout).toString('utf8') };
}

function buildMacWriteJxa(service, account, dataBase64) {
  return `
ObjC.import('Foundation');
ObjC.import('Security');
const service = ${JSON.stringify(service)};
const account = ${JSON.stringify(account)};
const data = $.NSData.alloc.initWithBase64EncodedStringOptions(${JSON.stringify(dataBase64)}, 0);
const query = $.NSMutableDictionary.dictionary;
query.setObjectForKey($.kSecClassGenericPassword, $.kSecClass);
query.setObjectForKey(service, $.kSecAttrService);
query.setObjectForKey(account, $.kSecAttrAccount);
$.SecItemDelete(query);
query.setObjectForKey(data, $.kSecValueData);
const st = $.SecItemAdd(query, null);
st === 0 ? 'OK' : ('ERR:' + st);
`;
}

function buildWindowsWriteScript(target, dataBase64) {
  return `
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @"
using System;
using System.Runtime.InteropServices;
public static class AgyForkWinCredWrite {
  [StructLayout(LayoutKind.Sequential, CharSet = CharSet.Unicode)]
  public struct CREDENTIAL {
    public uint Flags;
    public uint Type;
    public string TargetName;
    public string Comment;
    public System.Runtime.InteropServices.ComTypes.FILETIME LastWritten;
    public uint CredentialBlobSize;
    public IntPtr CredentialBlob;
    public uint Persist;
    public uint AttributeCount;
    public IntPtr Attributes;
    public string TargetAlias;
    public string UserName;
  }
  [DllImport("advapi32.dll", SetLastError = true, CharSet = CharSet.Unicode)]
  public static extern bool CredWrite(ref CREDENTIAL cred, uint flags);
  public static void Write(string target, byte[] blob) {
    IntPtr ptr = Marshal.AllocCoTaskMem(blob.Length);
    try {
      Marshal.Copy(blob, 0, ptr, blob.Length);
      var cred = new CREDENTIAL {
        Type = 1,
        TargetName = target,
        UserName = "agy-powertools",
        CredentialBlobSize = (uint)blob.Length,
        CredentialBlob = ptr,
        Persist = 2
      };
      if (!CredWrite(ref cred, 0)) throw new Exception("CredWrite failed: " + Marshal.GetLastWin32Error());
    } finally {
      Marshal.ZeroFreeCoTaskMemUnicode(ptr);
    }
  }
}
"@
[AgyForkWinCredWrite]::Write('${String(target).replace(/'/g, "''")}', [Convert]::FromBase64String('${dataBase64}'))
Write-Output 'OK'
`;
}

export function writeSavedAccountCredential(
  accountId,
  secretText,
  {
    platform = process.platform,
    env = process.env,
    runSpawn = spawnSync
  } = {}
) {
  const id = String(accountId || '').trim();
  const payload = String(secretText || '');
  if (!id || !payload) return { ok: false, error: '无效的凭据写入参数' };

  if (platform === 'darwin') {
    const buf = Buffer.from(payload, 'utf8');
    const cmdPrefix = `add-generic-password -U -s ${JSON.stringify(VAULT_SERVICE)} -a ${JSON.stringify(id)} -X `;
    const hexCmdBytes = Buffer.byteLength(cmdPrefix, 'utf8') + buf.length * 2 + 1;
    const singleQuoteSafe = /^[\x20-\x7e]+$/.test(payload) && !payload.includes("'");
    const rawCmd = singleQuoteSafe
      ? `add-generic-password -U -s ${JSON.stringify(VAULT_SERVICE)} -a ${JSON.stringify(id)} -w '${payload}'\n`
      : '';
    let res;
    if (hexCmdBytes < 3800) {
      const hex = buf.toString('hex');
      buf.fill(0);
      res = runSpawn('/usr/bin/security', ['-i'], {
        input: `${cmdPrefix}${hex}\n`,
        stdio: ['pipe', 'ignore', 'pipe'],
        timeout: 8000
      });
    } else if (rawCmd && Buffer.byteLength(rawCmd, 'utf8') < 3800) {
      buf.fill(0);
      res = runSpawn('/usr/bin/security', ['-i'], {
        input: rawCmd,
        stdio: ['pipe', 'ignore', 'pipe'],
        timeout: 8000
      });
    } else {
      const b64 = buf.toString('base64');
      buf.fill(0);
      res = runSpawn('/usr/bin/osascript', ['-l', 'JavaScript'], {
        input: buildMacWriteJxa(VAULT_SERVICE, id, b64),
        encoding: 'utf8',
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: 8000
      });
      if (res.status === 0 && String(res.stdout || '').trim() !== 'OK') {
        return { ok: false, error: `写入钥匙串失败 (${String(res.stdout || '').trim()})` };
      }
    }
    if (res.status !== 0) {
      return { ok: false, error: String(res.stderr || '').trim() || '写入 macOS 钥匙串失败' };
    }
    return { ok: true };
  }

  const wsl = isWslEnvironment({ platform, env });
  if (platform === 'win32' || wsl) {
    const target = vaultTargetFor(id, { wslDistro: wsl ? wslDistroName({ env }) : '' });
    const psExe = wsl ? 'powershell.exe' : 'powershell';
    const b64 = Buffer.from(payload, 'utf8').toString('base64');
    const encoded = Buffer.from(buildWindowsWriteScript(target, b64), 'utf16le').toString('base64');
    const res = runSpawn(psExe, ['-NoProfile', '-NonInteractive', '-EncodedCommand', encoded], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      timeout: 12000
    });
    if (res.status !== 0) {
      return { ok: false, error: String(res.stderr || '').trim() || '写入 Windows 凭据管理器失败' };
    }
    return { ok: true };
  }

  const res = runSpawn('secret-tool', ['store', '--label=Agy Powertools', 'service', VAULT_SERVICE, 'username', id], {
    input: Buffer.from(payload, 'utf8'),
    stdio: ['pipe', 'ignore', 'pipe'],
    timeout: 8000
  });
  if (res.status !== 0) {
    return { ok: false, error: String(res.stderr || '').trim() || '写入 Linux 密钥环失败' };
  }
  return { ok: true };
}

export function computeCredentialHashes(payloadText, refreshToken = '') {
  const buf = Buffer.from(String(payloadText || ''), 'utf8');
  const credHash = createHash('sha256').update(buf).digest('hex').slice(0, 12).toUpperCase();
  buf.fill(0);
  const cleanRt = String(refreshToken || '').trim();
  const refreshHash = cleanRt
    ? createHash('sha256').update(Buffer.from(cleanRt, 'utf8')).digest('hex').slice(0, 12).toLowerCase()
    : '';
  return { credHash, refreshHash };
}

export function buildAntigravityKeyringPayload({
  accessToken,
  refreshToken,
  expiryMs,
  email,
  unified = false,
  authMethod = 'consumer',
  wrapGoKeyringBase64 = process.platform !== 'win32'
} = {}) {
  const cleanEmail = normalizeEmail(email);
  const cleanAccess = String(accessToken || '').trim();
  const cleanRefresh = String(refreshToken || '').trim();
  const safeExpiryMs = Number.isFinite(expiryMs) && expiryMs > 0 ? expiryMs : (Date.now() + 3600_000);
  const envelope = {
    token: {
      access_token: cleanAccess,
      token_type: 'Bearer',
      refresh_token: cleanRefresh,
      expiry: new Date(safeExpiryMs).toISOString()
    },
    auth_method: authMethod === 'business' ? 'business' : 'consumer',
    ...(unified ? { unified: true } : {}),
    id_token_email: cleanEmail,
    writer_id: randomBytes(32).toString('base64url')
  };
  const jsonText = JSON.stringify(envelope);
  const payloadText = wrapGoKeyringBase64
    ? `${GO_KEYRING_B64_PREFIX}${Buffer.from(jsonText, 'utf8').toString('base64')}`
    : jsonText;
  const { credHash, refreshHash } = computeCredentialHashes(payloadText, cleanRefresh);
  return { payloadText, credHash, refreshHash };
}

export function parseImportRefreshTokenInput(rawInput) {
  const raw = String(rawInput || '').trim();
  if (!raw) {
    return { refreshToken: '', email: '', unified: false, authMethod: '', clientId: '', clientSecret: '' };
  }
  const stripped = raw.replace(/^['"`]+|['"`]+$/g, '').trim();
  if (stripped.startsWith('{') || stripped.startsWith(GO_KEYRING_B64_PREFIX)) {
    const parsed = parseOAuthCredential(stripped);
    return {
      refreshToken: parsed.refreshToken,
      email: parsed.email,
      unified: Boolean(parsed.unified),
      authMethod: parsed.authMethod || '',
      clientId: parsed.clientId || '',
      clientSecret: parsed.clientSecret || ''
    };
  }
  return {
    refreshToken: stripped,
    email: '',
    unified: false,
    authMethod: '',
    clientId: '',
    clientSecret: ''
  };
}

export async function exchangeRefreshToken({
  refreshToken,
  fetcher = fetch,
  tokenUrl = DEFAULT_OAUTH_TOKEN_URL,
  clientId = '',
  clientSecret = '',
  dataDir = '',
  env = process.env,
  unified = false,
  timeoutMs = 15000,
  now = () => Date.now()
} = {}) {
  const cleanRefresh = String(refreshToken || '').trim();
  if (!cleanRefresh) {
    return { ok: false, authError: true, error: '账号缺少刷新令牌，请重新登录' };
  }
  const resolvedClient = resolveOAuthClientConfig({
    clientId,
    clientSecret,
    ...(dataDir ? { dataDir } : {}),
    env,
    unified
  });
  if (!resolvedClient.clientId || !resolvedClient.clientSecret) {
    return {
      ok: false,
      authError: false,
      missingClientConfig: true,
      error: '缺少本机 OAuth 客户端配置（oauth-client.json），无法静默续期过期令牌'
    };
  }
  const body = new URLSearchParams({
    client_id: resolvedClient.clientId,
    client_secret: resolvedClient.clientSecret,
    refresh_token: cleanRefresh,
    grant_type: 'refresh_token'
  }).toString();

  let res;
  try {
    res = await fetcher(tokenUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body,
      timeoutMs,
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined
    });
  } catch (err) {
    return { ok: false, authError: false, error: err?.message || '刷新登录令牌网络超时' };
  }

  let data = null;
  try { data = JSON.parse(await res.text()); } catch {}

  if (!res.ok) {
    const errCode = String(data?.error || '').trim().toLowerCase();
    const clientMismatch = errCode === 'unauthorized_client' || errCode === 'invalid_client';
    const authError = res.status === 401 || errCode === 'invalid_grant' || clientMismatch;
    const message = clientMismatch
      ? (unified
          ? 'OAuth 客户端配置与新版统一登录凭据不匹配，无法后台静默续期（请配置 unified 客户端，或切回该账号自动刷新）'
          : 'OAuth 客户端配置（oauth-client.json）与该账号不匹配，无法后台静默续期')
      : (authError
          ? '登录凭据已失效，请重新登录该账号'
          : (data?.error_description || data?.error || `令牌刷新失败 (HTTP ${res.status})`));
    return { ok: false, authError, ...(clientMismatch ? { clientMismatch: true } : {}), status: res.status, error: message };
  }

  const accessToken = typeof data?.access_token === 'string' ? data.access_token.trim() : '';
  if (!accessToken) {
    return { ok: false, authError: false, error: '令牌刷新未返回 access_token' };
  }
  const expiresIn = Number(data?.expires_in || 3600);
  const expiryMs = now() + (Number.isFinite(expiresIn) && expiresIn > 0 ? expiresIn * 1000 : 3600_000);
  return { ok: true, accessToken, expiryMs };
}

function normalizeQuotaBucket(bucket, nowMs) {
  if (!bucket || typeof bucket !== 'object' || bucket.disabled === true) return null;
  const resetTimeMs = parseTimestampMs(bucket.resetTime ?? bucket.resetTimeMs);
  const rawFrac = bucket.remaining?.case === 'remainingFraction'
    ? bucket.remaining.value
    : bucket.remainingFraction;
  let remainingFraction = typeof rawFrac === 'number' && Number.isFinite(rawFrac)
    ? Math.max(0, Math.min(1, rawFrac))
    : null;
  if (remainingFraction == null && Number.isFinite(resetTimeMs) && resetTimeMs > nowMs) {
    remainingFraction = 0;
  }
  const bucketId = String(bucket.bucketId || bucket.id || '');
  const labelText = `${bucketId} ${bucket.displayName || ''} ${bucket.window || ''}`;
  const windowType = bucket.window === 'weekly' || /weekly|7d|week/i.test(labelText) ? 'weekly' : '5h';
  const normalizedReset = remainingFraction != null && remainingFraction >= 1 && bucket.description === ''
    ? null
    : resetTimeMs;
  return {
    bucketId: bucketId || `${windowType}-bucket`,
    window: windowType,
    remainingFraction,
    resetTimeMs: normalizedReset
  };
}

export function normalizeQuotaSummaryPayload(payload, { nowMs = Date.now() } = {}) {
  const rawGroups = Array.isArray(payload?.groups)
    ? payload.groups
    : Array.isArray(payload?.response?.groups)
      ? payload.response.groups
      : [];
  return rawGroups
    .filter(g => g && typeof g === 'object' && typeof g.displayName === 'string' && g.displayName.trim())
    .map(g => ({
      displayName: g.displayName.trim(),
      buckets: (Array.isArray(g.buckets) ? g.buckets : [])
        .map(b => normalizeQuotaBucket(b, nowMs))
        .filter(Boolean)
    }))
    .filter(g => g.buckets.length > 0);
}

function classifyModelFamily(modelKey, modelInfo = {}) {
  const text = `${modelKey || ''} ${modelInfo?.displayName || ''} ${modelInfo?.label || ''}`.toLowerCase();
  if (/argon/.test(text)) return { key: 'argon', displayName: 'Argon Models' };
  if (/claude|gpt|oss|sonnet|opus|haiku/.test(text)) return { key: 'claude', displayName: 'Claude and GPT models' };
  if (/gemini/.test(text)) return { key: 'gemini', displayName: 'Gemini Models' };
  return null;
}

export function normalizeAvailableModelsPayload(payload, { nowMs = Date.now() } = {}) {
  const models = payload?.models && typeof payload.models === 'object' ? payload.models : null;
  if (!models) return [];
  const pools = new Map();

  const recordBucket = (family, win, info) => {
    if (!info || typeof info !== 'object') return;
    const resetTimeMs = parseTimestampMs(info.resetTime ?? info.resetTimeMs);
    let remainingFraction = typeof info.remainingFraction === 'number' && Number.isFinite(info.remainingFraction)
      ? Math.max(0, Math.min(1, info.remainingFraction))
      : null;
    if (remainingFraction == null && Number.isFinite(resetTimeMs) && resetTimeMs > nowMs) {
      remainingFraction = 0;
    }
    if (remainingFraction == null && resetTimeMs == null) return;
    let pool = pools.get(family.key);
    if (!pool) {
      pool = { displayName: family.displayName, buckets: new Map() };
      pools.set(family.key, pool);
    }
    const existing = pool.buckets.get(win);
    const candidate = { bucketId: `${family.key}-${win}`, window: win, remainingFraction, resetTimeMs };
    if (!existing) {
      pool.buckets.set(win, candidate);
      return;
    }
    const existingFrac = existing.remainingFraction ?? 2;
    const nextFrac = candidate.remainingFraction ?? 2;
    if (nextFrac < existingFrac || (nextFrac === existingFrac && (candidate.resetTimeMs || 0) > (existing.resetTimeMs || 0))) {
      pool.buckets.set(win, candidate);
    }
  };

  for (const [modelKey, modelInfo] of Object.entries(models)) {
    if (!modelInfo || typeof modelInfo !== 'object') continue;
    const family = classifyModelFamily(modelKey, modelInfo);
    if (!family) continue;
    if (modelInfo.quotaInfo) {
      const qResetMs = parseTimestampMs(modelInfo.quotaInfo.resetTime ?? modelInfo.quotaInfo.resetTimeMs);
      const inferredWin = Number.isFinite(qResetMs) && (qResetMs - nowMs) > 6 * 3600_000 ? 'weekly' : '5h';
      recordBucket(family, inferredWin, modelInfo.quotaInfo);
    }
    if (modelInfo.weeklyQuotaInfo) recordBucket(family, 'weekly', modelInfo.weeklyQuotaInfo);
  }

  const order = ['gemini', 'claude', 'argon'];
  const groups = [];
  for (const key of order) {
    const pool = pools.get(key);
    if (!pool || !pool.buckets.size) continue;
    const buckets = [];
    if (pool.buckets.has('weekly')) buckets.push(pool.buckets.get('weekly'));
    if (pool.buckets.has('5h')) buckets.push(pool.buckets.get('5h'));
    groups.push({ displayName: pool.displayName, buckets });
  }
  return groups;
}

function groupFamilyKey(group) {
  const name = String(group?.displayName || '').toLowerCase();
  if (/argon/.test(name)) return 'argon';
  if (/claude|gpt/.test(name)) return 'claude';
  if (/gemini/.test(name)) return 'gemini';
  return name;
}

function mergeQuotaGroups(primaryGroups, fallbackGroups) {
  if (!primaryGroups.length) return fallbackGroups;
  if (!fallbackGroups.length) return primaryGroups;
  const merged = primaryGroups.map(g => ({ ...g, buckets: [...(g.buckets || [])] }));
  const byFamily = new Map(merged.map(g => [groupFamilyKey(g), g]));
  for (const fb of fallbackGroups) {
    const key = groupFamilyKey(fb);
    if (!byFamily.has(key)) {
      merged.push(fb);
      byFamily.set(key, fb);
      continue;
    }
    const target = byFamily.get(key);
    for (const bucket of fb.buckets || []) {
      if (!target.buckets.some(b => b.window === bucket.window)) {
        target.buckets.push(bucket);
      }
    }
  }
  return merged;
}

async function postCloudCodeJson({ url, accessToken, body, fetcher, timeoutMs, clientVersion = '', accountTrack = '' }) {
  let res;
  try {
    res = await fetcher(url, {
      method: 'POST',
      headers: {
        ...buildApiHeaders(clientVersion, { accountTrack }),
        Authorization: `Bearer ${accessToken}`
      },
      body: JSON.stringify(body || {}),
      timeoutMs,
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined
    });
  } catch (err) {
    return { ok: false, status: 0, error: err?.message || '请求超时或网络不可达', data: null };
  }
  let data = null;
  try { data = JSON.parse(await res.text()); } catch {}
  if (!res.ok) {
    const msg = data?.error?.message || data?.message || `HTTP ${res.status}`;
    return { ok: false, status: res.status, error: msg, data };
  }
  return { ok: true, status: res.status, data };
}

function extractProjectId(loadData) {
  const raw = loadData?.cloudaicompanionProject ?? loadData?.project ?? '';
  if (typeof raw === 'string') return raw.trim();
  if (raw && typeof raw === 'object' && typeof raw.id === 'string') return raw.id.trim();
  return '';
}

function sanitizeTier(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const id = typeof raw.id === 'string' ? raw.id.trim().slice(0, 120) : '';
  const name = typeof raw.name === 'string' ? raw.name.trim().slice(0, 120) : '';
  if (!id && !name) return null;
  const out = { id, name };
  if (typeof raw.description === 'string' && raw.description.trim()) {
    out.description = raw.description.trim().slice(0, 200);
  }
  if (typeof raw.upgradeSubscriptionText === 'string' && raw.upgradeSubscriptionText.trim()) {
    out.upgradeSubscriptionText = raw.upgradeSubscriptionText.trim().slice(0, 300);
  }
  if (typeof raw.upgradeSubscriptionUri === 'string' && raw.upgradeSubscriptionUri.trim()) {
    out.upgradeSubscriptionUri = raw.upgradeSubscriptionUri.trim().slice(0, 500);
  }
  if (raw.multiplier === 5 || raw.multiplier === 20) {
    out.multiplier = raw.multiplier;
  }
  return out;
}

function tierFamily(tier) {
  const values = [tier?.name || '', tier?.id || '', tier?.description || ''].join(' ');
  if (/ultra/i.test(values)) return 'ultra';
  if (/\bpro\b/i.test(values)) return 'pro';
  if (/plus/i.test(values)) return 'plus';
  if (/team|business|enterprise/i.test(values)) return 'team';
  if (/free|standard|default/i.test(values)) return 'free';
  return 'unknown';
}

function extractTier(loadData) {
  const raw = loadData?.paidTier || loadData?.userTier || loadData?.currentTier;
  return sanitizeTier(raw);
}

function mergeRemoteTier(existingTier, incomingTier) {
  const prev = sanitizeTier(existingTier);
  const next = sanitizeTier(incomingTier);
  if (!next) return existingTier;
  if (!prev) return next;

  const sameIdentity = Boolean(
    (!prev.id || !next.id || prev.id === next.id)
    && (!prev.name || !next.name || prev.name === next.name)
    && (prev.id === next.id || prev.name === next.name)
  );
  if (sameIdentity) {
    const merged = {
      ...next,
      id: next.id || prev.id,
      name: next.name || prev.name
    };
    const hasIncomingEnrichment = Boolean(
      next.upgradeSubscriptionText || next.upgradeSubscriptionUri || next.multiplier
    );
    if (!hasIncomingEnrichment) {
      if (prev.description && !merged.description) merged.description = prev.description;
      if (prev.upgradeSubscriptionText) merged.upgradeSubscriptionText = prev.upgradeSubscriptionText;
      if (prev.upgradeSubscriptionUri) merged.upgradeSubscriptionUri = prev.upgradeSubscriptionUri;
      if (prev.multiplier) merged.multiplier = prev.multiplier;
    } else if (prev.description && !merged.description) {
      merged.description = prev.description;
    }
    return merged;
  }

  const prevFamily = tierFamily(prev);
  const nextFamily = tierFamily(next);
  const isPaid = f => f === 'ultra' || f === 'pro' || f === 'plus' || f === 'team';
  if (isPaid(prevFamily) && !isPaid(nextFamily)) {
    return prev;
  }
  return next;
}

async function queryQuotaWithAccessToken({ accessToken, fetcher, endpoints, timeoutMs, nowMs, clientVersion = '', accountTrack = '' }) {
  let lastError = '无法获取账号额度';
  let sawAuthError = false;

  for (const base of endpoints) {
    const cleanBase = String(base || '').replace(/\/+$/, '');
    if (!cleanBase) continue;

    let projectId = '';
    let tier = null;
    const loadRes = await postCloudCodeJson({
      url: `${cleanBase}/v1internal:loadCodeAssist`,
      accessToken,
      body: { metadata: { ideType: 'ANTIGRAVITY', platform: 'PLATFORM_UNSPECIFIED', pluginType: 'GEMINI' } },
      fetcher,
      timeoutMs,
      clientVersion,
      accountTrack
    });
    if (loadRes.status === 401) {
      return { ok: false, status: 401, authError: true, error: '访问令牌已过期' };
    }
    if (loadRes.ok && loadRes.data) {
      projectId = extractProjectId(loadRes.data);
      tier = extractTier(loadRes.data);
      const tosBlocked = !projectId && !tier && Array.isArray(loadRes.data.ineligibleTiers)
        && loadRes.data.ineligibleTiers.some(t => t?.reasonCode === 'GOOGLE_TOS_NOT_SUPPORTED_BY_CLIENT');
      if (tosBlocked) {
        lastError = '客户端轨道标识不匹配（GOOGLE_TOS_NOT_SUPPORTED_BY_CLIENT），已阻止覆盖错误配额';
        continue;
      }
    }

    const reqBody = projectId ? { project: projectId } : {};
    const summaryRes = await postCloudCodeJson({
      url: `${cleanBase}/v1internal:retrieveUserQuotaSummary`,
      accessToken,
      body: reqBody,
      fetcher,
      timeoutMs,
      clientVersion,
      accountTrack
    });
    if (summaryRes.status === 401) {
      return { ok: false, status: 401, authError: true, error: '访问令牌已过期' };
    }

    let groups = summaryRes.ok ? normalizeQuotaSummaryPayload(summaryRes.data, { nowMs }) : [];
    const families = new Set(groups.map(groupFamilyKey));
    const needsFallback = !groups.length || !families.has('gemini') || !families.has('claude');

    if (needsFallback) {
      const modelsRes = await postCloudCodeJson({
        url: `${cleanBase}/v1internal:fetchAvailableModels`,
        accessToken,
        body: reqBody,
        fetcher,
        timeoutMs,
        clientVersion,
        accountTrack
      });
      if (modelsRes.status === 401) {
        return { ok: false, status: 401, authError: true, error: '访问令牌已过期' };
      }
      if (modelsRes.ok) {
        const fbGroups = normalizeAvailableModelsPayload(modelsRes.data, { nowMs });
        groups = mergeQuotaGroups(groups, fbGroups);
      } else if (!summaryRes.ok) {
        lastError = summaryRes.error || modelsRes.error || lastError;
      }
    }

    if (groups.length > 0) {
      return { ok: true, groups, tier, endpoint: cleanBase };
    }
    if (!summaryRes.ok && summaryRes.error) {
      lastError = summaryRes.error;
    }
  }

  return { ok: false, authError: sawAuthError, error: lastError };
}

export async function fetchRemoteAccountQuota({
  credentialText,
  expectedEmail = '',
  fetcher = fetch,
  now = () => Date.now(),
  endpoints = DEFAULT_CLOUDCODE_ENDPOINTS,
  tokenUrl = DEFAULT_OAUTH_TOKEN_URL,
  clientId = '',
  clientSecret = '',
  dataDir = '',
  env = process.env,
  clientVersion = '',
  timeoutMs = 15000
} = {}) {
  const cred = parseOAuthCredential(credentialText);
  const cleanExpected = normalizeEmail(expectedEmail);
  if (cleanExpected && cred.email && cred.email !== cleanExpected) {
    return {
      ok: false,
      authError: true,
      mismatch: true,
      error: `凭据归属 ${cred.email}，与目标账号 ${cleanExpected} 不一致`
    };
  }
  if (!cred.accessToken && !cred.refreshToken) {
    return { ok: false, authError: true, error: '未读取到有效 OAuth 凭据，请重新登录该账号' };
  }

  const nowMs = now();
  const resolvedClient = resolveOAuthClientConfig({
    clientId: clientId || cred.clientId,
    clientSecret: clientSecret || cred.clientSecret,
    ...(dataDir ? { dataDir } : {}),
    env,
    unified: cred.unified
  });

  let accessToken = cred.accessToken;
  let tokenFresh = Boolean(accessToken && (!Number.isFinite(cred.expiryMs) || cred.expiryMs > nowMs + 60_000));
  let refreshedOnce = false;

  if (!tokenFresh && cred.refreshToken) {
    const refreshed = await exchangeRefreshToken({
      refreshToken: cred.refreshToken,
      fetcher,
      tokenUrl,
      clientId: resolvedClient.clientId,
      clientSecret: resolvedClient.clientSecret,
      dataDir,
      env,
      unified: cred.unified,
      timeoutMs,
      now
    });
    if (!refreshed.ok) return refreshed;
    accessToken = refreshed.accessToken;
    refreshedOnce = true;
  }

  const accountTrack = cred.unified
    ? (cred.authMethod === 'business' ? 'business' : 'consumer')
    : '';

  let queryRes = await queryQuotaWithAccessToken({
    accessToken,
    fetcher,
    endpoints,
    timeoutMs,
    nowMs,
    clientVersion,
    accountTrack
  });

  if (!queryRes.ok && queryRes.status === 401 && !refreshedOnce && cred.refreshToken) {
    const refreshed = await exchangeRefreshToken({
      refreshToken: cred.refreshToken,
      fetcher,
      tokenUrl,
      clientId: resolvedClient.clientId,
      clientSecret: resolvedClient.clientSecret,
      dataDir,
      env,
      unified: cred.unified,
      timeoutMs,
      now
    });
    if (!refreshed.ok) return refreshed;
    queryRes = await queryQuotaWithAccessToken({
      accessToken: refreshed.accessToken,
      fetcher,
      endpoints,
      timeoutMs,
      nowMs: now(),
      clientVersion,
      accountTrack
    });
  }

  if (!queryRes.ok) return queryRes;
  return {
    ok: true,
    groups: queryRes.groups,
    tier: queryRes.tier,
    endpoint: queryRes.endpoint,
    syncedAtMs: now()
  };
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

export function readAccountsFile(dataDir = join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-powertools')) {
  const filePath = join(dataDir, 'accounts.json');
  if (!existsSync(filePath)) return null;
  try {
    const parsed = JSON.parse(readFileSync(filePath, 'utf8'));
    if (parsed && typeof parsed === 'object' && Array.isArray(parsed.accounts)) return parsed;
  } catch {}
  return null;
}

export function applyRemoteQuotasToAccountsFile(dataDir, updates = [], { now = () => Date.now() } = {}) {
  const filePath = join(dataDir, 'accounts.json');
  const state = readAccountsFile(dataDir);
  if (!state) return { updatedAccounts: 0, state: null };
  const ts = now();
  let updatedAccounts = 0;

  for (const item of Array.isArray(updates) ? updates : []) {
    if (!item || typeof item.accountId !== 'string') continue;
    const target = state.accounts.find(a => a && a.id === item.accountId);
    if (!target) continue;
    if (!Array.isArray(item.groups) || !item.groups.length) continue;
    target.groups = item.groups;
    target.syncedAtMs = Number.isFinite(item.syncedAtMs) ? item.syncedAtMs : ts;
    if (item.tier && typeof item.tier === 'object' && (item.tier.id || item.tier.name)) {
      target.tier = mergeRemoteTier(target.tier, item.tier);
    }
    updatedAccounts++;
  }

  if (updatedAccounts > 0) {
    mkdirSync(dataDir, { recursive: true });
    writeFileSync(`${filePath}.tmp`, JSON.stringify(state, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
    renameSync(`${filePath}.tmp`, filePath);
  }
  return { updatedAccounts, state };
}

export async function refreshAccountsRemoteQuotas({
  dataDir = join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-powertools'),
  readCredential = id => readSavedAccountCredential(id),
  fetcher = fetch,
  accountId = '',
  includeActive = false,
  now = () => Date.now(),
  staggerMs = 200,
  endpoints = DEFAULT_CLOUDCODE_ENDPOINTS,
  tokenUrl = DEFAULT_OAUTH_TOKEN_URL,
  clientId = '',
  clientSecret = '',
  env = process.env,
  clientVersion = '',
  timeoutMs = 15000
} = {}) {
  const state = readAccountsFile(dataDir);
  if (!state) {
    return { ok: true, checked: 0, refreshed: 0, failed: 0, skipped: 0, errors: [] };
  }
  const allAccounts = state.accounts || [];
  const activeId = state.activeId || '';

  let targets;
  if (accountId) {
    targets = allAccounts.filter(a => a && a.id === accountId);
    if (!targets.length) throw new Error('账号不存在');
  } else {
    targets = allAccounts.filter(a => a && !a.disabled && a.hasCredential !== false && !a.quarantined && (includeActive || a.id !== activeId));
  }

  const updates = [];
  const errors = [];
  let refreshed = 0;
  let skipped = 0;

  for (let i = 0; i < targets.length; i++) {
    const acct = targets[i];
    if (!accountId && acct.disabled) { skipped++; continue; }
    if (acct.id === activeId && !includeActive) { skipped++; continue; }
    if (acct.quarantined) {
      errors.push({ accountId: acct.id, email: acct.email, authError: true, error: '该账号凭据已隔离，请重新登录' });
      continue;
    }
    if (i > 0 && staggerMs > 0) await wait(staggerMs);

    const rawRes = readCredential(acct.id);
    if (!rawRes?.ok || !rawRes.exists || !rawRes.text) {
      errors.push({
        accountId: acct.id,
        email: acct.email,
        authError: true,
        error: rawRes?.error || '未找到该账号的本地凭据，请重新登录'
      });
      continue;
    }

    const res = await fetchRemoteAccountQuota({
      credentialText: rawRes.text,
      expectedEmail: acct.email,
      fetcher,
      now,
      endpoints,
      tokenUrl,
      clientId,
      clientSecret,
      dataDir,
      env,
      clientVersion,
      timeoutMs
    });

    if (res.ok && Array.isArray(res.groups) && res.groups.length > 0) {
      updates.push({
        accountId: acct.id,
        groups: res.groups,
        syncedAtMs: res.syncedAtMs || now(),
        ...(res.tier ? { tier: res.tier } : {})
      });
      refreshed++;
    } else {
      errors.push({
        accountId: acct.id,
        email: acct.email,
        authError: Boolean(res.authError),
        error: res.error || '刷新额度失败'
      });
    }
  }

  if (updates.length > 0) {
    applyRemoteQuotasToAccountsFile(dataDir, updates, { now });
  }

  return {
    ok: errors.length === 0 || refreshed > 0,
    checked: targets.length,
    refreshed,
    failed: errors.length,
    skipped,
    errors
  };
}

async function fetchGoogleUserInfo({ accessToken, fetcher = fetch, userInfoUrl = DEFAULT_USERINFO_URL, timeoutMs = 15000 } = {}) {
  let res;
  try {
    res = await fetcher(userInfoUrl, {
      method: 'GET',
      headers: { Authorization: `Bearer ${accessToken}` },
      timeoutMs,
      signal: typeof AbortSignal?.timeout === 'function' ? AbortSignal.timeout(timeoutMs) : undefined
    });
  } catch (err) {
    return { ok: false, error: err?.message || '获取账号用户信息网络超时' };
  }
  let data = null;
  try { data = JSON.parse(await res.text()); } catch {}
  if (!res.ok) {
    return { ok: false, error: data?.error?.message || `获取账号用户信息失败 (HTTP ${res.status})` };
  }
  const email = normalizeEmail(data?.email);
  if (!email) {
    return { ok: false, error: '未能从 Google 用户信息中解析出邮箱地址' };
  }
  const name = typeof data?.name === 'string' && data.name.trim()
    ? data.name.trim()
    : (typeof data?.given_name === 'string' ? data.given_name.trim() : '');
  const avatar = typeof data?.picture === 'string' ? data.picture.trim() : '';
  return { ok: true, email, name, avatar };
}

export async function importAccountFromRefreshToken({
  refreshTokenInput,
  alias = '',
  dataDir = join(homedir(), '.gemini', 'antigravity', 'plugin_data', 'agy-powertools'),
  writeCredential = (id, payload) => writeSavedAccountCredential(id, payload),
  fetcher = fetch,
  now = () => Date.now(),
  endpoints = DEFAULT_CLOUDCODE_ENDPOINTS,
  tokenUrl = DEFAULT_OAUTH_TOKEN_URL,
  userInfoUrl = DEFAULT_USERINFO_URL,
  clientId = '',
  clientSecret = '',
  env = process.env,
  clientVersion = '',
  timeoutMs = 15000,
  wrapGoKeyringBase64 = process.platform !== 'win32'
} = {}) {
  const parsed = parseImportRefreshTokenInput(refreshTokenInput);
  const cleanRefresh = String(parsed.refreshToken || '').trim();
  if (!cleanRefresh) {
    return { ok: false, error: '请输入有效的 Refresh Token' };
  }

  const explicitId = String(clientId || parsed.clientId || '').trim();
  const explicitSecret = String(clientSecret || parsed.clientSecret || '').trim();
  const preferUnified = parsed.unified === true;
  const order = preferUnified ? [true, false] : [false, true];

  let exchanged = null;
  let usedUnified = preferUnified;
  let lastError = '令牌校验失败';

  for (let i = 0; i < order.length; i++) {
    const tryUnified = order[i];
    const cfg = resolveOAuthClientConfig({
      clientId: explicitId,
      clientSecret: explicitSecret,
      ...(dataDir ? { dataDir } : {}),
      env,
      unified: tryUnified
    });
    if (!cfg.clientId || !cfg.clientSecret) {
      if (i === 0) {
        lastError = '缺少本机 OAuth 客户端配置（oauth-client.json），无法验证 Refresh Token';
      }
      continue;
    }
    // Avoid retrying with identical client credentials when unified config falls back to legacy
    if (i > 0) {
      const prevCfg = resolveOAuthClientConfig({
        clientId: explicitId,
        clientSecret: explicitSecret,
        ...(dataDir ? { dataDir } : {}),
        env,
        unified: order[i - 1]
      });
      if (prevCfg.clientId === cfg.clientId && prevCfg.clientSecret === cfg.clientSecret) {
        continue;
      }
    }
    const res = await exchangeRefreshToken({
      refreshToken: cleanRefresh,
      fetcher,
      tokenUrl,
      clientId: cfg.clientId,
      clientSecret: cfg.clientSecret,
      dataDir,
      env,
      unified: tryUnified,
      timeoutMs,
      now
    });
    if (res.ok) {
      exchanged = res;
      usedUnified = tryUnified;
      break;
    }
    lastError = res.error || lastError;
    if (!res.clientMismatch) {
      break;
    }
  }

  if (!exchanged?.ok) {
    return { ok: false, error: lastError };
  }

  const userRes = await fetchGoogleUserInfo({
    accessToken: exchanged.accessToken,
    fetcher,
    userInfoUrl,
    timeoutMs
  });
  if (!userRes.ok) {
    return { ok: false, error: userRes.error };
  }

  const email = userRes.email;
  if (parsed.email && parsed.email !== email) {
    return { ok: false, error: `令牌归属邮箱 ${email} 与凭据中的 ${parsed.email} 不一致` };
  }

  const authMethod = parsed.authMethod === 'business' ? 'business' : 'consumer';
  const accountTrack = usedUnified ? authMethod : '';
  const quotaRes = await queryQuotaWithAccessToken({
    accessToken: exchanged.accessToken,
    fetcher,
    endpoints,
    timeoutMs,
    nowMs: now(),
    clientVersion,
    accountTrack
  });

  const filePath = join(dataDir, 'accounts.json');
  let state;
  if (existsSync(filePath)) {
    state = readAccountsFile(dataDir);
    if (!state) {
      return { ok: false, error: 'accounts.json 格式异常，已取消写入以保护本地账号数据' };
    }
  } else {
    state = { version: 1, activeId: '', lastAutoSwitchAtMs: 0, accounts: [] };
  }

  const existing = state.accounts.find(a => a && normalizeEmail(a.email) === email) || null;
  const accountId = existing?.id || `acct-${randomUUID().slice(0, 8)}`;
  const { payloadText, credHash, refreshHash } = buildAntigravityKeyringPayload({
    accessToken: exchanged.accessToken,
    refreshToken: cleanRefresh,
    expiryMs: exchanged.expiryMs,
    email,
    unified: usedUnified,
    authMethod,
    wrapGoKeyringBase64
  });

  const writeRes = await Promise.resolve(writeCredential(accountId, payloadText));
  if (!writeRes?.ok) {
    return { ok: false, error: writeRes?.error || '写入系统凭据库失败' };
  }

  const cleanAlias = String(alias || '').trim().slice(0, 40);
  const ts = now();
  const nextGroups = quotaRes.ok && Array.isArray(quotaRes.groups) && quotaRes.groups.length > 0
    ? quotaRes.groups
    : (Array.isArray(existing?.groups) ? existing.groups : []);
  const nextTier = quotaRes.ok && quotaRes.tier
    ? mergeRemoteTier(existing?.tier, quotaRes.tier)
    : (existing?.tier || null);

  if (existing) {
    existing.email = email;
    if (userRes.name) existing.name = userRes.name;
    if (userRes.avatar) existing.avatar = userRes.avatar;
    if (cleanAlias) existing.alias = cleanAlias;
    existing.hasCredential = true;
    existing.disabled = false;
    existing.quarantined = false;
    delete existing.invalidCredHash;
    delete existing.invalidRefreshHash;
    existing.credHash = credHash;
    existing.refreshHash = refreshHash;
    if (nextTier) existing.tier = nextTier;
    if (nextGroups.length) existing.groups = nextGroups;
    existing.syncedAtMs = ts;
  } else {
    state.accounts.push({
      id: accountId,
      email,
      name: userRes.name || email.split('@')[0] || '',
      avatar: userRes.avatar || '',
      alias: cleanAlias,
      tier: nextTier,
      groups: nextGroups,
      availableModels: [],
      hasCredential: true,
      disabled: false,
      credHash,
      refreshHash,
      addedAtMs: ts,
      lastUsedAtMs: 0,
      syncedAtMs: ts,
      source: 'imported'
    });
  }

  mkdirSync(dataDir, { recursive: true });
  writeFileSync(`${filePath}.tmp`, JSON.stringify(state, null, 2) + '\n', { encoding: 'utf8', mode: 0o600 });
  renameSync(`${filePath}.tmp`, filePath);

  return {
    ok: true,
    updated: Boolean(existing),
    quotaSynced: Boolean(quotaRes.ok && nextGroups.length > 0),
    quotaWarning: quotaRes.ok ? '' : (quotaRes.error || ''),
    account: {
      id: accountId,
      email,
      name: userRes.name || existing?.name || '',
      alias: cleanAlias || existing?.alias || '',
      unified: usedUnified
    }
  };
}
