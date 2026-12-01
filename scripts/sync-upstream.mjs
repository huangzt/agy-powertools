#!/usr/bin/env node
// Sync fork with upstream WhiteBr1ck/agy-powertools, run tests, install to Antigravity, and push to origin.

import { execFileSync, spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

const repoRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const args = new Set(process.argv.slice(2));
const checkOnly = args.has('--check');
const noPush = args.has('--no-push');
const noInstall = args.has('--no-install');
const skipTest = args.has('--skip-test');

function readProjectUpstreamUrl() {
  try {
    const project = JSON.parse(readFileSync(resolve(repoRoot, 'project.json'), 'utf8'));
    if (typeof project.githubUrl === 'string' && project.githubUrl.startsWith('https://github.com/')) {
      return project.githubUrl.replace(/\/+$/, '') + '.git';
    }
  } catch {}
  return 'https://github.com/WhiteBr1ck/agy-powertools.git';
}

function readLocalVersion() {
  try {
    return JSON.parse(readFileSync(resolve(repoRoot, 'package.json'), 'utf8')).version || 'unknown';
  } catch {
    return 'unknown';
  }
}

function git(gitArgs, { capture = true, allowFail = false } = {}) {
  const res = spawnSync('git', gitArgs, {
    cwd: repoRoot,
    encoding: 'utf8',
    stdio: capture ? ['ignore', 'pipe', 'pipe'] : 'inherit'
  });
  if (res.status !== 0 && !allowFail) {
    const detail = String(res.stderr || res.stdout || '').trim();
    throw new Error(`git ${gitArgs.join(' ')} 失败${detail ? `:\n${detail}` : ''}`);
  }
  return res;
}

function runNpm(scriptName) {
  const npmCmd = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const res = spawnSync(npmCmd, ['run', scriptName], {
    cwd: repoRoot,
    stdio: 'inherit'
  });
  if (res.status !== 0) {
    throw new Error(`npm run ${scriptName} 执行失败 (退出码 ${res.status})`);
  }
}

function ensureUpstreamRemote() {
  const remotes = git(['remote']).stdout.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
  const expectedUrl = readProjectUpstreamUrl();
  if (!remotes.includes('upstream')) {
    console.log(`添加上游远程仓库 upstream -> ${expectedUrl}`);
    git(['remote', 'add', 'upstream', expectedUrl]);
  }
  return expectedUrl;
}

function main() {
  const branch = git(['rev-parse', '--abbrev-ref', 'HEAD']).stdout.trim();
  const localVersion = readLocalVersion();
  const upstreamUrl = ensureUpstreamRemote();

  console.log(`当前分支: ${branch} (本地版本 v${localVersion})`);
  console.log(`正在拉取上游更新: ${upstreamUrl} ...`);
  git(['fetch', 'upstream', '--tags']);

  let upstreamVersion = 'unknown';
  try {
    const pkgRaw = git(['show', 'upstream/main:package.json']).stdout;
    upstreamVersion = JSON.parse(pkgRaw).version || 'unknown';
  } catch {}

  const incoming = git(['log', '--oneline', 'HEAD..upstream/main']).stdout.trim();
  const incomingLines = incoming ? incoming.split(/\r?\n/).filter(Boolean) : [];
  const unpushed = git(['log', '--oneline', `origin/${branch}..HEAD`], { allowFail: true }).stdout.trim();
  const hasUnpushed = Boolean(unpushed);

  if (!incomingLines.length) {
    console.log(`✅ 上游已是最新（当前 v${localVersion}，上游 v${upstreamVersion}），无需合并。`);
    if (checkOnly) return;
    if (!hasUnpushed && !args.has('--force-install')) return;
    if (hasUnpushed) {
      console.log('检测到本地有尚未完成安装/推送的提交，继续执行测试、安装与推送...');
    }
  } else {
    console.log(`\n📦 发现上游更新：v${localVersion} -> v${upstreamVersion}（共 ${incomingLines.length} 个新提交）`);
    for (const line of incomingLines.slice(0, 15)) {
      console.log(`  - ${line}`);
    }
    if (incomingLines.length > 15) {
      console.log(`  ... 另有 ${incomingLines.length - 15} 个提交`);
    }

    if (checkOnly) return;

    const dirty = git(['status', '--porcelain']).stdout.trim();
    if (dirty) {
      throw new Error('当前工作区有未提交修改，请先提交或暂存后再同步上游。');
    }

    console.log(`\n🔀 正在将 upstream/main 合并到 ${branch}...`);
    const mergeRes = git(['merge', '--no-edit', 'upstream/main'], { capture: true, allowFail: true });
    if (mergeRes.status !== 0) {
      const conflicts = git(['diff', '--name-only', '--diff-filter=U'], { allowFail: true }).stdout.trim();
      console.error('\n⚠️  合并上游时出现冲突，已暂停推送与安装：');
      if (conflicts) {
        for (const file of conflicts.split(/\r?\n/).filter(Boolean)) {
          console.error(`  - ${file}`);
        }
      }
      console.error('\n请先解决冲突并完成 commit，然后运行：npm test && npm run install:local');
      process.exitCode = 2;
      return;
    }

    console.log(`✅ 合并完成（当前版本 v${readLocalVersion()}）。`);
  }

  const mergedVersion = readLocalVersion();

  if (!skipTest) {
    console.log('\n🧪 运行自动化测试校验...');
    try {
      runNpm('test');
    } catch (firstErr) {
      console.warn('\n⚠️  首次测试出现失败，自动重试一次以排除偶发环境抖动...');
      runNpm('test');
    }
  }

  if (!noInstall) {
    console.log('\n📲 正在安装更新到本地 Antigravity...');
    runNpm('install:local');
  }

  if (!noPush) {
    console.log(`\n🚀 正在推送 ${branch} 到你的远程 origin...`);
    git(['push', 'origin', branch], { capture: false });
  }

  console.log(`\n🎉 同步完成！当前版本 v${mergedVersion}，已就绪。`);
}

try {
  main();
} catch (error) {
  console.error(`\n❌ 同步失败：${error.message}`);
  process.exitCode = 1;
}
