#!/usr/bin/env node
/* Repo agent CLI for ezurinho/workink-bypass.
 *
 * Runs the shared agent loop on the real repo checks and real safe actions.
 * No LLM, no network, no visible windows.
 *
 *   node tools/agent-cli.mjs run [--dry-run] [--json]
 *   node tools/agent-cli.mjs status [--json]
 *   node tools/agent-cli.mjs reset-memory
 */
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  buildProject,
  computeSums,
  extractCoreBlock,
  readCore,
  sha256,
  toLf,
  SCRIPT_NAME,
} from './build.mjs';

const require = createRequire(import.meta.url);
const core = require('../src/agent.js');

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MEMORY_DIR = '.agent';
const MEMORY_FILE = '.agent/memory.json';
const CORE_FILE = 'src/agent.js';
const TEST_FILE = 'workink-bypass.test.js';
const README_FILE = 'README.md';
const CHANGELOG_FILE = 'CHANGELOG.md';
const SUMS_FILE = 'SHA256SUMS.txt';
const RESEARCH_DIR = 'docs/research';
const RESEARCH_INDEX = 'docs/research/README.md';
const CI_WORKFLOW = '.github/workflows/check.yml';
const CI_WORKFLOW_CONTENT = [
  'name: Check',
  '',
  'on:',
  '  push:',
  '  pull_request:',
  '',
  'permissions:',
  '  contents: read',
  '',
  'jobs:',
  '  check:',
  '    runs-on: ubuntu-latest',
  '    steps:',
  '      - uses: actions/checkout@v4',
  '      - uses: actions/setup-node@v4',
  '        with:',
  '          node-version: 22',
  '      - run: npm run check',
  '',
].join('\n');
const SCRIPT_RAW_URL = 'https://raw.githubusercontent.com/ezurinho/workink-bypass/main/' + SCRIPT_NAME;
const GIT_REPO_URL = 'git+https://github.com/ezurinho/workink-bypass.git';
const PACKAGE_REQUIRED_SCRIPTS = {
  build: 'node tools/build.mjs',
  check: 'node --check workink-bypass.user.js && node tools/build.mjs --check && node --test',
  test: 'node --test',
  agent: 'node tools/agent-cli.mjs run',
};
const CANONICAL_MATCHES = [
  '*://work.ink/*',
  '*://*.work.ink/*',
  '*://workink.click/*',
  '*://*.workink.click/*',
  '*://workink.net/*',
  '*://*.workink.net/*',
  '*://workink.me/*',
  '*://*.workink.me/*',
  '*://*/direct/?*',
];

const LICENSE_TEXT = [
  'MIT License',
  '',
  'Copyright (c) 2026 ezurinho',
  '',
  'Permission is hereby granted, free of charge, to any person obtaining a copy',
  'of this software and associated documentation files (the "Software"), to deal',
  'in the Software without restriction, including without limitation the rights',
  'to use, copy, modify, merge, publish, distribute, sublicense, and/or sell',
  'copies of the Software, and to permit persons to whom the Software is',
  'furnished to do so, subject to the following conditions:',
  '',
  'The above copyright notice and this permission notice shall be included in all',
  'copies or substantial portions of the Software.',
  '',
  'THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR',
  'IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,',
  'FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE',
  'AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER',
  'LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,',
  'OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE',
  'SOFTWARE.',
  '',
].join('\n');

const SPANISH_PATTERN =
  /[áéíóúüñ¿¡]|\b(los|las|para|pero|tambien|desde|hasta|cuando|donde|porque|sobre|entre|esto|esta|este|del|que|como|muy|hay|fue|estan|una|uno|unos|unas)\b/i;

const ACTION_DESCRIPTIONS = {
  sync_version: 'sync version strings to package.json.',
  rebuild_userscript: 'rebuild the userscript agent core and checksums.',
  refresh_checksums: 'refresh SHA256SUMS.txt.',
  fix_docs: 'fix README and CHANGELOG docs.',
  fix_readme_truth: 'sync README hosts, keys, shortcuts and defaults with code.',
  fix_package_manifest: 'repair package.json fields and scripts.',
  fix_license: 'restore the MIT LICENSE file.',
  fix_userscript_header: 'fix userscript header metadata, update URLs and match rules.',
  add_ci_workflow: 'add the CI check workflow.',
  write_round_notes: 'write round notes for this version.',
  update_research_index: 'update the research docs index.',
  fix_agent_docs: 'document every agent action in README.',
  fix_files_list: 'sync the README Files list.',
  sync_agent_section: 'sync the README Repo agent section with the CLI text.',
  repair_agent_memory: 'repair the agent memory file.',
  compact_agent_memory: 'compact agent memory and fix counts.',
  prune_agent_memory: 'prune memory contexts older than 90 days.',
};

const REPO_AGENT_SECTION = [
  '## Repo agent',
  '',
  'This repo has its own small agent. No LLM and no chat: it runs a fixed loop with rules and a memory file.',
  '',
  '1. **OBSERVE** — reads real repo signals: version strings, package manifest, license, build freshness, syntax, checksums, `node --test` results, docs, round notes, the research docs index, the README Files list, the README agent actions list, the README agent section, userscript header and panel line, CI workflow, memory health, memory context age and deps. Syntax checks run in process and the test result is cached by a file fingerprint, so repeat cycles are fast; empty test runs are not cached and run again next cycle.',
  '2. **DECIDE** — turns failed checks into ranked actions. Each action scores `base * (0.25 + 0.75 * rate)`. The learned rate blends the kind rate, the context rate and a recency-weighted rate that reacts faster to new results. The context weight grows with context confidence and fades when that context has not run for a while, so a new or stale context leans on the kind rate first. Once a context has 4 tries, its recent results also count more. A failure streak lowers the score by 15% for each failure in a row (capped at 4) until a success resets it, and that caution fades with age on the same clock as the rate decay. A win streak of 4 or more adds a small momentum bonus (5% per extra win, capped at 15%) that fades with age and resets on a failure. Rates that have not run for a while decay back toward 0.5, so old results lose weight. When the top action is blocked or cooling down, the next best action is explored.',
  '3. **ACT** — runs the best safe action: sync versions, rebuild the userscript, refresh checksums, fix docs, fix README truth, repair package.json, restore the license, fix the userscript header, write round notes, add the CI check workflow, update the research docs index, document agent actions in README, sync the README Files list, sync the README Repo agent section, repair memory, compact memory or prune stale memory contexts. After a successful action the agent verifies the matching real check and only records a win when that check passes. A dry run and blocked actions are skipped.',
  '4. **LEARN** — saves every outcome in `.agent/memory.json`. A win raises the action rate. A failure streak and a win streak are tracked per action and context and reset on the opposite result. An action that fails twice for the same context is blocked with its last error and cooled down for 30 minutes (doubling up to 24 hours) before a retry. If an action says ok but its check still fails, the cycle records a loss with the check detail. Contexts that have not run for 90 days and their old history entries are pruned by `prune_agent_memory`. `status` shows the recent hit rate over the last 20 outcomes, win streaks (current and best), confidence, context weight, trend and last failure per action and context. A memory health check keeps stats, contexts, blocked entries and history consistent.',
  '',
  '### Actions',
  '',
  '- `sync_version` — sync version strings to package.json.',
  '- `rebuild_userscript` — rebuild the userscript agent core and checksums.',
  '- `refresh_checksums` — refresh SHA256SUMS.txt.',
  '- `fix_docs` — fix README and CHANGELOG docs.',
  '- `fix_readme_truth` — sync README hosts, keys, shortcuts and defaults with code.',
  '- `fix_package_manifest` — repair package.json fields and scripts.',
  '- `fix_license` — restore the MIT LICENSE file.',
  '- `fix_userscript_header` — fix userscript header metadata, update URLs and match rules.',
  '- `write_round_notes` — write round notes for this version.',
  '- `add_ci_workflow` — add the CI check workflow.',
  '- `update_research_index` — update the research docs index.',
  '- `fix_agent_docs` — document every agent action in README.',
  '- `fix_files_list` — sync the README Files list.',
  '- `sync_agent_section` — sync the README Repo agent section with the CLI text.',
  '- `repair_agent_memory` — repair the agent memory file.',
  '- `compact_agent_memory` — compact agent memory and fix counts.',
  '- `prune_agent_memory` — prune memory contexts older than 90 days.',
  '',
  '```bash',
  'node tools/agent-cli.mjs run             # one cycle: observe, decide, act, learn',
  'node tools/agent-cli.mjs run --dry-run   # show the decision, change nothing',
  'node tools/agent-cli.mjs run --json      # machine-readable report',
  'node tools/agent-cli.mjs status          # hit rate, confidence, win streaks, contexts, blocked list',
  'node tools/agent-cli.mjs reset-memory    # archive memory and start fresh',
  '```',
  '',
  'Memory file: `.agent/memory.json`. The userscript keeps its own copy of the same schema in localStorage (`wi-bypass-agent-memory`) for the settings panel line and exposes `window.WorkinkBypassAgent` in the page.',
  '',
  'Report line (same format everywhere):',
  '',
  '```text',
  'agent: Sync version strings · hit rate 100% (1/1) · 0 blocked',
  '```',
].join('\n');

/* ------------------------------------------------------------------ *
 *  File helpers
 * ------------------------------------------------------------------ */

function readTextOr(rel, fallback) {
  try {
    return toLf(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
  } catch (err) {
    return fallback;
  }
}

function readText(rel) {
  return readTextOr(rel, '');
}

function writeIfChanged(rel, next) {
  const file = path.join(ROOT, rel);
  const current = fs.existsSync(file) ? toLf(fs.readFileSync(file, 'utf8')) : null;
  if (current === next) return false;
  fs.writeFileSync(file, next);
  return true;
}

function loadMemoryFile() {
  const file = path.join(ROOT, MEMORY_FILE);
  if (!fs.existsSync(file)) return null;
  try {
    return JSON.parse(toLf(fs.readFileSync(file, 'utf8')));
  } catch (err) {
    return null;
  }
}

function saveMemory(memory) {
  const dir = path.join(ROOT, MEMORY_DIR);
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(ROOT, MEMORY_FILE);
  const tmp = path.join(dir, 'memory.' + process.pid + '.' + Date.now() + '.tmp');
  fs.writeFileSync(tmp, JSON.stringify(memory, null, 2) + '\n');
  try {
    fs.renameSync(tmp, file);
  } catch (err) {
    try {
      fs.unlinkSync(file);
    } catch (ignored) {}
    fs.renameSync(tmp, file);
  }
}

function runNode(args, timeout = 60000) {
  const env = Object.assign({}, process.env, { NO_COLOR: '1', FORCE_COLOR: '0' });
  delete env.NODE_TEST_CONTEXT;
  delete env.NODE_TEST_IPC;
  return spawnSync(process.execPath, args, {
    cwd: ROOT,
    encoding: 'utf8',
    timeout,
    windowsHide: true,
    shell: false,
    env,
  });
}

function escapeRegExp(text) {
  return String(text).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function joinIssues(issues) {
  const list = Array.isArray(issues) ? issues : [];
  if (list.length <= 3) return list.join('; ');
  return list.slice(0, 3).join('; ') + ' (+' + (list.length - 3) + ' more)';
}

function todayUtc() {
  return new Date().toISOString().slice(0, 10);
}

/* ------------------------------------------------------------------ *
 *  Parsing helpers
 * ------------------------------------------------------------------ */

function parseDefaultConfig(scriptSource) {
  const out = {};
  const block = /const DEFAULT_CONFIG = \{([\s\S]*?)\n\s*\};/.exec(toLf(scriptSource));
  if (!block) return out;
  block[1].split('\n').forEach((line) => {
    const m = /^\s*([A-Za-z0-9_]+)\s*:\s*(true|false|-?\d+(?:\.\d+)?)\s*,/.exec(line);
    if (!m) return;
    out[m[1]] = m[2] === 'true' ? true : m[2] === 'false' ? false : Number(m[2]);
  });
  return out;
}

function readVersions(scriptSource, readme, changelog) {
  const out = { package: '', header: '', constant: '', readme: '', changelog: '' };
  try {
    const pkg = JSON.parse(readText('package.json'));
    out.package = typeof pkg.version === 'string' ? pkg.version : '';
  } catch (err) {}
  const headerMatch = /\/\/\s*@version\s+(\S+)/.exec(scriptSource.slice(0, 1200));
  out.header = headerMatch ? headerMatch[1] : '';
  const constMatch = /const SCRIPT_VERSION = '([^']+)';/.exec(scriptSource);
  out.constant = constMatch ? constMatch[1] : '';
  const readmeMatch = /Current version:\s*([0-9]+\.[0-9]+\.[0-9]+[^\s*)]*)/i.exec(readme);
  out.readme = readmeMatch ? readmeMatch[1] : '';
  const changelogMatch = /^##\s+(\d+\.\d+\.\d+)/m.exec(changelog);
  out.changelog = changelogMatch ? changelogMatch[1] : '';
  return out;
}

function insertReadmeVersion(readme, version) {
  const text = toLf(readme);
  const m = /^(#[^\n]*\n\n[^\n]+(?:\n[^\n#][^\n]*)*\n)/.exec(text);
  if (m) return text.slice(0, m[0].length) + '\nCurrent version: ' + version + '\n' + text.slice(m[0].length);
  return text.replace(/^(# [^\n]*\n)/, '$1\nCurrent version: ' + version + '\n');
}

function ensureChangelogVersion(changelog, version, date) {
  const text = toLf(changelog);
  if (new RegExp('^##\\s+' + escapeRegExp(version) + '(\\s|$)', 'm').test(text)) return text;
  const section = '## ' + version + ' — ' + date + '\n\n### Changed\n- Version bump.\n\n';
  if (/^# Changelog\n\n/.test(text)) return text.replace(/^# Changelog\n\n/, '# Changelog\n\n' + section);
  return '# Changelog\n\n' + section + text;
}

function syncReadmeDefaults(readme, defaultConfig) {
  let text = toLf(readme);
  Object.keys(defaultConfig).forEach((key) => {
    const expected = defaultConfig[key];
    const lineRe = new RegExp('^(\\s*' + escapeRegExp(key) + ':\\s*)([^,\\n]+)(,.*)$', 'm');
    const m = lineRe.exec(text);
    if (!m) return;
    const raw = m[2].trim();
    let actual;
    if (raw === 'true') actual = true;
    else if (raw === 'false') actual = false;
    else actual = Number(raw);
    if (actual === expected) return;
    text = text.replace(lineRe, (full, pre, value, post) => pre + String(expected) + post);
  });
  return text;
}

/* ------------------------------------------------------------------ *
 *  Real checks
 * ------------------------------------------------------------------ */

function checkVersionConsistency(versions) {
  const places = ['package', 'header', 'constant', 'readme', 'changelog'];
  const consistent = Boolean(versions.package) && places.every((key) => versions[key] === versions.package);
  if (consistent) {
    return {
      name: 'version_consistency',
      ok: true,
      detail: 'package.json, userscript header, SCRIPT_VERSION, README and CHANGELOG all say ' + versions.package,
    };
  }
  return {
    name: 'version_consistency',
    ok: false,
    detail:
      'package.json ' +
      (versions.package || '?') +
      ', header ' +
      (versions.header || '?') +
      ', SCRIPT_VERSION ' +
      (versions.constant || '?') +
      ', README ' +
      (versions.readme || '?') +
      ', CHANGELOG ' +
      (versions.changelog || '?'),
  };
}

function checkBuildFreshness(scriptSource) {
  let coreSource = '';
  try {
    coreSource = readCore(ROOT);
  } catch (err) {
    return { name: 'build_freshness', ok: false, detail: 'src/agent.js is missing' };
  }
  const block = extractCoreBlock(scriptSource);
  if (!block.found) {
    return { name: 'build_freshness', ok: false, detail: 'agent core block is missing from ' + SCRIPT_NAME };
  }
  const expected = coreSource.replace(/\n+$/, '');
  if (block.body === expected) {
    return {
      name: 'build_freshness',
      ok: true,
      detail: 'embedded agent core matches src/agent.js (' + sha256(expected).slice(0, 12) + ')',
    };
  }
  return {
    name: 'build_freshness',
    ok: false,
    detail:
      'embedded agent core is stale (userscript ' +
      sha256(block.body).slice(0, 12) +
      ', src/agent.js ' +
      sha256(expected).slice(0, 12) +
      ')',
  };
}

function checkSyntax(rel) {
  const full = path.join(ROOT, rel);
  if (!fs.existsSync(full)) return { ok: false, detail: rel + ' is missing' };
  const source = toLf(fs.readFileSync(full, 'utf8'));
  try {
    new vm.Script(source, { filename: rel });
    return { ok: true, detail: rel + ' syntax is ok' };
  } catch (err) {
    const text = String(err && err.message ? err.message : err)
      .split('\n')
      .slice(0, 2)
      .join(' ')
      .slice(0, 200);
    return { ok: false, detail: rel + ': ' + (text || 'syntax check failed') };
  }
}

function checkChecksums() {
  const sumsPath = path.join(ROOT, SUMS_FILE);
  if (!fs.existsSync(sumsPath)) return { name: 'checksums', ok: false, detail: SUMS_FILE + ' is missing' };
  const lines = toLf(fs.readFileSync(sumsPath, 'utf8'))
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (!lines.length) return { name: 'checksums', ok: false, detail: SUMS_FILE + ' is empty' };
  const issues = [];
  let sawScript = false;
  lines.forEach((line) => {
    const m = /^([0-9a-f]{64})\s+\*?(.+)$/.exec(line);
    if (!m) {
      issues.push('bad line "' + line.slice(0, 40) + '"');
      return;
    }
    const file = m[2].trim();
    if (file === SCRIPT_NAME) sawScript = true;
    const full = path.join(ROOT, file);
    if (!fs.existsSync(full)) {
      issues.push(file + ' is missing');
      return;
    }
    const actual = sha256(toLf(fs.readFileSync(full, 'utf8')));
    if (actual !== m[1]) issues.push(file + ' hash does not match');
  });
  if (!sawScript) issues.push(SUMS_FILE + ' does not list ' + SCRIPT_NAME);
  return {
    name: 'checksums',
    ok: issues.length === 0,
    detail: issues.length ? joinIssues(issues) : lines.length + ' checksum(s) match',
  };
}

function checkDocsReadme(readme, version, defaultConfig) {
  const text = toLf(readme);
  const issues = [];
  const sections = ['## Install', '## What it does', '## How it works', '## Settings', '## Tests', '## Repo agent', '## Files', '## Notes'];
  sections.forEach((heading) => {
    if (!new RegExp('^' + escapeRegExp(heading) + '\\s*$', 'm').test(text)) issues.push('missing section ' + heading);
  });
  if (!version || !new RegExp('Current version:\\s*' + escapeRegExp(version) + '(\\s|$)').test(text)) {
    issues.push('missing "Current version: ' + (version || '?') + '"');
  }
  Object.keys(defaultConfig).forEach((key) => {
    if (!new RegExp('^\\s*' + escapeRegExp(key) + ':', 'm').test(text)) issues.push('missing config key ' + key);
  });
  [
    'node tools/agent-cli.mjs run',
    'node tools/agent-cli.mjs status',
    'node tools/agent-cli.mjs reset-memory',
    '.agent/memory.json',
    'hit rate',
  ].forEach((needle) => {
    if (!text.includes(needle)) issues.push('missing agent doc "' + needle + '"');
  });
  return {
    name: 'docs_readme',
    ok: issues.length === 0,
    detail: issues.length ? joinIssues(issues) : 'README sections, settings and agent docs are complete',
  };
}

function checkDocsChangelog(changelog, version) {
  const text = toLf(changelog);
  const top = /^##\s+(\d+\.\d+\.\d+)/m.exec(text);
  const topVersion = top ? top[1] : '';
  const rest = top ? text.slice(top.index + top[0].length) : '';
  const next = rest.search(/\n##\s+/);
  const body = next >= 0 ? rest.slice(0, next) : rest;
  const hasBullet = /^\s*-\s+\S/m.test(body);
  if (topVersion !== version) {
    return {
      name: 'docs_changelog',
      ok: false,
      detail: 'top CHANGELOG entry is ' + (topVersion || 'missing') + ', expected ' + version,
    };
  }
  if (!hasBullet) return { name: 'docs_changelog', ok: false, detail: 'CHANGELOG entry ' + version + ' has no notes' };
  return { name: 'docs_changelog', ok: true, detail: 'CHANGELOG top entry is ' + version + ' with notes' };
}

function checkReadmeTruth(readme, defaultConfig, scriptSource) {
  const text = toLf(readme);
  const script = toLf(scriptSource);
  const issues = [];

  const header = script.slice(0, 1200);
  const hosts = [];
  const matchRe = /\/\/\s*@match\s+(\S+)/g;
  let mm;
  while ((mm = matchRe.exec(header))) {
    const hm = /^\*:\/\/([^/]+)\//.exec(mm[1]);
    if (!hm) continue;
    const host = hm[1];
    let label = '';
    if (host === '*') label = mm[1].replace(/^\*:\/\/\*/, '').replace(/\*$/, '');
    else if (host.startsWith('*.')) label = host.slice(2);
    else label = host;
    if (label && !hosts.includes(label)) hosts.push(label);
  }
  hosts.forEach((host) => {
    if (!text.includes(host)) issues.push('README does not mention host ' + host);
  });

  const domIds = new Set();
  const idRe = /\.id\s*=\s*['"]([^'"]+)['"]/g;
  let im;
  while ((im = idRe.exec(script))) domIds.add(im[1]);
  const keys = [];
  const keyRe = /['"](wi-bypass-[a-z0-9-]+)['"]/g;
  let km;
  while ((km = keyRe.exec(script))) {
    if (domIds.has(km[1])) continue;
    if (!keys.includes(km[1])) keys.push(km[1]);
  }
  keys.forEach((key) => {
    if (!text.includes(key)) issues.push('README does not mention storage key ' + key);
  });

  ['Alt+Shift+B', 'Alt+Shift+G', 'Esc'].forEach((shortcut) => {
    if (!text.includes(shortcut)) issues.push('README does not mention shortcut ' + shortcut);
  });

  Object.keys(defaultConfig).forEach((key) => {
    const lineRe = new RegExp('^\\s*' + escapeRegExp(key) + ':\\s*([^,\\n]+)', 'm');
    const m = lineRe.exec(text);
    if (!m) return;
    const raw = m[1].trim();
    let actual;
    if (raw === 'true') actual = true;
    else if (raw === 'false') actual = false;
    else actual = Number(raw);
    if (actual !== defaultConfig[key]) {
      issues.push('README default for ' + key + ' is ' + raw + ', code has ' + JSON.stringify(defaultConfig[key]));
    }
  });

  return {
    name: 'readme_truth',
    ok: issues.length === 0,
    detail: issues.length ? joinIssues(issues) : 'README matches hosts, storage keys, shortcuts and defaults in code',
  };
}

function checkEnglish(files) {
  const hits = [];
  files.forEach((file) => {
    const lines = toLf(file.text).split('\n');
    for (let i = 0; i < lines.length; i += 1) {
      const m = SPANISH_PATTERN.exec(lines[i]);
      if (m) {
        hits.push(file.name + ':' + (i + 1) + ' "' + m[0] + '"');
        break;
      }
    }
  });
  return hits.length
    ? { name: 'english_check', ok: false, detail: 'possible Spanish leftovers: ' + joinIssues(hits) }
    : { name: 'english_check', ok: true, detail: 'docs and userscript are in English' };
}

function memoryIssues(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return ['memory file is not an object'];
  const issues = [];
  if (raw.version !== core.MEMORY_VERSION) issues.push('memory version is ' + raw.version);
  if (!raw.stats || typeof raw.stats !== 'object' || Array.isArray(raw.stats)) issues.push('memory has no stats object');
  if (!Array.isArray(raw.blocked)) issues.push('memory has no blocked list');
  if (!Array.isArray(raw.history)) issues.push('memory has no history list');
  if (raw.contexts !== undefined && (!raw.contexts || typeof raw.contexts !== 'object' || Array.isArray(raw.contexts))) {
    issues.push('memory contexts is not an object');
  }
  if (raw.cycles !== undefined && !Number.isFinite(Number(raw.cycles))) issues.push('memory cycles is not a number');
  if (
    raw.last_observation !== undefined &&
    (!raw.last_observation || typeof raw.last_observation !== 'object' || Array.isArray(raw.last_observation))
  ) {
    issues.push('memory last_observation is not an object');
  }
  if (raw.last_tests !== undefined && (!raw.last_tests || typeof raw.last_tests !== 'object' || typeof raw.last_tests.fingerprint !== 'string')) {
    issues.push('memory last_tests is not valid');
  }
  return issues;
}

function checkMemoryFile() {
  const file = path.join(ROOT, MEMORY_FILE);
  if (!fs.existsSync(file)) return { name: 'memory_valid', ok: true, detail: 'memory file will be created on first run' };
  let raw;
  try {
    raw = JSON.parse(toLf(fs.readFileSync(file, 'utf8')));
  } catch (err) {
    return { name: 'memory_valid', ok: false, detail: 'memory file is not valid JSON' };
  }
  const issues = memoryIssues(raw);
  if (issues.length) return { name: 'memory_valid', ok: false, detail: issues[0] };
  return {
    name: 'memory_valid',
    ok: true,
    detail:
      'memory file is valid (' +
      raw.history.length +
      ' history entries, ' +
      raw.blocked.length +
      ' blocked, ' +
      (Number(raw.cycles) || 0) +
      ' cycles)',
  };
}

function isNonNegInt(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && Math.floor(value) === value;
}

function memoryHealthIssues(raw) {
  const issues = [];
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return ['memory is not a JSON object'];
  const stats = raw.stats && typeof raw.stats === 'object' && !Array.isArray(raw.stats) ? raw.stats : {};
  Object.keys(stats).forEach((kind) => {
    const stat = stats[kind];
    if (!stat || typeof stat !== 'object' || Array.isArray(stat)) {
      issues.push('stats.' + kind + ' is not an object');
      return;
    }
    if (!isNonNegInt(stat.wins) || !isNonNegInt(stat.losses)) {
      issues.push('stats.' + kind + ' has invalid win/loss counts');
      return;
    }
    if (!isNonNegInt(stat.tries) || stat.tries !== stat.wins + stat.losses) {
      issues.push('stats.' + kind + ' tries does not match wins+losses');
    }
    if (stat.wins + stat.losses === 0) issues.push('stats.' + kind + ' has no outcomes');
  });
  if (raw.contexts !== undefined) {
    if (!raw.contexts || typeof raw.contexts !== 'object' || Array.isArray(raw.contexts)) {
      issues.push('contexts is not an object');
    } else {
      Object.keys(raw.contexts).forEach((kind) => {
        const map = raw.contexts[kind];
        if (!map || typeof map !== 'object' || Array.isArray(map)) {
          issues.push('contexts.' + kind + ' is not an object');
          return;
        }
        if (!Object.prototype.hasOwnProperty.call(stats, kind)) issues.push('contexts for unknown kind ' + kind);
        Object.keys(map).forEach((context) => {
          const stat = map[context];
          if (!stat || typeof stat !== 'object' || Array.isArray(stat)) {
            issues.push('contexts.' + kind + '.' + context + ' is not an object');
            return;
          }
          if (!isNonNegInt(stat.wins) || !isNonNegInt(stat.losses)) {
            issues.push('contexts.' + kind + '.' + context + ' has invalid win/loss counts');
            return;
          }
          if (!isNonNegInt(stat.tries) || stat.tries !== stat.wins + stat.losses) {
            issues.push('contexts.' + kind + '.' + context + ' tries does not match wins+losses');
          }
          if (stat.wins + stat.losses === 0) issues.push('contexts.' + kind + '.' + context + ' has no outcomes');
        });
      });
    }
  }
  const blocked = Array.isArray(raw.blocked) ? raw.blocked : [];
  const seen = {};
  blocked.forEach((entry, index) => {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      issues.push('blocked[' + index + '] is not an object');
      return;
    }
    if (typeof entry.kind !== 'string' || !entry.kind) {
      issues.push('blocked[' + index + '] has no kind');
      return;
    }
    if (!isNonNegInt(entry.failures) || entry.failures < 2) {
      issues.push('blocked[' + index + '] has fewer than 2 failures');
    }
    const key = entry.kind + '|' + String(entry.context || '');
    if (seen[key]) issues.push('blocked has a duplicate for ' + entry.kind + ' [' + String(entry.context || '') + ']');
    seen[key] = true;
  });
  const history = Array.isArray(raw.history) ? raw.history : [];
  if (history.length > core.HISTORY_LIMIT) issues.push('history has more than ' + core.HISTORY_LIMIT + ' entries');
  history.forEach((item, index) => {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      issues.push('history[' + index + '] is not an object');
      return;
    }
    if (typeof item.kind !== 'string' || !item.kind) issues.push('history[' + index + '] has no kind');
    if (typeof item.ok !== 'boolean') issues.push('history[' + index + '] has no ok flag');
  });
  if (raw.cycles !== undefined && !isNonNegInt(raw.cycles)) issues.push('cycles is not a non-negative integer');
  if (raw.last_tests !== undefined) {
    const lastTests = raw.last_tests;
    if (
      !lastTests ||
      typeof lastTests !== 'object' ||
      Array.isArray(lastTests) ||
      typeof lastTests.fingerprint !== 'string' ||
      !lastTests.result ||
      typeof lastTests.result !== 'object' ||
      Array.isArray(lastTests.result)
    ) {
      issues.push('last_tests is not valid');
    }
  }
  if (
    raw.last_observation !== undefined &&
    (!raw.last_observation || typeof raw.last_observation !== 'object' || Array.isArray(raw.last_observation))
  ) {
    issues.push('last_observation is not an object');
  }
  return issues;
}

function checkMemoryHealth() {
  const file = path.join(ROOT, MEMORY_FILE);
  if (!fs.existsSync(file)) return { name: 'memory_health', ok: true, detail: 'memory file will be created on first run' };
  let raw;
  try {
    raw = JSON.parse(toLf(fs.readFileSync(file, 'utf8')));
  } catch (err) {
    return { name: 'memory_health', ok: false, detail: 'memory file is not valid JSON' };
  }
  const issues = memoryHealthIssues(raw);
  if (issues.length) return { name: 'memory_health', ok: false, detail: joinIssues(issues) };
  const stats = raw.stats && typeof raw.stats === 'object' ? raw.stats : {};
  let contextEntries = 0;
  if (raw.contexts && typeof raw.contexts === 'object') {
    Object.keys(raw.contexts).forEach((kind) => {
      const map = raw.contexts[kind];
      if (map && typeof map === 'object') contextEntries += Object.keys(map).length;
    });
  }
  const history = Array.isArray(raw.history) ? raw.history : [];
  return {
    name: 'memory_health',
    ok: true,
    detail:
      'memory is consistent (' +
      Object.keys(stats).length +
      ' stats, ' +
      contextEntries +
      ' context entries, ' +
      history.length +
      ' history entries)',
  };
}

function checkMemoryContextAge() {
  const file = path.join(ROOT, MEMORY_FILE);
  if (!fs.existsSync(file)) return { name: 'memory_context_age', ok: true, detail: 'memory file will be created on first run' };
  let raw;
  try {
    raw = JSON.parse(toLf(fs.readFileSync(file, 'utf8')));
  } catch (err) {
    return { name: 'memory_context_age', ok: false, detail: 'memory file is not valid JSON' };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { name: 'memory_context_age', ok: false, detail: 'memory is not a JSON object' };
  }
  const mem = core.normalizeMemory(raw);
  const now = new Date().toISOString();
  const stale = [];
  let total = 0;
  Object.keys(mem.contexts || {}).forEach((kind) => {
    const map = mem.contexts[kind];
    Object.keys(map || {}).forEach((context) => {
      total += 1;
      const stat = map[context];
      if (core.isContextStale(stat, now, core.CONTEXT_MAX_AGE_MS)) {
        stale.push(kind + ' [' + context + '] last ' + stat.last);
      }
    });
  });
  if (stale.length) {
    return { name: 'memory_context_age', ok: false, detail: 'stale memory contexts: ' + joinIssues(stale) };
  }
  return { name: 'memory_context_age', ok: true, detail: 'memory contexts are fresh (' + total + ' entries)' };
}

function parseUserscriptHeader(scriptSource) {
  const text = toLf(scriptSource);
  const start = text.indexOf('// ==UserScript==');
  const end = text.indexOf('// ==/UserScript==');
  if (start < 0 || end < 0 || end <= start) return null;
  const lines = text.slice(start, end).split('\n');
  const meta = {};
  const matches = [];
  lines.forEach((line) => {
    const m = /^\/\/\s*@([A-Za-z-]+)(?:\s+(.*))?$/.exec(line.trim());
    if (!m) return;
    const key = m[1];
    const value = (m[2] || '').trim();
    if (key === 'match') {
      if (value && !matches.includes(value)) matches.push(value);
      return;
    }
    if (!(key in meta)) meta[key] = value;
  });
  return { meta, matches };
}

function checkUserscriptHeader(scriptSource) {
  const header = parseUserscriptHeader(scriptSource);
  if (!header) return { name: 'userscript_header', ok: false, detail: 'userscript header block is missing' };
  const issues = [];
  ['name', 'namespace', 'version', 'description', 'author', 'run-at', 'grant', 'downloadURL', 'updateURL'].forEach((key) => {
    if (!header.meta[key]) issues.push('missing @' + key);
  });
  if (header.meta.downloadURL && header.meta.downloadURL !== SCRIPT_RAW_URL) {
    issues.push('@downloadURL does not point to ' + SCRIPT_RAW_URL);
  }
  if (header.meta.updateURL && header.meta.updateURL !== SCRIPT_RAW_URL) {
    issues.push('@updateURL does not point to ' + SCRIPT_RAW_URL);
  }
  if (!header.matches.length) issues.push('missing @match rules');
  CANONICAL_MATCHES.forEach((rule) => {
    if (!header.matches.includes(rule)) issues.push('missing @match ' + rule);
  });
  return {
    name: 'userscript_header',
    ok: issues.length === 0,
    detail: issues.length
      ? joinIssues(issues)
      : 'userscript header has all metadata, update URLs and ' + header.matches.length + ' @match rules',
  };
}

function roundNotesFile(version) {
  return 'docs/research/round-' + (version || '0.0.0') + '.md';
}

function compareVersions(a, b) {
  const pa = String(a || '').split('.').map(Number);
  const pb = String(b || '').split('.').map(Number);
  for (let i = 0; i < 3; i += 1) {
    const diff = (pa[i] || 0) - (pb[i] || 0);
    if (diff !== 0) return diff;
  }
  return 0;
}

function versionFromRoundFile(name) {
  const m = /^round-(\d+\.\d+\.\d+)\.md$/.exec(name);
  return m ? m[1] : '';
}

function listRoundNoteFiles() {
  let names = [];
  try {
    names = fs.readdirSync(path.join(ROOT, RESEARCH_DIR));
  } catch (err) {
    return [];
  }
  return names.filter((name) => versionFromRoundFile(name));
}

function roundNoteDate(rel) {
  const m = /^#\s+Round\s+\d+\.\d+\.\d+\s+—\s+(\d{4}-\d{2}-\d{2})/m.exec(readText(rel));
  return m ? m[1] : '';
}

function checkDocsRoundNotes(version) {
  const rel = roundNotesFile(version);
  const file = path.join(ROOT, rel);
  if (!fs.existsSync(file)) return { name: 'docs_round_notes', ok: false, detail: rel + ' is missing' };
  const text = toLf(fs.readFileSync(file, 'utf8'));
  const issues = [];
  if (!version || !new RegExp('^#\\s+Round\\s+' + escapeRegExp(version) + '(\\s|$)', 'm').test(text)) {
    issues.push('missing "# Round ' + (version || '?') + '" heading');
  }
  if (!/^##\s+Changes\s*$/m.test(text)) issues.push('missing "## Changes" section');
  if (!/^##\s+Learning\s*$/m.test(text)) issues.push('missing "## Learning" section');
  if (!/^##\s+Agent\s*$/m.test(text)) issues.push('missing "## Agent" section');
  if (version && !text.includes(version)) issues.push('missing version ' + version);
  return {
    name: 'docs_round_notes',
    ok: issues.length === 0,
    detail: issues.length ? joinIssues(issues) : rel + ' has round ' + version + ' notes',
  };
}

function checkDocsIndex(version) {
  const file = path.join(ROOT, RESEARCH_INDEX);
  if (!fs.existsSync(file)) return { name: 'docs_index', ok: false, detail: RESEARCH_INDEX + ' is missing' };
  const text = toLf(fs.readFileSync(file, 'utf8'));
  const issues = [];
  if (!/^#\s+Round notes\s*$/m.test(text)) issues.push('missing "# Round notes" heading');
  const currentName = version ? 'round-' + version + '.md' : '';
  const files = listRoundNoteFiles().sort((a, b) => compareVersions(versionFromRoundFile(a), versionFromRoundFile(b)));
  files.forEach((name) => {
    if (name === currentName) return;
    if (!text.includes('](' + name + ')')) issues.push('missing link to ' + name);
  });
  if (currentName && !text.includes('](' + currentName + ')')) issues.push('missing link to ' + currentName);
  const linkRe = /\]\((round-\d+\.\d+\.\d+\.md)\)/g;
  const seen = new Set();
  let m;
  while ((m = linkRe.exec(text))) {
    if (seen.has(m[1])) continue;
    seen.add(m[1]);
    if (!fs.existsSync(path.join(ROOT, RESEARCH_DIR, m[1]))) issues.push('link points to missing ' + m[1]);
  }
  if (!files.length) issues.push('no round notes found');
  return {
    name: 'docs_index',
    ok: issues.length === 0,
    detail: issues.length ? joinIssues(issues) : RESEARCH_INDEX + ' lists ' + files.length + ' round note(s)',
  };
}

function parseFilesSection(readme) {
  const text = toLf(readme);
  const heading = /^##\s+Files\s*$/m.exec(text);
  if (!heading) return { found: false, entries: [], start: -1, end: -1 };
  const start = heading.index;
  const rest = text.slice(start + heading[0].length);
  const next = rest.search(/\n##\s+/);
  const end = next >= 0 ? start + heading[0].length + next : text.length;
  const body = text.slice(start + heading[0].length, end);
  const entries = [];
  body.split('\n').forEach((line) => {
    const m = /^\s*-\s+`([^`]+)`\s*[—–:-]\s*(.+?)\s*$/.exec(line);
    if (m) entries.push({ path: m[1], description: m[2] });
  });
  return { found: true, entries, start, end };
}

function requiredRepoFiles(version) {
  const fixed = [
    SCRIPT_NAME,
    TEST_FILE,
    CORE_FILE,
    'tools/agent-cli.mjs',
    'tools/build.mjs',
    CI_WORKFLOW,
    MEMORY_FILE,
    RESEARCH_INDEX,
    roundNotesFile(version),
    'package.json',
    SUMS_FILE,
    CHANGELOG_FILE,
    'LICENSE',
  ];
  return fixed.filter((rel) => fs.existsSync(path.join(ROOT, rel)));
}

function defaultFileDescription(rel) {
  const known = {
    [SCRIPT_NAME]: 'the userscript (includes the built agent core).',
    [TEST_FILE]: 'Node tests for the helpers, the agent and the CLI.',
    [CORE_FILE]: 'pure repo agent core (OBSERVE, DECIDE, ACT, LEARN).',
    'tools/agent-cli.mjs': 'Node CLI for the repo agent.',
    'tools/build.mjs': 'builds the agent block in the userscript and `SHA256SUMS.txt`.',
    [CI_WORKFLOW]: 'runs `npm run check` on push and pull requests.',
    [MEMORY_FILE]: 'repo agent memory.',
    [RESEARCH_INDEX]: 'index of round notes.',
    'package.json': 'version, scripts and build metadata.',
    [SUMS_FILE]: 'checksum of `' + SCRIPT_NAME + '`.',
    [CHANGELOG_FILE]: 'release notes.',
    LICENSE: 'MIT.',
  };
  if (known[rel]) return known[rel];
  if (/^docs\/research\/round-\d+\.\d+\.\d+\.md$/.test(rel)) {
    return 'round notes for this version, written by the repo agent.';
  }
  return 'repo file.';
}

function checkDocsFilesList(version) {
  const parsed = parseFilesSection(readText(README_FILE));
  if (!parsed.found) return { name: 'docs_files_list', ok: false, detail: 'README is missing the ## Files section' };
  const issues = [];
  const byPath = {};
  parsed.entries.forEach((entry) => {
    byPath[entry.path] = entry.description;
  });
  const required = requiredRepoFiles(version);
  required.forEach((rel) => {
    if (!Object.prototype.hasOwnProperty.call(byPath, rel)) issues.push('missing file entry ' + rel);
    else if (!byPath[rel]) issues.push('empty description for ' + rel);
  });
  parsed.entries.forEach((entry) => {
    if (!fs.existsSync(path.join(ROOT, entry.path))) issues.push('entry points to missing file ' + entry.path);
  });
  return {
    name: 'docs_files_list',
    ok: issues.length === 0,
    detail: issues.length ? joinIssues(issues) : 'README Files section lists ' + required.length + ' files',
  };
}

function readmeRepoAgentSection(text) {
  const source = toLf(text);
  const startMatch = /^## Repo agent\s*$/m.exec(source);
  if (!startMatch) return null;
  const afterStart = startMatch.index + startMatch[0].length;
  const rest = source.slice(afterStart);
  const next = /\n##\s+/.exec(rest);
  const end = next ? afterStart + next.index : source.length;
  return { start: startMatch.index, end, text: source.slice(startMatch.index, end) };
}

function actionKinds() {
  const source = toLf(readText('tools/agent-cli.mjs'));
  const start = source.indexOf('const actions = {');
  if (start < 0) return [];
  const block = source.slice(start);
  const end = block.indexOf('\n};');
  const body = end >= 0 ? block.slice(0, end) : block;
  const kinds = [];
  const re = /^  ([a-z][a-z0-9_]*)\(candidate, options = \{\}\) \{/gm;
  let match;
  while ((match = re.exec(body))) kinds.push(match[1]);
  return kinds;
}

function parseAgentActions(text) {
  const section = readmeRepoAgentSection(text);
  if (!section) return { section: null, found: false, entries: {}, headingIndex: -1, blockEnd: -1 };
  const heading = /^### Actions\s*$/m.exec(section.text);
  if (!heading) return { section, found: false, entries: {}, headingIndex: -1, blockEnd: -1 };
  const headingEnd = heading.index + heading[0].length;
  const afterHeading = section.text.slice(headingEnd);
  const stop = /\n(?=###\s+|```)/.exec(afterHeading);
  const blockEnd = stop ? headingEnd + stop.index + 1 : section.text.length;
  const block = section.text.slice(headingEnd, blockEnd);
  const entries = {};
  block.split('\n').forEach((line) => {
    const match = /^\s*-\s+`([a-z][a-z0-9_]*)`\s+—\s+(.+?)\s*$/.exec(line);
    if (match) entries[match[1]] = match[2];
  });
  return { section, found: true, entries, headingIndex: heading.index, blockEnd };
}

function checkDocsAgentActions(readme) {
  const kinds = actionKinds();
  if (!kinds.length) {
    return { name: 'docs_agent_actions', ok: false, detail: 'no agent actions found in tools/agent-cli.mjs' };
  }
  const parsed = parseAgentActions(readme);
  if (!parsed.section) return { name: 'docs_agent_actions', ok: false, detail: 'README is missing the ## Repo agent section' };
  if (!parsed.found) {
    return { name: 'docs_agent_actions', ok: false, detail: 'README is missing the ### Actions list under Repo agent' };
  }
  const issues = [];
  kinds.forEach((kind) => {
    if (!parsed.entries[kind]) issues.push('missing action ' + kind);
  });
  return {
    name: 'docs_agent_actions',
    ok: issues.length === 0,
    detail: issues.length ? joinIssues(issues) : 'README lists all ' + kinds.length + ' agent actions',
  };
}

function checkDocsAgentSection(readme) {
  const text = toLf(readme);
  const section = readmeRepoAgentSection(text);
  if (!section) return { name: 'docs_agent_section', ok: false, detail: 'README is missing the ## Repo agent section' };
  const actual = section.text.trim();
  const expected = REPO_AGENT_SECTION.trim();
  if (actual === expected) {
    return { name: 'docs_agent_section', ok: true, detail: 'README Repo agent section matches the CLI section text' };
  }
  const actualLines = actual.split('\n');
  const expectedLines = expected.split('\n');
  let line = 0;
  while (line < actualLines.length && line < expectedLines.length && actualLines[line] === expectedLines[line]) line += 1;
  const actualLine = actualLines[line];
  const expectedLine = expectedLines[line];
  let detail;
  if (actualLine === undefined) {
    detail = 'README Repo agent section is missing line ' + (line + 1);
  } else if (expectedLine === undefined) {
    detail = 'README Repo agent section has extra line ' + (line + 1) + ': "' + actualLine.slice(0, 60) + '"';
  } else {
    detail = 'README Repo agent section differs at line ' + (line + 1) + ': "' + actualLine.slice(0, 60) + '"';
  }
  return { name: 'docs_agent_section', ok: false, detail: detail };
}

function checkLicenseFile() {
  const file = path.join(ROOT, 'LICENSE');
  if (!fs.existsSync(file)) return { name: 'license_file', ok: false, detail: 'LICENSE is missing' };
  const text = toLf(fs.readFileSync(file, 'utf8'));
  const issues = [];
  if (!/^MIT License\s*$/m.test(text)) issues.push('LICENSE is not MIT');
  if (!/Copyright \(c\) \d{4} ezurinho/.test(text)) issues.push('LICENSE has no ezurinho copyright line');
  if (!/Permission is hereby granted, free of charge/.test(text)) issues.push('LICENSE is missing the MIT permission notice');
  if (!/THE SOFTWARE IS PROVIDED "AS IS"/.test(text)) issues.push('LICENSE is missing the MIT warranty notice');
  return {
    name: 'license_file',
    ok: issues.length === 0,
    detail: issues.length ? joinIssues(issues) : 'LICENSE is MIT with ezurinho copyright',
  };
}

function checkPackageManifest() {
  let pkg;
  try {
    pkg = JSON.parse(readText('package.json'));
  } catch (err) {
    return { name: 'package_manifest', ok: false, detail: 'package.json is not valid JSON' };
  }
  if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) {
    return { name: 'package_manifest', ok: false, detail: 'package.json is not a JSON object' };
  }
  const issues = [];
  if (pkg.name !== 'workink-bypass') issues.push('name is not workink-bypass');
  if (!/^\d+\.\d+\.\d+$/.test(String(pkg.version || ''))) issues.push('version is not semver');
  if (pkg.private !== true) issues.push('private is not true');
  if (typeof pkg.description !== 'string' || !pkg.description.trim()) issues.push('missing description');
  if (pkg.license !== 'MIT') issues.push('license is not MIT');
  if (pkg.author !== 'ezurinho') issues.push('author is not ezurinho');
  const repoUrl =
    pkg.repository && typeof pkg.repository === 'object' && !Array.isArray(pkg.repository) ? pkg.repository.url : '';
  if (repoUrl !== GIT_REPO_URL) issues.push('repository url is not ' + GIT_REPO_URL);
  const nodeEngine =
    pkg.engines && typeof pkg.engines === 'object' && !Array.isArray(pkg.engines) ? pkg.engines.node : '';
  if (typeof nodeEngine !== 'string' || !nodeEngine.trim()) issues.push('missing engines.node');
  const scripts = pkg.scripts && typeof pkg.scripts === 'object' && !Array.isArray(pkg.scripts) ? pkg.scripts : {};
  Object.keys(PACKAGE_REQUIRED_SCRIPTS).forEach((name) => {
    const want = PACKAGE_REQUIRED_SCRIPTS[name];
    const got = typeof scripts[name] === 'string' ? scripts[name] : '';
    if (!got.includes(want)) issues.push('script ' + name + ' does not run ' + want);
  });
  ['workink-bypass.user.js', 'workink-bypass.test.js', 'src/agent.js', 'tools/agent-cli.mjs', 'tools/build.mjs'].forEach(
    (rel) => {
      if (!fs.existsSync(path.join(ROOT, rel))) issues.push('missing file ' + rel);
    }
  );
  return {
    name: 'package_manifest',
    ok: issues.length === 0,
    detail: issues.length ? joinIssues(issues) : 'package.json has name, version, scripts and metadata',
  };
}

function checkCiWorkflow() {
  const dir = path.join(ROOT, '.github', 'workflows');
  let names = [];
  try {
    names = fs.readdirSync(dir).filter((name) => /\.ya?ml$/i.test(name)).sort();
  } catch (err) {
    names = [];
  }
  if (!names.length) return { name: 'ci_workflow', ok: false, detail: 'no workflow files' };
  const issues = [];
  let good = '';
  names.forEach((name) => {
    const text = toLf(fs.readFileSync(path.join(dir, name), 'utf8'));
    const hasCheckout = /actions\/checkout@/.test(text);
    const hasNode = /actions\/setup-node@/.test(text);
    const runsCheck = /npm run check|node --test/.test(text);
    if (hasCheckout && hasNode && runsCheck) good = name;
    else issues.push(name + ' does not run npm run check');
  });
  if (good) return { name: 'ci_workflow', ok: true, detail: 'workflow ' + good + ' runs npm run check' };
  return { name: 'ci_workflow', ok: false, detail: joinIssues(issues) };
}

function checkPanelAgentLine(scriptSource) {
  const script = toLf(scriptSource);
  const issues = [];
  if (!script.includes('class="agent-line">agent:')) issues.push('missing agent line in the settings panel');
  if (!script.includes('window.WorkinkBypassAgentRuntime = localAgent')) {
    issues.push('missing WorkinkBypassAgentRuntime export');
  }
  if (!/\.agent\s*\{[\s\S]*?background:\s*linear-gradient/.test(script)) {
    issues.push('missing light agent card style');
  }
  return {
    name: 'panel_agent_line',
    ok: issues.length === 0,
    detail: issues.length ? joinIssues(issues) : 'settings panel shows the agent line with the light card and runtime export',
  };
}

function extractChangelogBullets(changelog, version) {
  const text = toLf(changelog);
  const start = new RegExp('^##\\s+' + escapeRegExp(version) + '(?:\\s|$)', 'm').exec(text);
  if (!start) return [];
  const rest = text.slice(start.index + start[0].length);
  const next = rest.search(/\n##\s+/);
  const body = next >= 0 ? rest.slice(0, next) : rest;
  const out = [];
  body.split('\n').forEach((line) => {
    const m = /^\s*-\s+(.+?)\s*$/.exec(line);
    if (m) out.push(m[1]);
  });
  return out;
}

/* ------------------------------------------------------------------ *
 *  Tests, deps and CI
 * ------------------------------------------------------------------ */

let lastTestFailing = [];
let lastTestError = '';

function runTests() {
  lastTestFailing = [];
  lastTestError = '';
  const res = runNode(['--test', '--test-reporter=tap'], 600000);
  const output = String(res.stdout || '') + '\n' + String(res.stderr || '');
  const num = (label) => {
    const m = new RegExp('^# ' + label + ' (\\d+)\\s*$', 'm').exec(output);
    return m ? Number(m[1]) : null;
  };
  const total = num('tests');
  const passed = num('pass');
  const failed = num('fail');
  const skipped = num('skipped');
  const notOk = /^not ok \d+ - (.+)$/gm;
  let m;
  while ((m = notOk.exec(output))) lastTestFailing.push(m[1].trim());
  const okExit = res.status === 0 && !res.error;
  if (res.error) {
    lastTestError = String(res.error.message || res.error);
  } else if (!okExit && !lastTestFailing.length) {
    const line = output
      .split('\n')
      .map((item) => item.trim())
      .find((item) => /error/i.test(item));
    lastTestError = line ? line.slice(0, 200) : 'node --test exited with code ' + res.status;
  }
  const result = {
    total: total === null ? 0 : total,
    passed: passed === null ? 0 : passed,
    failed: failed === null ? (okExit ? 0 : Math.max(1, lastTestFailing.length)) : failed,
    skipped: skipped === null ? 0 : skipped,
    command: 'node --test',
    failed_names: lastTestFailing.slice(0, 5),
  };
  if (!okExit && result.failed === 0) result.failed = 1;
  return result;
}

function testsFingerprint() {
  const files = [
    TEST_FILE,
    SCRIPT_NAME,
    CORE_FILE,
    SUMS_FILE,
    'tools/agent-cli.mjs',
    'tools/build.mjs',
    'package.json',
    README_FILE,
    CHANGELOG_FILE,
  ];
  const parts = [];
  files.forEach((rel) => {
    parts.push(rel);
    try {
      parts.push(fs.readFileSync(path.join(ROOT, rel), 'utf8'));
    } catch (err) {
      parts.push('missing');
    }
  });
  return sha256(parts.join('\n'));
}

function runTestsCached() {
  const fingerprint = testsFingerprint();
  const memory = loadMemoryFile();
  const saved = memory && memory.last_tests;
  if (
    saved &&
    saved.fingerprint === fingerprint &&
    saved.result &&
    typeof saved.result === 'object' &&
    Number(saved.result.total) > 0
  ) {
    const r = saved.result;
    return {
      total: Number(r.total) || 0,
      passed: Number(r.passed) || 0,
      failed: Number(r.failed) || 0,
      skipped: Number(r.skipped) || 0,
      command: 'node --test (cached)',
      failed_names: Array.isArray(r.failed_names) ? r.failed_names.slice(0, 5) : [],
      cached: true,
      fingerprint,
    };
  }
  const result = runTests();
  result.cached = false;
  result.fingerprint = fingerprint;
  return result;
}

function readDeps() {
  let pkg = {};
  try {
    pkg = JSON.parse(readText('package.json'));
  } catch (err) {}
  const deps = Object.assign({}, pkg.dependencies || {}, pkg.devDependencies || {});
  const names = Object.keys(deps);
  let missing = 0;
  let pinned = 0;
  names.forEach((name) => {
    const spec = String(deps[name] || '').trim();
    if (/^\d+\.\d+\.\d+/.test(spec)) pinned += 1;
    if (!fs.existsSync(path.join(ROOT, 'node_modules', name))) missing += 1;
  });
  return { missing, outdated: 0, pinned, total: names.length };
}

function readCi() {
  const dir = path.join(ROOT, '.github', 'workflows');
  let workflows = [];
  try {
    workflows = fs
      .readdirSync(dir)
      .filter((name) => /\.ya?ml$/i.test(name))
      .sort();
  } catch (err) {
    workflows = [];
  }
  if (!workflows.length) return { status: 'unknown', workflows: [], detail: 'no workflow files' };
  if (!fs.existsSync(path.join(ROOT, '.git'))) {
    return { status: 'unknown', workflows, detail: 'workflow files present; not a git checkout' };
  }
  const res = spawnSync(
    'gh',
    ['run', 'list', '--limit', '1', '--json', 'conclusion,status,name,headSha,createdAt'],
    { cwd: ROOT, encoding: 'utf8', timeout: 5000, windowsHide: true, shell: false }
  );
  if (res.status === 0) {
    try {
      const runs = JSON.parse(res.stdout || '[]');
      if (runs.length) {
        const last = runs[0];
        return {
          status: last.conclusion || last.status || 'unknown',
          workflows,
          last: {
            name: last.name || '',
            status: last.status || '',
            conclusion: last.conclusion || '',
            headSha: last.headSha || '',
            createdAt: last.createdAt || '',
          },
          detail: 'last run: ' + (last.name || 'workflow') + ' ' + (last.conclusion || last.status || 'unknown'),
        };
      }
    } catch (err) {}
  }
  return { status: 'unknown', workflows, detail: 'workflow files present; no CI run found' };
}

/* ------------------------------------------------------------------ *
 *  Observe
 * ------------------------------------------------------------------ */

function observe() {
  const scriptSource = readText(SCRIPT_NAME);
  const readme = readText(README_FILE);
  const changelog = readText(CHANGELOG_FILE);
  const coreSource = readText(CORE_FILE);
  const defaultConfig = parseDefaultConfig(scriptSource);
  const versions = readVersions(scriptSource, readme, changelog);
  const tests = runTestsCached();
  const checks = [];

  checks.push(checkVersionConsistency(versions));
  checks.push(checkPackageManifest());
  checks.push(checkLicenseFile());
  checks.push(checkBuildFreshness(scriptSource));
  checks.push(Object.assign({ name: 'agent_core_syntax' }, checkSyntax(CORE_FILE)));
  checks.push(Object.assign({ name: 'userscript_syntax' }, checkSyntax(SCRIPT_NAME)));
  checks.push(Object.assign({ name: 'tests_syntax' }, checkSyntax(TEST_FILE)));
  checks.push(checkChecksums());
  checks.push({
    name: 'tests_pass',
    ok: tests.total > 0 && tests.failed === 0,
    detail:
      tests.total > 0
        ? tests.passed +
          '/' +
          tests.total +
          ' tests passed' +
          (tests.skipped ? ', ' + tests.skipped + ' skipped' : '') +
          (tests.cached ? ' (cached)' : '')
        : 'no tests ran' + (tests.failed ? ' (failed)' : ''),
  });
  checks.push(checkDocsReadme(readme, versions.package, defaultConfig));
  checks.push(checkDocsChangelog(changelog, versions.package));
  checks.push(checkDocsRoundNotes(versions.package));
  checks.push(checkDocsIndex(versions.package));
  checks.push(checkDocsFilesList(versions.package));
  checks.push(checkDocsAgentActions(readme));
  checks.push(checkDocsAgentSection(readme));
  checks.push(checkReadmeTruth(readme, defaultConfig, scriptSource));
  checks.push(checkUserscriptHeader(scriptSource));
  checks.push(checkCiWorkflow());
  checks.push(checkPanelAgentLine(scriptSource));
  const researchNotes = listRoundNoteFiles().map((name) => ({
    name: RESEARCH_DIR + '/' + name,
    text: readText(RESEARCH_DIR + '/' + name),
  }));
  checks.push(
    checkEnglish(
      [
        { name: README_FILE, text: readme },
        { name: CHANGELOG_FILE, text: changelog },
        { name: SCRIPT_NAME, text: scriptSource },
        { name: CORE_FILE, text: coreSource },
        { name: RESEARCH_INDEX, text: readText(RESEARCH_INDEX) },
      ].concat(researchNotes)
    )
  );
  checks.push(checkMemoryFile());
  checks.push(checkMemoryHealth());
  checks.push(checkMemoryContextAge());

  const errors = [];
  checks.forEach((check) => {
    if (!check.ok) errors.push(check.name + ': ' + check.detail);
  });
  lastTestFailing.slice(0, 5).forEach((name) => errors.push('test failed: ' + name));
  if (lastTestError) errors.push('tests: ' + lastTestError);
  if (tests.cached && tests.failed > 0) {
    (tests.failed_names || []).slice(0, 5).forEach((name) => errors.push('test failed: ' + name));
    errors.push('tests: cached result has ' + tests.failed + ' failure(s)');
  }

  return {
    scope: 'repo',
    version: versions.package || '0.0.0',
    versions: versions,
    tests: tests,
    checks: checks,
    ci: readCi(),
    errors: errors.slice(0, 10),
    deps: readDeps(),
    timestamp: new Date().toISOString(),
  };
}

function verifyAction(candidate) {
  const kind = String((candidate && candidate.kind) || '');
  const scriptSource = readText(SCRIPT_NAME);
  const readme = readText(README_FILE);
  const changelog = readText(CHANGELOG_FILE);
  const versions = readVersions(scriptSource, readme, changelog);
  const defaultConfig = parseDefaultConfig(scriptSource);
  if (kind === 'sync_version') return checkVersionConsistency(versions);
  if (kind === 'rebuild_userscript') {
    const fresh = checkBuildFreshness(scriptSource);
    return fresh.ok ? checkChecksums() : fresh;
  }
  if (kind === 'refresh_checksums') return checkChecksums();
  if (kind === 'fix_docs') {
    const readmeCheck = checkDocsReadme(readme, versions.package, defaultConfig);
    return readmeCheck.ok ? checkDocsChangelog(changelog, versions.package) : readmeCheck;
  }
  if (kind === 'fix_readme_truth') return checkReadmeTruth(readme, defaultConfig, scriptSource);
  if (kind === 'fix_package_manifest') return checkPackageManifest();
  if (kind === 'fix_license') return checkLicenseFile();
  if (kind === 'fix_userscript_header') return checkUserscriptHeader(scriptSource);
  if (kind === 'write_round_notes') return checkDocsRoundNotes(versions.package);
  if (kind === 'add_ci_workflow') return checkCiWorkflow();
  if (kind === 'update_research_index') return checkDocsIndex(versions.package);
  if (kind === 'fix_agent_docs') return checkDocsAgentActions(readme);
  if (kind === 'fix_files_list') return checkDocsFilesList(versions.package);
  if (kind === 'sync_agent_section') return checkDocsAgentSection(readme);
  if (kind === 'repair_agent_memory') return checkMemoryFile();
  if (kind === 'compact_agent_memory') return checkMemoryHealth();
  if (kind === 'prune_agent_memory') return checkMemoryContextAge();
  return null;
}

/* ------------------------------------------------------------------ *
 *  Decide rules
 * ------------------------------------------------------------------ */

function rules(observation) {
  const checks = {};
  ((observation && observation.checks) || []).forEach((check) => {
    if (check && check.name) checks[check.name] = check;
  });
  const out = [];
  const add = (kind, context, title, reason, base, expected) => {
    out.push({ kind, context, title, reason, base, expected });
  };

  if (checks.version_consistency && !checks.version_consistency.ok) {
    add(
      'sync_version',
      'version',
      'Sync version strings to ' + (observation.version || 'package.json'),
      checks.version_consistency.detail,
      0.95,
      'package.json, header, SCRIPT_VERSION, README and CHANGELOG match'
    );
  }

  if (checks.memory_valid && !checks.memory_valid.ok) {
    add(
      'repair_agent_memory',
      MEMORY_FILE,
      'Repair agent memory file',
      checks.memory_valid.detail,
      0.92,
      'memory file is valid JSON with the agent schema'
    );
  }

  if (checks.memory_valid && checks.memory_valid.ok && checks.memory_health && !checks.memory_health.ok) {
    add(
      'compact_agent_memory',
      MEMORY_FILE,
      'Compact agent memory',
      checks.memory_health.detail,
      0.91,
      'memory stats, contexts, blocked and history are consistent'
    );
  }

  if (
    checks.memory_valid &&
    checks.memory_valid.ok &&
    checks.memory_health &&
    checks.memory_health.ok &&
    checks.memory_context_age &&
    !checks.memory_context_age.ok
  ) {
    add(
      'prune_agent_memory',
      MEMORY_FILE,
      'Prune stale memory contexts',
      checks.memory_context_age.detail,
      0.89,
      'memory contexts are fresh'
    );
  }

  const buildBroken =
    (checks.build_freshness && !checks.build_freshness.ok) ||
    (checks.userscript_syntax && !checks.userscript_syntax.ok && checks.agent_core_syntax && checks.agent_core_syntax.ok);
  if (buildBroken) {
    const reason =
      checks.build_freshness && !checks.build_freshness.ok ? checks.build_freshness.detail : checks.userscript_syntax.detail;
    add(
      'rebuild_userscript',
      SCRIPT_NAME,
      'Rebuild userscript agent core',
      reason,
      0.9,
      'embedded agent core matches src/agent.js, syntax is ok and checksums are current'
    );
  }

  if (checks.userscript_header && !checks.userscript_header.ok) {
    add(
      'fix_userscript_header',
      SCRIPT_NAME,
      'Fix userscript header',
      checks.userscript_header.detail,
      0.88,
      'userscript header has all metadata, update URLs and match rules'
    );
  }

  if (checks.checksums && !checks.checksums.ok) {
    add(
      'refresh_checksums',
      SUMS_FILE,
      'Refresh SHA256SUMS.txt',
      checks.checksums.detail,
      0.8,
      'SHA256SUMS.txt matches ' + SCRIPT_NAME
    );
  }

  const docsBroken = (checks.docs_readme && !checks.docs_readme.ok) || (checks.docs_changelog && !checks.docs_changelog.ok);
  if (docsBroken) {
    const parts = [];
    if (checks.docs_readme && !checks.docs_readme.ok) parts.push(checks.docs_readme.detail);
    if (checks.docs_changelog && !checks.docs_changelog.ok) parts.push(checks.docs_changelog.detail);
    add(
      'fix_docs',
      'docs',
      'Fix README and CHANGELOG docs',
      parts.join('; '),
      0.75,
      'README and CHANGELOG docs checks pass'
    );
  }

  if (checks.package_manifest && !checks.package_manifest.ok) {
    add(
      'fix_package_manifest',
      'package.json',
      'Repair package.json manifest',
      checks.package_manifest.detail,
      0.72,
      'package.json has name, version, scripts and metadata'
    );
  }

  if (checks.readme_truth && !checks.readme_truth.ok) {
    add(
      'fix_readme_truth',
      README_FILE,
      'Fix README truth',
      checks.readme_truth.detail,
      0.7,
      'README matches hosts, storage keys, shortcuts and defaults in code'
    );
  }

  if (checks.license_file && !checks.license_file.ok) {
    add(
      'fix_license',
      'LICENSE',
      'Restore MIT license',
      checks.license_file.detail,
      0.69,
      'LICENSE is MIT with ezurinho copyright'
    );
  }

  if (checks.ci_workflow && !checks.ci_workflow.ok) {
    add(
      'add_ci_workflow',
      CI_WORKFLOW,
      'Add CI check workflow',
      checks.ci_workflow.detail,
      0.5,
      'a workflow runs npm run check on push and pull requests'
    );
  }

  if (checks.docs_round_notes && !checks.docs_round_notes.ok) {
    const version = (observation && observation.version) || 'this version';
    add(
      'write_round_notes',
      roundNotesFile(observation && observation.version),
      'Write round notes for ' + version,
      checks.docs_round_notes.detail,
      0.45,
      roundNotesFile(observation && observation.version) + ' has round notes'
    );
  }

  const roundNotesOk = Boolean(checks.docs_round_notes && checks.docs_round_notes.ok);
  if (checks.docs_index && !checks.docs_index.ok && roundNotesOk) {
    add(
      'update_research_index',
      RESEARCH_INDEX,
      'Update research docs index',
      checks.docs_index.detail,
      0.43,
      RESEARCH_INDEX + ' links every round note'
    );
  }

  if (checks.docs_agent_actions && !checks.docs_agent_actions.ok && checks.docs_readme && checks.docs_readme.ok) {
    add(
      'fix_agent_docs',
      README_FILE,
      'Document agent actions in README',
      checks.docs_agent_actions.detail,
      0.42,
      'README Repo agent section lists every agent action'
    );
  }

  if (
    checks.docs_files_list &&
    !checks.docs_files_list.ok &&
    roundNotesOk &&
    checks.docs_index &&
    checks.docs_index.ok
  ) {
    add(
      'fix_files_list',
      README_FILE,
      'Sync README Files list',
      checks.docs_files_list.detail,
      0.41,
      'README Files section lists every repo file'
    );
  }

  if (checks.docs_agent_section && !checks.docs_agent_section.ok) {
    add(
      'sync_agent_section',
      README_FILE,
      'Sync README agent section',
      checks.docs_agent_section.detail,
      0.4,
      'README Repo agent section matches the CLI section text'
    );
  }

  return out;
}

/* ------------------------------------------------------------------ *
 *  Act actions (safe, idempotent, dry-run aware)
 * ------------------------------------------------------------------ */

const actions = {
  sync_version(candidate, options = {}) {
    let pkg = {};
    try {
      pkg = JSON.parse(readText('package.json'));
    } catch (err) {
      return { ok: false, changed: [], detail: 'package.json is not valid JSON' };
    }
    const version = String(pkg.version || '');
    if (!version) return { ok: false, changed: [], detail: 'package.json has no version' };
    const changed = [];

    const script = readText(SCRIPT_NAME);
    let nextScript = script.replace(/(\/\/\s*@version\s+)\S+/, (full, pre) => pre + version);
    if (/const SCRIPT_VERSION = '[^']+';/.test(nextScript)) {
      nextScript = nextScript.replace(/const SCRIPT_VERSION = '[^']+';/, "const SCRIPT_VERSION = '" + version + "';");
    } else {
      nextScript = nextScript.replace(
        /^(\s*)'use strict';\s*$/m,
        (full, indent) => indent + "'use strict';\n\n" + indent + "const SCRIPT_VERSION = '" + version + "';"
      );
    }
    if (nextScript !== script) {
      changed.push(SCRIPT_NAME);
      if (!options.dryRun) writeIfChanged(SCRIPT_NAME, nextScript);
    }

    const readme = readText(README_FILE);
    let nextReadme = readme;
    if (/Current version:\s*[0-9]+\.[0-9]+\.[0-9]+[^\s*)]*/i.test(nextReadme)) {
      nextReadme = nextReadme.replace(/(Current version:\s*)[0-9]+\.[0-9]+\.[0-9]+[^\s*)]*/i, (full, pre) => pre + version);
    } else {
      nextReadme = insertReadmeVersion(nextReadme, version);
    }
    if (nextReadme !== readme) {
      changed.push(README_FILE);
      if (!options.dryRun) writeIfChanged(README_FILE, nextReadme);
    }

    const changelog = readText(CHANGELOG_FILE);
    const nextChangelog = ensureChangelogVersion(changelog, version, todayUtc());
    if (nextChangelog !== changelog) {
      changed.push(CHANGELOG_FILE);
      if (!options.dryRun) writeIfChanged(CHANGELOG_FILE, nextChangelog);
    }

    if (!changed.length) return { ok: true, changed: [], detail: 'version strings already match ' + version };
    return {
      ok: true,
      changed,
      detail: (options.dryRun ? 'dry run: would sync ' : 'synced ') + changed.join(', ') + ' to ' + version,
    };
  },

  rebuild_userscript(candidate, options = {}) {
    try {
      const result = buildProject({ root: ROOT, write: !options.dryRun });
      if (options.dryRun) {
        return {
          ok: true,
          changed: result.changed,
          detail: result.changed.length ? 'dry run: would rebuild ' + result.changed.join(', ') : 'dry run: build is already current',
        };
      }
      const syntax = checkSyntax(SCRIPT_NAME);
      if (!syntax.ok) {
        return { ok: false, changed: result.changed, detail: 'userscript still has a syntax error after rebuild: ' + syntax.detail };
      }
      return {
        ok: true,
        changed: result.changed,
        detail: result.changed.length ? 'rebuilt ' + result.changed.join(', ') : 'build is already current',
      };
    } catch (err) {
      return { ok: false, changed: [], detail: String(err && err.message ? err.message : err) };
    }
  },

  refresh_checksums(candidate, options = {}) {
    const script = readText(SCRIPT_NAME);
    if (!script) return { ok: false, changed: [], detail: SCRIPT_NAME + ' is missing' };
    const next = computeSums(script);
    const current = readTextOr(SUMS_FILE, null);
    if (current === next) return { ok: true, changed: [], detail: SUMS_FILE + ' is already current' };
    if (!options.dryRun) fs.writeFileSync(path.join(ROOT, SUMS_FILE), next);
    return {
      ok: true,
      changed: [SUMS_FILE],
      detail: (options.dryRun ? 'dry run: would refresh ' : 'refreshed ') + SUMS_FILE + ' (' + sha256(script).slice(0, 12) + ')',
    };
  },

  fix_docs(candidate, options = {}) {
    const versions = readVersions(readText(SCRIPT_NAME), readText(README_FILE), readText(CHANGELOG_FILE));
    const version = versions.package;
    const defaultConfig = parseDefaultConfig(readText(SCRIPT_NAME));
    const changed = [];
    const date = todayUtc();

    const readme = readText(README_FILE);
    let nextReadme = readme;
    if (version) {
      if (/Current version:\s*[0-9]+\.[0-9]+\.[0-9]+[^\s*)]*/i.test(nextReadme)) {
        nextReadme = nextReadme.replace(/(Current version:\s*)[0-9]+\.[0-9]+\.[0-9]+[^\s*)]*/i, (full, pre) => pre + version);
      } else {
        nextReadme = insertReadmeVersion(nextReadme, version);
      }
    }
    if (!/^##\s+Repo agent\s*$/m.test(nextReadme)) {
      nextReadme = nextReadme.replace(/\n+$/, '') + '\n\n' + REPO_AGENT_SECTION + '\n';
    }
    if (nextReadme !== readme) {
      changed.push(README_FILE);
      if (!options.dryRun) writeIfChanged(README_FILE, nextReadme);
    }

    const changelog = readText(CHANGELOG_FILE);
    const nextChangelog = version ? ensureChangelogVersion(changelog, version, date) : changelog;
    if (nextChangelog !== changelog) {
      changed.push(CHANGELOG_FILE);
      if (!options.dryRun) writeIfChanged(CHANGELOG_FILE, nextChangelog);
    }

    const remaining = [];
    const readmeCheck = checkDocsReadme(nextReadme, version, defaultConfig);
    if (!readmeCheck.ok) remaining.push(readmeCheck.detail);
    const changelogCheck = checkDocsChangelog(nextChangelog, version);
    if (!changelogCheck.ok) remaining.push(changelogCheck.detail);
    if (remaining.length) {
      return { ok: false, changed, detail: 'still missing: ' + remaining.join('; ') };
    }
    return {
      ok: true,
      changed,
      detail: changed.length
        ? (options.dryRun ? 'dry run: would update ' : 'updated ') + changed.join(', ')
        : 'docs are already complete',
    };
  },

  fix_readme_truth(candidate, options = {}) {
    const defaultConfig = parseDefaultConfig(readText(SCRIPT_NAME));
    const readme = readText(README_FILE);
    const next = syncReadmeDefaults(readme, defaultConfig);
    const changed = [];
    if (next !== readme) {
      changed.push(README_FILE);
      if (!options.dryRun) writeIfChanged(README_FILE, next);
    }
    const remaining = checkReadmeTruth(next, defaultConfig, readText(SCRIPT_NAME));
    if (remaining.length) {
      return { ok: false, changed, detail: 'still missing: ' + remaining.detail };
    }
    return {
      ok: true,
      changed,
      detail: changed.length
        ? options.dryRun
          ? 'dry run: would sync README defaults'
          : 'synced README defaults with the code'
        : 'README already matches the code',
    };
  },

  fix_package_manifest(candidate, options = {}) {
    let pkg;
    try {
      pkg = JSON.parse(readText('package.json'));
    } catch (err) {
      return { ok: false, changed: [], detail: 'package.json is not valid JSON; fix it by hand' };
    }
    if (!pkg || typeof pkg !== 'object' || Array.isArray(pkg)) {
      return { ok: false, changed: [], detail: 'package.json is not a JSON object; fix it by hand' };
    }
    const next = JSON.parse(JSON.stringify(pkg));
    if (next.name !== 'workink-bypass') next.name = 'workink-bypass';
    if (!/^\d+\.\d+\.\d+$/.test(String(next.version || ''))) next.version = '0.0.0';
    if (next.private !== true) next.private = true;
    if (typeof next.description !== 'string' || !next.description.trim()) {
      next.description = 'Tampermonkey userscript that skips Work.ink ad steps and goes straight to the destination.';
    }
    if (next.license !== 'MIT') next.license = 'MIT';
    if (next.author !== 'ezurinho') next.author = 'ezurinho';
    if (!next.repository || typeof next.repository !== 'object' || Array.isArray(next.repository)) next.repository = {};
    if (next.repository.type !== 'git') next.repository.type = 'git';
    if (next.repository.url !== GIT_REPO_URL) next.repository.url = GIT_REPO_URL;
    if (!next.engines || typeof next.engines !== 'object' || Array.isArray(next.engines)) next.engines = {};
    if (typeof next.engines.node !== 'string' || !next.engines.node.trim()) next.engines.node = '>=22';
    if (!next.scripts || typeof next.scripts !== 'object' || Array.isArray(next.scripts)) next.scripts = {};
    Object.keys(PACKAGE_REQUIRED_SCRIPTS).forEach((name) => {
      const want = PACKAGE_REQUIRED_SCRIPTS[name];
      const got = typeof next.scripts[name] === 'string' ? next.scripts[name] : '';
      if (!got.includes(want)) next.scripts[name] = want;
    });
    const nextText = JSON.stringify(next, null, 2) + '\n';
    const currentText = readText('package.json');
    if (nextText === currentText) return { ok: true, changed: [], detail: 'package manifest is already current' };
    if (options.dryRun) {
      return { ok: true, changed: ['package.json'], detail: 'dry run: would repair package.json fields and scripts' };
    }
    writeIfChanged('package.json', nextText);
    const check = checkPackageManifest();
    if (!check.ok) {
      return { ok: false, changed: ['package.json'], detail: 'updated package.json but the check failed: ' + check.detail };
    }
    return { ok: true, changed: ['package.json'], detail: 'repaired package.json fields and scripts' };
  },

  fix_license(candidate, options = {}) {
    const file = path.join(ROOT, 'LICENSE');
    const exists = fs.existsSync(file);
    if (checkLicenseFile().ok) return { ok: true, changed: [], detail: 'LICENSE is already MIT with ezurinho copyright' };
    if (options.dryRun) {
      return {
        ok: true,
        changed: ['LICENSE'],
        detail: exists ? 'dry run: would restore the MIT LICENSE file' : 'dry run: would write the MIT LICENSE file',
      };
    }
    fs.writeFileSync(file, LICENSE_TEXT);
    const check = checkLicenseFile();
    if (!check.ok) {
      return { ok: false, changed: ['LICENSE'], detail: 'wrote LICENSE but the check failed: ' + check.detail };
    }
    return {
      ok: true,
      changed: ['LICENSE'],
      detail: exists ? 'restored the MIT LICENSE file' : 'wrote the MIT LICENSE file',
    };
  },

  fix_userscript_header(candidate, options = {}) {
    const script = readText(SCRIPT_NAME);
    if (!script) return { ok: false, changed: [], detail: SCRIPT_NAME + ' is missing' };
    const lines = script.split('\n');
    const start = lines.findIndex((line) => line.trim() === '// ==UserScript==');
    const end = lines.findIndex((line, index) => index > start && line.trim() === '// ==/UserScript==');
    if (start < 0 || end < 0) {
      return { ok: false, changed: [], detail: 'userscript header block is missing' };
    }
    const head = lines.slice(start, end);
    const metaLine = (key, value) => '// @' + key.padEnd(13) + value;
    let touched = false;

    ['downloadURL', 'updateURL'].forEach((key) => {
      const re = new RegExp('^\\s*//\\s*@' + key + '\\b');
      const idx = head.findIndex((line) => re.test(line));
      const desired = metaLine(key, SCRIPT_RAW_URL);
      if (idx >= 0) {
        if (head[idx].trim() !== desired.trim()) {
          head[idx] = desired;
          touched = true;
        }
      } else {
        head.push(desired);
        touched = true;
      }
    });

    const present = new Set();
    head.forEach((line) => {
      const m = /^\s*\/\/\s*@match\s+(.+?)\s*$/.exec(line);
      if (m) present.add(m[1]);
    });
    CANONICAL_MATCHES.forEach((rule) => {
      if (present.has(rule)) return;
      const desired = metaLine('match', rule);
      let lastMatch = -1;
      head.forEach((line, index) => {
        if (/^\s*\/\/\s*@match\s+/.test(line)) lastMatch = index;
      });
      if (lastMatch >= 0) head.splice(lastMatch + 1, 0, desired);
      else head.push(desired);
      present.add(rule);
      touched = true;
    });

    if (!touched) return { ok: true, changed: [], detail: 'userscript header is already current' };
    const next = lines.slice(0, start).concat(head, lines.slice(end)).join('\n');
    const check = checkUserscriptHeader(next);
    if (!check.ok) {
      return { ok: false, changed: [], detail: 'could not repair userscript header: ' + check.detail };
    }
    if (options.dryRun) {
      return { ok: true, changed: [SCRIPT_NAME], detail: 'dry run: would repair userscript header metadata' };
    }
    writeIfChanged(SCRIPT_NAME, next);
    return { ok: true, changed: [SCRIPT_NAME], detail: 'repaired userscript header metadata' };
  },

  write_round_notes(candidate, options = {}) {
    let version = '';
    try {
      const pkg = JSON.parse(readText('package.json'));
      version = typeof pkg.version === 'string' ? pkg.version : '';
    } catch (err) {
      version = '';
    }
    if (!version) return { ok: false, changed: [], detail: 'package.json has no version' };
    const rel = roundNotesFile(version);
    const file = path.join(ROOT, rel);
    if (fs.existsSync(file)) {
      const existing = checkDocsRoundNotes(version);
      if (existing.ok) return { ok: true, changed: [], detail: rel + ' is already current' };
      return {
        ok: false,
        changed: [],
        detail: rel + ' exists but is incomplete (' + existing.detail + '); edit it by hand',
      };
    }
    const changes = extractChangelogBullets(readText(CHANGELOG_FILE), version);
    const observation = options.observation || {};
    const checks = Array.isArray(observation.checks) ? observation.checks : [];
    const okChecks = checks.filter((check) => check && check.ok).length;
    const failed = checks
      .filter((check) => check && !check.ok && check.name !== 'docs_round_notes')
      .map((check) => check.name);
    const tests = observation.tests || {};
    const memory = loadMemoryFile();
    const summary = core.summarizeMemory(memory);
    const lines = [
      '# Round ' + version + ' — ' + todayUtc(),
      '',
      'Work.ink Bypass ' + version + ' round notes. Written by the repo agent from the changelog and the real checks.',
      '',
      '## Changes',
    ];
    if (changes.length) changes.forEach((item) => lines.push('- ' + item));
    else lines.push('- Version ' + version + '.');
    lines.push('');
    lines.push('## Checks');
    lines.push(
      '- ' +
        okChecks +
        '/' +
        checks.length +
        ' repo checks ok before this note' +
        (failed.length ? ' (failed: ' + failed.join(', ') + ')' : '')
    );
    lines.push('- Tests: ' + (Number(tests.passed) || 0) + '/' + (Number(tests.total) || 0) + ' passed');
    lines.push('');
    lines.push('## Learning');
    lines.push(
      '- Learned rate: blends the kind Laplace rate, the context Laplace rate and a recency-weighted rate (EMA, alpha ' +
        core.RECENCY_ALPHA +
        '). The context weight grows with context confidence up to ' +
        core.CONTEXT_WEIGHT +
        ' and fades when that context is stale, so a new or stale context leans on the kind rate first. Once a context has ' +
        core.CONTEXT_RECENCY_MIN_TRIES +
        ' tries, its recent results also count more. A failure streak lowers the score by ' +
        Math.round((1 - core.STREAK_PENALTY) * 100) +
        '% for each failure in a row (capped at 4) until a success resets it, and that caution fades on the same clock as the rate decay. A win streak of ' +
        core.WIN_STREAK_MIN +
        ' or more adds a small momentum bonus (' +
        Math.round(core.WIN_STREAK_BONUS * 100) +
        '% per extra win, capped at ' +
        Math.round(core.WIN_STREAK_BONUS_MAX * 100) +
        '%) that fades with age and resets on a failure. Rates that have not run for ' +
        Math.round(core.STALE_AFTER_MS / 3600000) +
        ' hours decay back toward 0.5 with a ' +
        Math.round(core.STALE_HALF_LIFE_MS / 86400000) +
        '-day half-life. Contexts that have not run for ' +
        Math.round(core.CONTEXT_MAX_AGE_MS / 86400000) +
        ' days and their old history entries are pruned by `prune_agent_memory`. After each action the agent verifies the matching real check and records a win only when that check passes.'
    );
    lines.push(
      '- Hit rate: ' +
        Math.round(summary.hit_rate * 100) +
        '% (' +
        summary.wins +
        '/' +
        summary.tries +
        '), recent ' +
        Math.round(summary.recent_hit_rate * 100) +
        '% (' +
        summary.recent_wins +
        '/' +
        summary.recent_tries +
        ') over the last ' +
        core.RECENT_HISTORY_WINDOW +
        ' outcomes.'
    );
    const kinds = Object.keys(summary.per_kind);
    if (kinds.length) {
      kinds.forEach((kind) => {
        const stat = summary.per_kind[kind];
        lines.push(
          '- ' +
            kind +
            ': rate ' +
            stat.rate.toFixed(3) +
            ', recent ' +
            stat.recent.toFixed(3) +
            ', trend ' +
            stat.trend +
            ', confidence ' +
            Math.round(stat.confidence * 100) +
            '%, streak ' +
            stat.streak +
            ', win streak ' +
            stat.win_streak +
            ' (best ' +
            stat.best_win_streak +
            ') (' +
            stat.wins +
            ' wins, ' +
            stat.losses +
            ' losses).'
        );
      });
    } else {
      lines.push('- No outcomes recorded yet. Every action starts at rate 0.5.');
    }
    if (summary.blocked_count) {
      summary.blocked.forEach((entry) => {
        lines.push(
          '- Blocked: ' +
            entry.kind +
            ' [' +
            entry.context +
            '] after ' +
            entry.failures +
            ' failures' +
            (entry.retry_after ? ', retry after ' + entry.retry_after : '') +
            (entry.detail ? ' — ' + entry.detail : '') +
            '.'
        );
      });
    } else {
      lines.push('- Blocked: none.');
    }
    lines.push('');
    lines.push('## Agent');
    lines.push('```text');
    lines.push(core.formatReportLine('Write round notes', memory));
    lines.push('```');
    lines.push('');
    lines.push(
      'Before this cycle: ' +
        summary.wins +
        ' wins in ' +
        summary.tries +
        ' tries (' +
        Math.round(summary.hit_rate * 100) +
        '%), ' +
        summary.blocked_count +
        ' blocked, ' +
        summary.cycles +
        ' recorded cycle(s).'
    );
    lines.push('');
    const text = lines.join('\n');
    if (options.dryRun) return { ok: true, changed: [rel], detail: 'dry run: would write ' + rel };
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    const check = checkDocsRoundNotes(version);
    if (!check.ok) return { ok: false, changed: [rel], detail: 'wrote ' + rel + ' but the check failed: ' + check.detail };
    return {
      ok: true,
      changed: [rel],
      detail: 'wrote ' + rel + ' with ' + changes.length + ' change note(s)',
    };
  },

  add_ci_workflow(candidate, options = {}) {
    const dir = path.join(ROOT, '.github', 'workflows');
    let existing = [];
    try {
      existing = fs.readdirSync(dir).filter((name) => /\.ya?ml$/i.test(name));
    } catch (err) {
      existing = [];
    }
    if (existing.length) {
      return {
        ok: false,
        changed: [],
        detail: 'workflow files exist but do not run npm run check; edit them by hand',
      };
    }
    if (options.dryRun) {
      return { ok: true, changed: [CI_WORKFLOW], detail: 'dry run: would add ' + CI_WORKFLOW };
    }
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(ROOT, CI_WORKFLOW), CI_WORKFLOW_CONTENT);
    const check = checkCiWorkflow();
    if (!check.ok) {
      return {
        ok: false,
        changed: [CI_WORKFLOW],
        detail: 'wrote ' + CI_WORKFLOW + ' but the check failed: ' + check.detail,
      };
    }
    return { ok: true, changed: [CI_WORKFLOW], detail: 'added ' + CI_WORKFLOW + ' (runs npm run check)' };
  },

  update_research_index(candidate, options = {}) {
    const version = readVersions(readText(SCRIPT_NAME), readText(README_FILE), readText(CHANGELOG_FILE)).package;
    const files = listRoundNoteFiles().sort((a, b) =>
      compareVersions(versionFromRoundFile(b), versionFromRoundFile(a))
    );
    if (!files.length) return { ok: false, changed: [], detail: 'no round notes to index' };
    const lines = [
      '# Round notes',
      '',
      'Notes for each Work.ink Bypass round. Written by the repo agent from the changelog and the real checks.',
      '',
    ];
    files.forEach((name) => {
      const ver = versionFromRoundFile(name);
      const date = roundNoteDate(RESEARCH_DIR + '/' + name);
      lines.push('- [Round ' + ver + '](' + name + ')' + (date ? ' — ' + date : ''));
    });
    lines.push('');
    const next = lines.join('\n');
    const current = readTextOr(RESEARCH_INDEX, null);
    if (current === next) return { ok: true, changed: [], detail: RESEARCH_INDEX + ' is already current' };
    if (options.dryRun) {
      return {
        ok: true,
        changed: [RESEARCH_INDEX],
        detail: 'dry run: would write ' + RESEARCH_INDEX + ' with ' + files.length + ' round note(s)',
      };
    }
    fs.mkdirSync(path.join(ROOT, RESEARCH_DIR), { recursive: true });
    fs.writeFileSync(path.join(ROOT, RESEARCH_INDEX), next);
    const check = checkDocsIndex(version);
    if (!check.ok) {
      return { ok: false, changed: [RESEARCH_INDEX], detail: 'wrote ' + RESEARCH_INDEX + ' but the check failed: ' + check.detail };
    }
    return {
      ok: true,
      changed: [RESEARCH_INDEX],
      detail: 'wrote ' + RESEARCH_INDEX + ' with ' + files.length + ' round note(s)',
    };
  },

  fix_agent_docs(candidate, options = {}) {
    const text = toLf(readText(README_FILE));
    const parsed = parseAgentActions(text);
    if (!parsed.section) return { ok: false, changed: [], detail: 'README is missing the ## Repo agent section' };
    const kinds = actionKinds();
    if (!kinds.length) return { ok: false, changed: [], detail: 'no agent actions found in tools/agent-cli.mjs' };
    const lines = ['### Actions', ''];
    kinds.forEach((kind) => {
      lines.push('- `' + kind + '` — ' + (ACTION_DESCRIPTIONS[kind] || 'run the ' + kind + ' action.'));
    });
    const block = lines.join('\n') + '\n\n';
    const section = parsed.section;
    let nextSection;
    if (parsed.found) {
      const before = section.text.slice(0, parsed.headingIndex);
      const after = section.text.slice(parsed.blockEnd).replace(/^\n+/, '');
      nextSection = before + (after ? block : block.replace(/\n\n$/, '\n')) + after;
    } else {
      const fence = /\n```/.exec(section.text);
      if (fence) {
        nextSection = section.text.slice(0, fence.index + 1) + block + section.text.slice(fence.index + 1);
      } else {
        nextSection = section.text.replace(/\s*$/, '') + '\n\n' + block.replace(/\n\n$/, '\n');
      }
    }
    const next = text.slice(0, section.start) + nextSection + text.slice(section.end);
    if (next === text) return { ok: true, changed: [], detail: 'README agent actions list is already current' };
    if (options.dryRun) {
      return { ok: true, changed: [README_FILE], detail: 'dry run: would list ' + kinds.length + ' agent actions in README' };
    }
    writeIfChanged(README_FILE, next);
    const check = checkDocsAgentActions(readText(README_FILE));
    if (!check.ok) {
      return {
        ok: false,
        changed: [README_FILE],
        detail: 'updated README agent actions but the check failed: ' + check.detail,
      };
    }
    return { ok: true, changed: [README_FILE], detail: 'listed ' + kinds.length + ' agent actions in README' };
  },

  fix_files_list(candidate, options = {}) {
    const version = readVersions(readText(SCRIPT_NAME), readText(README_FILE), readText(CHANGELOG_FILE)).package;
    const readme = readText(README_FILE);
    const parsed = parseFilesSection(readme);
    if (!parsed.found) return { ok: false, changed: [], detail: 'README is missing the ## Files section' };
    const existing = {};
    parsed.entries.forEach((entry) => {
      if (entry.description) existing[entry.path] = entry.description;
    });
    const required = requiredRepoFiles(version);
    const lines = ['## Files', ''];
    required.forEach((rel) => {
      lines.push('- `' + rel + '` — ' + (existing[rel] || defaultFileDescription(rel)));
    });
    const section = lines.join('\n') + '\n';
    const text = toLf(readme);
    let next;
    if (parsed.end < text.length) {
      next = text.slice(0, parsed.start) + section + text.slice(parsed.end).replace(/^\n+/, '\n');
    } else {
      next = text.slice(0, parsed.start) + section;
    }
    if (next === text) return { ok: true, changed: [], detail: 'README Files section is already current' };
    if (options.dryRun) {
      return {
        ok: true,
        changed: [README_FILE],
        detail: 'dry run: would sync README Files section (' + required.length + ' files)',
      };
    }
    writeIfChanged(README_FILE, next);
    const check = checkDocsFilesList(version);
    if (!check.ok) {
      return { ok: false, changed: [README_FILE], detail: 'updated README Files section but the check failed: ' + check.detail };
    }
    return {
      ok: true,
      changed: [README_FILE],
      detail: 'synced README Files section with ' + required.length + ' file(s)',
    };
  },

  sync_agent_section(candidate, options = {}) {
    const readme = readText(README_FILE);
    const text = toLf(readme);
    const section = readmeRepoAgentSection(text);
    let next;
    if (!section) {
      next = text.replace(/\n+$/, '') + '\n\n' + REPO_AGENT_SECTION + '\n';
    } else {
      const after = text.slice(section.end).replace(/^\n+/, '');
      next = text.slice(0, section.start) + REPO_AGENT_SECTION + '\n' + (after ? '\n' + after : '');
    }
    if (next === text) return { ok: true, changed: [], detail: 'README Repo agent section is already current' };
    if (options.dryRun) {
      return { ok: true, changed: [README_FILE], detail: 'dry run: would sync the README Repo agent section' };
    }
    writeIfChanged(README_FILE, next);
    const check = checkDocsAgentSection(next);
    if (!check.ok) {
      return {
        ok: false,
        changed: [README_FILE],
        detail: 'updated README Repo agent section but the check failed: ' + check.detail,
      };
    }
    return { ok: true, changed: [README_FILE], detail: 'synced the README Repo agent section with the CLI text' };
  },

  repair_agent_memory(candidate, options = {}) {
    const file = path.join(ROOT, MEMORY_FILE);
    if (!fs.existsSync(file)) {
      if (options.dryRun) return { ok: true, changed: [], detail: 'dry run: would create a clean memory file' };
      saveMemory(core.createMemory());
      return { ok: true, changed: [MEMORY_FILE], detail: 'created a clean memory file' };
    }
    let corrupt = false;
    try {
      const raw = JSON.parse(toLf(fs.readFileSync(file, 'utf8')));
      corrupt = memoryIssues(raw).length > 0;
    } catch (err) {
      corrupt = true;
    }
    if (!corrupt) return { ok: true, changed: [], detail: 'memory file is already valid' };
    if (options.dryRun) {
      return { ok: true, changed: [MEMORY_FILE], detail: 'dry run: would archive the broken memory file and start fresh' };
    }
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const archiveRel = MEMORY_DIR + '/memory.archive-' + stamp + '.json';
    fs.mkdirSync(path.join(ROOT, MEMORY_DIR), { recursive: true });
    fs.copyFileSync(file, path.join(ROOT, archiveRel));
    saveMemory(core.createMemory());
    return {
      ok: true,
      changed: [archiveRel, MEMORY_FILE],
      detail: 'archived broken memory to ' + archiveRel + ' and started fresh',
    };
  },

  compact_agent_memory(candidate, options = {}) {
    const file = path.join(ROOT, MEMORY_FILE);
    if (!fs.existsSync(file)) return { ok: true, changed: [], detail: 'memory file does not exist yet' };
    let raw;
    try {
      raw = JSON.parse(toLf(fs.readFileSync(file, 'utf8')));
    } catch (err) {
      return { ok: false, changed: [], detail: 'memory file is not valid JSON; repair_agent_memory replaces it' };
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, changed: [], detail: 'memory is not a JSON object; repair_agent_memory replaces it' };
    }
    const nonNeg = (value) => Math.max(0, Math.floor(Number(value) || 0));
    const fixStat = (stat) => {
      const wins = nonNeg(stat.wins);
      const losses = nonNeg(stat.losses);
      if (wins + losses === 0) return null;
      const out = Object.assign({}, stat, { wins, losses, tries: wins + losses });
      if (!Number.isFinite(Number(out.ema))) {
        out.ema = Math.round(((wins + 1) / (wins + losses + 2)) * 10000) / 10000;
      }
      out.streak = nonNeg(out.streak);
      return out;
    };
    const next = { version: 1, stats: {}, blocked: [], history: [] };
    const rawStats = raw.stats && typeof raw.stats === 'object' && !Array.isArray(raw.stats) ? raw.stats : {};
    Object.keys(rawStats).forEach((kind) => {
      const stat = rawStats[kind];
      if (!kind || !stat || typeof stat !== 'object' || Array.isArray(stat)) return;
      const fixed = fixStat(stat);
      if (fixed) next.stats[kind] = fixed;
    });
    const rawBlocked = Array.isArray(raw.blocked) ? raw.blocked : [];
    const blockedByKey = {};
    rawBlocked.forEach((entry) => {
      if (!entry || typeof entry !== 'object' || Array.isArray(entry)) return;
      if (typeof entry.kind !== 'string' || !entry.kind) return;
      const context = typeof entry.context === 'string' ? entry.context : '';
      const failures = nonNeg(entry.failures);
      if (failures < 2) return;
      const since = typeof entry.since === 'string' && entry.since ? entry.since : null;
      let retryAfter = typeof entry.retry_after === 'string' && entry.retry_after ? entry.retry_after : null;
      if (!retryAfter && since) {
        const sinceMs = Date.parse(since);
        if (Number.isFinite(sinceMs)) retryAfter = new Date(sinceMs + core.cooldownMs(failures)).toISOString();
      }
      const detail = typeof entry.detail === 'string' ? entry.detail.slice(0, 300) : '';
      const key = entry.kind + '|' + context;
      const existing = blockedByKey[key];
      if (existing) {
        if (failures > existing.failures) {
          existing.failures = failures;
          existing.retry_after = retryAfter || existing.retry_after;
          existing.detail = detail || existing.detail;
        } else {
          existing.retry_after = existing.retry_after || retryAfter;
          existing.detail = existing.detail || detail;
        }
        existing.since = existing.since || since;
      } else {
        blockedByKey[key] = { kind: entry.kind, context, failures, since, retry_after: retryAfter, detail };
      }
    });
    next.blocked = Object.keys(blockedByKey).map((key) => blockedByKey[key]);
    const rawHistory = Array.isArray(raw.history) ? raw.history : [];
    rawHistory.forEach((item) => {
      if (!item || typeof item !== 'object' || Array.isArray(item)) return;
      if (typeof item.kind !== 'string' || !item.kind) return;
      if (typeof item.ok !== 'boolean') return;
      next.history.push({
        ts: typeof item.ts === 'string' ? item.ts : '',
        kind: item.kind,
        context: typeof item.context === 'string' ? item.context : '',
        score: Number.isFinite(Number(item.score)) ? Number(item.score) : 0,
        ok: item.ok,
        detail: typeof item.detail === 'string' ? item.detail.slice(0, 500) : '',
      });
    });
    if (next.history.length > core.HISTORY_LIMIT) {
      next.history = next.history.slice(next.history.length - core.HISTORY_LIMIT);
    }
    if (raw.contexts && typeof raw.contexts === 'object' && !Array.isArray(raw.contexts)) {
      const contexts = {};
      Object.keys(raw.contexts).forEach((kind) => {
        if (!next.stats[kind]) return;
        const map = raw.contexts[kind];
        if (!map || typeof map !== 'object' || Array.isArray(map)) return;
        const fixedMap = {};
        Object.keys(map).forEach((context) => {
          const stat = map[context];
          if (!context || !stat || typeof stat !== 'object' || Array.isArray(stat)) return;
          const fixed = fixStat(stat);
          if (fixed) fixedMap[context] = fixed;
        });
        if (Object.keys(fixedMap).length) contexts[kind] = fixedMap;
      });
      if (Object.keys(contexts).length) next.contexts = contexts;
    }
    if (raw.cycles !== undefined) next.cycles = nonNeg(raw.cycles);
    if (raw.last_observation && typeof raw.last_observation === 'object' && !Array.isArray(raw.last_observation)) {
      next.last_observation = raw.last_observation;
    }
    if (
      raw.last_tests &&
      typeof raw.last_tests === 'object' &&
      !Array.isArray(raw.last_tests) &&
      typeof raw.last_tests.fingerprint === 'string' &&
      raw.last_tests.result &&
      typeof raw.last_tests.result === 'object' &&
      !Array.isArray(raw.last_tests.result)
    ) {
      next.last_tests = raw.last_tests;
    }
    const nextText = JSON.stringify(next, null, 2) + '\n';
    const currentText = toLf(fs.readFileSync(file, 'utf8'));
    if (nextText === currentText) return { ok: true, changed: [], detail: 'memory is already compact' };
    if (options.dryRun) return { ok: true, changed: [MEMORY_FILE], detail: 'dry run: would compact agent memory' };
    saveMemory(next);
    const check = checkMemoryHealth();
    if (!check.ok) {
      return { ok: false, changed: [MEMORY_FILE], detail: 'compacted memory but the check failed: ' + check.detail };
    }
    return {
      ok: true,
      changed: [MEMORY_FILE],
      detail:
        'compacted agent memory (' +
        Object.keys(next.stats).length +
        ' stats, ' +
        next.history.length +
        ' history entries)',
    };
  },

  prune_agent_memory(candidate, options = {}) {
    const file = path.join(ROOT, MEMORY_FILE);
    if (!fs.existsSync(file)) return { ok: true, changed: [], detail: 'memory file does not exist yet' };
    let raw;
    try {
      raw = JSON.parse(toLf(fs.readFileSync(file, 'utf8')));
    } catch (err) {
      return { ok: false, changed: [], detail: 'memory file is not valid JSON; repair_agent_memory replaces it' };
    }
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      return { ok: false, changed: [], detail: 'memory is not a JSON object; repair_agent_memory replaces it' };
    }
    const mem = core.normalizeMemory(raw);
    const now = new Date().toISOString();
    const removed = [];
    const staleKeys = {};
    const contexts = {};
    Object.keys(mem.contexts || {}).forEach((kind) => {
      const map = mem.contexts[kind];
      const freshMap = {};
      Object.keys(map || {}).forEach((context) => {
        const stat = map[context];
        if (core.isContextStale(stat, now, core.CONTEXT_MAX_AGE_MS)) {
          removed.push(kind + ' [' + context + ']');
          staleKeys[kind + '|' + context] = true;
        } else {
          freshMap[context] = stat;
        }
      });
      if (Object.keys(freshMap).length) contexts[kind] = freshMap;
    });
    if (!removed.length) return { ok: true, changed: [], detail: 'memory contexts are already fresh' };
    mem.contexts = contexts;
    mem.history = (mem.history || []).filter((item) => {
      if (!item || !item.kind) return false;
      return !staleKeys[item.kind + '|' + String(item.context || '')];
    });
    if (options.dryRun) {
      return {
        ok: true,
        changed: [MEMORY_FILE],
        detail: 'dry run: would prune ' + removed.length + ' stale memory context(s): ' + joinIssues(removed),
      };
    }
    saveMemory(mem);
    const check = checkMemoryContextAge();
    if (!check.ok) {
      return { ok: false, changed: [MEMORY_FILE], detail: 'pruned memory contexts but the check failed: ' + check.detail };
    }
    return {
      ok: true,
      changed: [MEMORY_FILE],
      detail: 'pruned ' + removed.length + ' stale memory context(s): ' + joinIssues(removed),
    };
  },
};

/* ------------------------------------------------------------------ *
 *  Agent instance and CLI
 * ------------------------------------------------------------------ */

const agent = core.createAgent({
  observe: observe,
  rules: rules,
  actions: actions,
  verify: verifyAction,
  loadMemory: loadMemoryFile,
  saveMemory: saveMemory,
  now: () => new Date(),
});

function resetMemory() {
  const file = path.join(ROOT, MEMORY_FILE);
  const changed = [];
  if (fs.existsSync(file)) {
    const stamp = new Date().toISOString().replace(/[:.]/g, '-');
    const archiveRel = MEMORY_DIR + '/memory.archive-' + stamp + '.json';
    fs.mkdirSync(path.join(ROOT, MEMORY_DIR), { recursive: true });
    fs.copyFileSync(file, path.join(ROOT, archiveRel));
    changed.push(archiveRel);
  }
  saveMemory(core.createMemory());
  changed.push(MEMORY_FILE);
  return changed;
}

function printUsage() {
  console.log('Repo agent for ezurinho/workink-bypass');
  console.log('');
  console.log('  node tools/agent-cli.mjs run [--dry-run] [--json]   one cycle: observe, decide, act, learn');
  console.log('  node tools/agent-cli.mjs status [--json]            memory summary');
  console.log('  node tools/agent-cli.mjs reset-memory               archive memory and start fresh');
}

function main(argv) {
  const first = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'run';
  const rest = argv[0] && !argv[0].startsWith('--') ? argv.slice(1) : argv.slice();
  const flags = new Set(rest.filter((arg) => arg.startsWith('--')));
  const json = flags.has('--json');

  if (first === 'help' || flags.has('--help') || flags.has('-h')) {
    printUsage();
    return 0;
  }

  if (first === 'run') {
    const dryRun = flags.has('--dry-run');
    const report = agent.run_cycle({ dryRun: dryRun });
    if (json) {
      console.log(JSON.stringify(report, null, 2));
      return 0;
    }
    console.log(report.report_line);
    const obs = report.observation;
    const okCount = obs.checks.filter((check) => check.ok).length;
    console.log(
      'observe: ' +
        okCount +
        '/' +
        obs.checks.length +
        ' checks ok, tests ' +
        obs.tests.passed +
        '/' +
        obs.tests.total +
        (obs.tests.cached ? ' (cached)' : '') +
        ', version ' +
        obs.version
    );
    if (report.skipped_blocked.length) {
      console.log(
        'blocked: ' +
          report.skipped_blocked.map((item) => item.kind + ' [' + item.context + ']').join(', ') +
          ' (skipped)'
      );
    }
    if (report.explored) {
      console.log('explore: the top action was blocked or cooling down, picked the next best');
    }
    if (report.chosen) {
      console.log(
        'chosen: ' +
          report.chosen.kind +
          ' (score ' +
          report.chosen.score.toFixed(3) +
          ', base ' +
          report.chosen.base +
          ', learned ' +
          Number(report.chosen.learned_rate || 0).toFixed(3) +
          (report.chosen.momentum > 1 ? ', momentum ' + Number(report.chosen.momentum).toFixed(3) : '') +
          (report.chosen.stale ? ', stale' : '') +
          (report.chosen.streak ? ', streak ' + report.chosen.streak : '') +
          (report.chosen.retry ? ', cooldown retry' : '') +
          ') — ' +
          report.chosen.reason
      );
      if (report.result) {
        console.log(
          'result: ' +
            (report.result.ok ? 'ok' : 'failed') +
            ' — ' +
            report.result.detail +
            (report.result.changed.length ? ' [' + report.result.changed.join(', ') + ']' : '')
        );
      } else {
        console.log('dry run: no files changed, memory untouched');
      }
    } else {
      console.log('result: nothing to do');
    }
    const failed = obs.checks.filter((check) => !check.ok);
    if (failed.length) console.log('failed checks: ' + failed.map((check) => check.name).join(', '));
    return 0;
  }

  if (first === 'status') {
    const summary = agent.status();
    if (json) {
      console.log(JSON.stringify(summary, null, 2));
      return 0;
    }
    const pct = Math.round(summary.hit_rate * 100);
    console.log(
      'hit rate ' +
        pct +
        '% (' +
        summary.wins +
        '/' +
        summary.tries +
        ') · recent ' +
        Math.round((summary.recent_hit_rate || 0) * 100) +
        '% (' +
        summary.recent_wins +
        '/' +
        summary.recent_tries +
        ') · ' +
        summary.blocked_count +
        ' blocked · ' +
        summary.cycles +
        ' cycle(s)'
    );
    const kinds = Object.keys(summary.per_kind);
    if (!kinds.length) {
      console.log('kinds: none yet');
    } else {
      kinds.forEach((kind) => {
        const stat = summary.per_kind[kind];
        console.log(
          '  ' +
            kind +
            ': ' +
            stat.wins +
            ' win(s), ' +
            stat.losses +
            ' loss(es), rate ' +
            stat.rate.toFixed(3) +
            ', recent ' +
            stat.recent.toFixed(3) +
            ', trend ' +
            stat.trend +
            ', confidence ' +
            Math.round(stat.confidence * 100) +
            '% (' +
            stat.tries +
            ' tries), streak ' +
            stat.streak +
            ', win streak ' +
            stat.win_streak +
            ' (best ' +
            stat.best_win_streak +
            '), last ' +
            (stat.last || 'never') +
            ', last failure ' +
            (stat.last_failure
              ? stat.last_failure.ts + ' [' + stat.last_failure.context + ']: ' + stat.last_failure.detail
              : 'none')
        );
        Object.keys(stat.contexts || {}).forEach((context) => {
          const ctx = stat.contexts[context];
          console.log(
            '    [' +
              context +
              ']: ' +
              ctx.wins +
              ' win(s), ' +
              ctx.losses +
              ' loss(es), rate ' +
              ctx.rate.toFixed(3) +
              ', recent ' +
              ctx.recent.toFixed(3) +
              ', trend ' +
              ctx.trend +
              ', confidence ' +
              Math.round(ctx.confidence * 100) +
              '%, weight ' +
              Number(ctx.weight || 0).toFixed(3) +
              ', streak ' +
              ctx.streak +
              ', win streak ' +
              ctx.win_streak +
              ' (best ' +
              ctx.best_win_streak +
              ')'
          );
        });
      });
    }
    if (summary.blocked_count) {
      summary.blocked.forEach((entry) => {
        console.log(
          '  blocked: ' +
            entry.kind +
            ' [' +
            entry.context +
            '] after ' +
            entry.failures +
            ' failures since ' +
            (entry.since || '?') +
            (entry.retry_after ? ', retry after ' + entry.retry_after : '') +
            (entry.detail ? ' — ' + entry.detail : '')
        );
      });
    } else {
      console.log('blocked: none');
    }
    if (summary.last) {
      console.log(
        'last: ' +
          summary.last.ts +
          ' ' +
          summary.last.kind +
          ' [' +
          summary.last.context +
          '] ' +
          (summary.last.ok ? 'ok' : 'failed') +
          ' — ' +
          summary.last.detail
      );
    } else {
      console.log('last: no actions yet');
    }
    return 0;
  }

  if (first === 'reset-memory') {
    const changed = resetMemory();
    console.log('memory reset: ' + changed.join(', '));
    return 0;
  }

  console.error('agent: unknown command "' + first + '"');
  printUsage();
  return 1;
}

process.exitCode = main(process.argv.slice(2));
