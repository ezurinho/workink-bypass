#!/usr/bin/env node
/* Build tool for workink-bypass.
 *
 * Copies src/agent.js into the agent core block of workink-bypass.user.js
 * and writes SHA256SUMS.txt from the final userscript.
 *
 *   node tools/build.mjs           write the block and the checksum file
 *   node tools/build.mjs --check   verify both are current, write nothing
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SCRIPT_NAME = 'workink-bypass.user.js';
export const CORE_START = '// >>> agent-core:start';
export const CORE_END = '// <<< agent-core:end';
export const CORE_NOTE = '// Built from src/agent.js by tools/build.mjs. Do not edit this block by hand.';

export function toLf(text) {
  return String(text).replace(/\r\n/g, '\n');
}

export function sha256(text) {
  return crypto.createHash('sha256').update(text, 'utf8').digest('hex');
}

export function readCore(root = ROOT) {
  return toLf(fs.readFileSync(path.join(root, 'src/agent.js'), 'utf8'));
}

export function renderCoreBlock(coreSource) {
  const body = toLf(coreSource)
    .replace(/\n+$/, '')
    .split('\n')
    .map((line) => (line ? '  ' + line : ''))
    .join('\n');
  return '  ' + CORE_START + '\n  ' + CORE_NOTE + '\n' + body + '\n  ' + CORE_END;
}

export function extractCoreBlock(scriptSource) {
  const lines = toLf(scriptSource).split('\n');
  const start = lines.findIndex((line) => line.trim() === CORE_START);
  const end = lines.findIndex((line, index) => index > start && line.trim() === CORE_END);
  if (start < 0 || end < 0) return { found: false, body: '' };
  const body = lines
    .slice(start + 1, end)
    .filter((line) => line.trim() !== CORE_NOTE)
    .map((line) => (line.startsWith('  ') ? line.slice(2) : line))
    .join('\n')
    .replace(/\n+$/, '');
  return { found: true, body };
}

export function injectCore(scriptSource, coreSource) {
  const lines = toLf(scriptSource).split('\n');
  const start = lines.findIndex((line) => line.trim() === CORE_START);
  const end = lines.findIndex((line, index) => index > start && line.trim() === CORE_END);
  if (start < 0 || end < 0) throw new Error('build: agent core markers not found in ' + SCRIPT_NAME);
  const block = renderCoreBlock(coreSource).split('\n');
  return lines.slice(0, start).concat(block, lines.slice(end + 1)).join('\n');
}

export function computeSums(scriptSource) {
  return sha256(toLf(scriptSource)) + '  ' + SCRIPT_NAME + '\n';
}

export function checkVersion(scriptSource, version) {
  const header = /\/\/\s*@version\s+(\S+)/.exec(toLf(scriptSource).slice(0, 1200));
  const headerVersion = header ? header[1] : '';
  if (!headerVersion) return 'build: the userscript has no @version';
  if (headerVersion !== version) {
    return 'build: @version ' + headerVersion + ' does not match package.json ' + version;
  }
  const constant = /const SCRIPT_VERSION = '([^']+)';/.exec(toLf(scriptSource));
  const constVersion = constant ? constant[1] : '';
  if (!constVersion) return 'build: the userscript has no SCRIPT_VERSION constant';
  if (constVersion !== version) {
    return 'build: SCRIPT_VERSION ' + constVersion + ' does not match package.json ' + version;
  }
  return '';
}

export function buildProject(options = {}) {
  const root = options.root || ROOT;
  const write = options.write !== false;
  const pkg = JSON.parse(toLf(fs.readFileSync(path.join(root, 'package.json'), 'utf8')));
  const version = String(pkg.version || '');
  const coreSource = readCore(root);
  const scriptPath = path.join(root, SCRIPT_NAME);
  const currentScript = toLf(fs.readFileSync(scriptPath, 'utf8'));
  const versionError = checkVersion(currentScript, version);
  if (versionError) throw new Error(versionError);

  const nextScript = injectCore(currentScript, coreSource);
  const sums = computeSums(nextScript);
  const changed = [];
  if (nextScript !== currentScript) changed.push(SCRIPT_NAME);

  const sumsPath = path.join(root, 'SHA256SUMS.txt');
  const currentSums = fs.existsSync(sumsPath) ? toLf(fs.readFileSync(sumsPath, 'utf8')) : null;
  if (currentSums !== sums) changed.push('SHA256SUMS.txt');

  if (write) {
    if (nextScript !== currentScript) fs.writeFileSync(scriptPath, nextScript);
    if (currentSums !== sums) fs.writeFileSync(sumsPath, sums);
  }

  return { version, changed, script: nextScript, sums, coreSource };
}

export function checkProject(options = {}) {
  const root = options.root || ROOT;
  const pkg = JSON.parse(toLf(fs.readFileSync(path.join(root, 'package.json'), 'utf8')));
  const version = String(pkg.version || '');
  const coreSource = readCore(root).replace(/\n+$/, '');
  const scriptPath = path.join(root, SCRIPT_NAME);
  const scriptSource = toLf(fs.readFileSync(scriptPath, 'utf8'));
  const issues = [];

  const versionError = checkVersion(scriptSource, version);
  if (versionError) issues.push(versionError);

  const block = extractCoreBlock(scriptSource);
  if (!block.found) {
    issues.push('build: agent core markers are missing in ' + SCRIPT_NAME);
  } else if (block.body !== coreSource) {
    issues.push('build: the agent core block in ' + SCRIPT_NAME + ' is stale (run node tools/build.mjs)');
  }

  const sumsPath = path.join(root, 'SHA256SUMS.txt');
  const expected = computeSums(scriptSource);
  const current = fs.existsSync(sumsPath) ? toLf(fs.readFileSync(sumsPath, 'utf8')) : '';
  if (current !== expected) {
    issues.push('build: SHA256SUMS.txt is stale (run node tools/build.mjs)');
  }

  return { ok: issues.length === 0, issues, version };
}

function main() {
  const check = process.argv.includes('--check');
  try {
    if (check) {
      const result = checkProject();
      if (!result.ok) {
        result.issues.forEach((line) => console.error(line));
        process.exit(1);
      }
      console.log('build: agent core and checksums are current at ' + result.version);
    } else {
      const result = buildProject();
      if (result.changed.length) {
        console.log('build: updated ' + result.changed.join(', ') + ' at ' + result.version);
      } else {
        console.log('build: already current at ' + result.version);
      }
    }
  } catch (err) {
    console.error(String(err && err.message ? err.message : err));
    process.exit(1);
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main();
}
