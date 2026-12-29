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
const README_FILE = 'README.md';
const CHANGELOG_FILE = 'CHANGELOG.md';
const SUMS_FILE = 'SHA256SUMS.txt';

const SPANISH_PATTERN =
  /[áéíóúüñ¿¡]|\b(los|las|para|pero|tambien|desde|hasta|cuando|donde|porque|sobre|entre|esto|esta|este|del|que|como|muy|hay|fue|estan|una|uno|unos|unas)\b/i;

const REPO_AGENT_SECTION = [
  '## Repo agent',
  '',
  'This repo has its own small agent. No LLM and no chat: it runs a fixed loop with rules and a memory file.',
  '',
  '1. **OBSERVE** — reads real repo signals: version strings, build freshness, checksums, syntax, docs, `node --test` results, CI files and deps.',
  '2. **DECIDE** — turns failed checks into ranked actions. Each action scores `base * (0.25 + 0.75 * rate)`, where `rate` is the learned success rate of that action kind.',
  '3. **ACT** — runs the best safe action: sync versions, rebuild the userscript, refresh checksums, fix docs, repair memory. A dry run and blocked actions are skipped.',
  '4. **LEARN** — saves every outcome in `.agent/memory.json`. A win raises the action rate. An action that fails twice for the same context is blocked and skipped until a success clears it.',
  '',
  '```bash',
  'node tools/agent-cli.mjs run             # one cycle: observe, decide, act, learn',
  'node tools/agent-cli.mjs run --dry-run   # show the decision, change nothing',
  'node tools/agent-cli.mjs run --json      # machine-readable report',
  'node tools/agent-cli.mjs status          # hit rate, per-action stats, blocked list',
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
  return spawnSync(process.execPath, args, {
    cwd: ROOT,
    encoding: 'utf8',
    timeout,
    windowsHide: true,
    shell: false,
    env: Object.assign({}, process.env, { NO_COLOR: '1', FORCE_COLOR: '0' }),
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
  const res = runNode(['--check', rel], 20000);
  if (res.status === 0 && !res.error) return { ok: true, detail: rel + ' syntax is ok' };
  const text = (String(res.stderr || '') + ' ' + String(res.stdout || ''))
    .trim()
    .split('\n')
    .filter(Boolean)
    .slice(0, 2)
    .join(' ');
  return { ok: false, detail: rel + ': ' + (text || (res.error ? res.error.message : 'syntax check failed')) };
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

function checkMemoryFile() {
  const file = path.join(ROOT, MEMORY_FILE);
  if (!fs.existsSync(file)) return { name: 'memory_valid', ok: true, detail: 'memory file will be created on first run' };
  let raw;
  try {
    raw = JSON.parse(toLf(fs.readFileSync(file, 'utf8')));
  } catch (err) {
    return { name: 'memory_valid', ok: false, detail: 'memory file is not valid JSON' };
  }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { name: 'memory_valid', ok: false, detail: 'memory file is not an object' };
  }
  if (raw.version !== core.MEMORY_VERSION) return { name: 'memory_valid', ok: false, detail: 'memory version is ' + raw.version };
  if (!raw.stats || typeof raw.stats !== 'object' || Array.isArray(raw.stats)) {
    return { name: 'memory_valid', ok: false, detail: 'memory has no stats object' };
  }
  if (!Array.isArray(raw.blocked)) return { name: 'memory_valid', ok: false, detail: 'memory has no blocked list' };
  if (!Array.isArray(raw.history)) return { name: 'memory_valid', ok: false, detail: 'memory has no history list' };
  return { name: 'memory_valid', ok: true, detail: 'memory file is valid (' + raw.history.length + ' history entries)' };
}

/* ------------------------------------------------------------------ *
 *  Tests, deps and CI
 * ------------------------------------------------------------------ */

let lastTestFailing = [];
let lastTestError = '';

function runTests() {
  lastTestFailing = [];
  lastTestError = '';
  const res = runNode(['--test', '--test-reporter=tap'], 90000);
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
  };
  if (!okExit && result.failed === 0) result.failed = 1;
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
  const tests = runTests();
  const checks = [];

  checks.push(checkVersionConsistency(versions));
  checks.push(checkBuildFreshness(scriptSource));
  checks.push(Object.assign({ name: 'agent_core_syntax' }, checkSyntax(CORE_FILE)));
  checks.push(Object.assign({ name: 'userscript_syntax' }, checkSyntax(SCRIPT_NAME)));
  checks.push(checkChecksums());
  checks.push({
    name: 'tests_pass',
    ok: tests.total > 0 && tests.failed === 0,
    detail:
      tests.total > 0
        ? tests.passed + '/' + tests.total + ' tests passed' + (tests.skipped ? ', ' + tests.skipped + ' skipped' : '')
        : 'no tests ran' + (tests.failed ? ' (failed)' : ''),
  });
  checks.push(checkDocsReadme(readme, versions.package, defaultConfig));
  checks.push(checkDocsChangelog(changelog, versions.package));
  checks.push(checkReadmeTruth(readme, defaultConfig, scriptSource));
  checks.push(
    checkEnglish([
      { name: README_FILE, text: readme },
      { name: CHANGELOG_FILE, text: changelog },
      { name: SCRIPT_NAME, text: scriptSource },
      { name: CORE_FILE, text: coreSource },
    ])
  );
  checks.push(checkMemoryFile());

  const errors = [];
  checks.forEach((check) => {
    if (!check.ok) errors.push(check.name + ': ' + check.detail);
  });
  lastTestFailing.slice(0, 5).forEach((name) => errors.push('test failed: ' + name));
  if (lastTestError) errors.push('tests: ' + lastTestError);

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
      0.85,
      'memory file is valid JSON with the agent schema'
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
      corrupt = !(
        raw &&
        typeof raw === 'object' &&
        !Array.isArray(raw) &&
        raw.version === core.MEMORY_VERSION &&
        raw.stats &&
        typeof raw.stats === 'object' &&
        Array.isArray(raw.blocked) &&
        Array.isArray(raw.history)
      );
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
};

/* ------------------------------------------------------------------ *
 *  Agent instance and CLI
 * ------------------------------------------------------------------ */

const agent = core.createAgent({
  observe: observe,
  rules: rules,
  actions: actions,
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
    if (report.chosen) {
      console.log(
        'chosen: ' +
          report.chosen.kind +
          ' (score ' +
          report.chosen.score.toFixed(3) +
          ', base ' +
          report.chosen.base +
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
    console.log('hit rate ' + pct + '% (' + summary.wins + '/' + summary.tries + ') · ' + summary.blocked_count + ' blocked');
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
            ', last ' +
            (stat.last || 'never')
        );
      });
    }
    if (summary.blocked_count) {
      summary.blocked.forEach((entry) => {
        console.log(
          '  blocked: ' + entry.kind + ' [' + entry.context + '] after ' + entry.failures + ' failures since ' + (entry.since || '?')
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
