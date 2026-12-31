'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawnSync } = require('node:child_process');

const pkg = require('./package.json');
const core = require('./src/agent.js');

const scriptPath = path.join(__dirname, 'workink-bypass.user.js');
const scriptSource = fs.readFileSync(scriptPath, 'utf8');
const readmeSource = fs.readFileSync(path.join(__dirname, 'README.md'), 'utf8');
const changelogSource = fs.readFileSync(path.join(__dirname, 'CHANGELOG.md'), 'utf8');

const {
  SCRIPT_VERSION,
  DEFAULT_CONFIG,
  MONETIZATION_TYPES,
  FALLBACK_MONETIZATION_SEQUENCE,
  OUTGOING_WORKINK_KEY,
  BLOCKED_CLIENT_PACKETS,
  mergeConfig,
  parseBool,
  decodeDuf,
  decodeOutgoingWorkInkUrl,
  resolveDestination,
  classifyHost,
  getDestinationUrl,
  hasTypeName,
  detectMonetizations,
  buildMonetizationEvents,
  buildStepList,
  formatStats,
  resolveBadgeVisible,
  shouldBlockPopupLink,
  filterClientPacket,
  sanitizeServerMessage,
  buildTokenConfirm,
  readFrameText,
  getDestinationWaitMs,
  computeRemainingWait,
  formatCountdown,
  AGENT_CORE,
} = require('./workink-bypass.user.js');

function makeDuf(url, urlSafe) {
  let b64 = Buffer.from(url, 'utf8').toString('base64');
  if (urlSafe) b64 = b64.replace(/\+/g, '-').replace(/\//g, '_');
  return b64.split('').reverse().join('');
}

function makeOutgoingToken(url) {
  const bytes = Buffer.from(url, 'utf8');
  const key = OUTGOING_WORKINK_KEY;
  const out = Buffer.alloc(bytes.length);
  for (let i = 0; i < bytes.length; i += 1) {
    out[i] = bytes[i] ^ (key.charCodeAt(i % key.length) & 0xff);
  }
  return out.toString('base64').replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

test('userscript header has version ' + pkg.version + ' and valid update URLs', () => {
  const versionPattern = pkg.version.replace(/\./g, '\\.');
  assert.match(scriptSource, new RegExp('@version\\s+' + versionPattern));
  assert.match(scriptSource, new RegExp("const SCRIPT_VERSION = '" + versionPattern + "';"));
  assert.match(
    scriptSource,
    /@updateURL\s+https:\/\/raw\.githubusercontent\.com\/ezurinho\/workink-bypass\/main\/workink-bypass\.user\.js/
  );
  assert.match(
    scriptSource,
    /@downloadURL\s+https:\/\/raw\.githubusercontent\.com\/ezurinho\/workink-bypass\/main\/workink-bypass\.user\.js/
  );
});

test('userscript matches the work.ink mirrors and subdomains', () => {
  for (const host of [
    '*://work.ink/*',
    '*://*.work.ink/*',
    '*://workink.click/*',
    '*://*.workink.click/*',
    '*://workink.net/*',
    '*://*.workink.net/*',
    '*://workink.me/*',
    '*://*.workink.me/*',
    '*://*/direct/?*',
  ]) {
    assert.ok(scriptSource.includes('// @match        ' + host), 'missing match ' + host);
  }
});

test('DEFAULT_CONFIG has the expected options', () => {
  assert.equal(DEFAULT_CONFIG.showStats, true);
  assert.equal(DEFAULT_CONFIG.showBadge, true);
  assert.equal(DEFAULT_CONFIG.blockDetections, true);
  assert.equal(DEFAULT_CONFIG.destinationDelay, 20000);
  assert.equal(DEFAULT_CONFIG.destinationRetries, 4);
  assert.equal(DEFAULT_CONFIG.destinationRetryDelay, 800);
  assert.equal(DEFAULT_CONFIG.debug, false);
  assert.ok(MONETIZATION_TYPES.includes('browserExtension2'));
});

test('docs cover the ' + pkg.version + ' options and release', () => {
  const versionPattern = pkg.version.replace(/\./g, '\\.');
  assert.match(changelogSource, new RegExp('## ' + versionPattern));
  assert.ok(readmeSource.includes('Current version: ' + pkg.version));
  for (const key of Object.keys(DEFAULT_CONFIG)) {
    assert.ok(readmeSource.includes(key + ':'), 'README config block missing ' + key);
  }
  assert.ok(readmeSource.includes('Alt+Shift+G'));
  assert.ok(readmeSource.includes('outgoing.work.ink'));
  assert.ok(readmeSource.includes('blockDetections'));
  assert.ok(readmeSource.includes('## Repo agent'));
  assert.ok(readmeSource.includes('.agent/memory.json'));
  assert.ok(readmeSource.includes('node tools/agent-cli.mjs run'));
});

test('version is consistent across package.json, userscript, README and CHANGELOG', () => {
  const header = /@version\s+(\S+)/.exec(scriptSource);
  assert.equal(header[1], pkg.version);
  assert.equal(SCRIPT_VERSION, pkg.version);
  assert.ok(readmeSource.includes('Current version: ' + pkg.version));
  assert.match(changelogSource, new RegExp('^## ' + pkg.version.replace(/\./g, '\\.') + ' ', 'm'));
});

test('SHA256SUMS.txt matches the userscript', () => {
  const sums = fs
    .readFileSync(path.join(__dirname, 'SHA256SUMS.txt'), 'utf8')
    .replace(/\r\n/g, '\n')
    .trim()
    .split('\n');
  const line = sums.find((item) => item.endsWith('  workink-bypass.user.js'));
  assert.ok(line, 'SHA256SUMS.txt has no userscript line');
  const hash = crypto.createHash('sha256').update(scriptSource.replace(/\r\n/g, '\n'), 'utf8').digest('hex');
  assert.equal(line.split(/\s+/)[0], hash);
});

test('decodeDuf decodes a reversed base64 duf param', () => {
  const target = 'https://example.com/page?x=1&y=2';
  const link = 'https://work.ink/abc?duf=' + encodeURIComponent(makeDuf(target));
  assert.equal(decodeDuf(link), target);
});

test('decodeDuf decodes URL-safe base64', () => {
  const target = 'https://example.com/a?b=???&c=>>>';
  const link = 'https://work.ink/abc?duf=' + encodeURIComponent(makeDuf(target, true));
  assert.equal(decodeDuf(link), target);
});

test('decodeDuf falls back to plain base64 when the value is not reversed', () => {
  const target = 'https://example.com/plain';
  const plain = Buffer.from(target, 'utf8').toString('base64');
  const link = 'https://work.ink/abc?duf=' + encodeURIComponent(plain);
  assert.equal(decodeDuf(link), target);
});

test('decodeDuf resolves relative links with the base argument', () => {
  const target = 'https://example.com/rel';
  const link = '/direct/?duf=' + encodeURIComponent(makeDuf(target));
  assert.equal(decodeDuf(link, 'https://work.ink/abc'), target);
});

test('decodeDuf keeps the input when there is no duf param', () => {
  assert.equal(decodeDuf('https://work.ink/abc'), 'https://work.ink/abc');
});

test('decodeDuf keeps the input when duf is garbage', () => {
  const link = 'https://work.ink/abc?duf=not-base64!!';
  assert.equal(decodeDuf(link), link);
});

test('decodeDuf keeps the input when decoded text is not a URL', () => {
  const link = 'https://work.ink/abc?duf=' + encodeURIComponent(makeDuf('hello world'));
  assert.equal(decodeDuf(link), link);
});

test('decodeDuf handles a raw plus sign turned into a space by the query parser', () => {
  const target = 'https://example.com/?q=>>>';
  const duf = makeDuf(target);
  assert.ok(duf.includes('+'));
  const link = 'https://work.ink/abc?duf=' + duf;
  assert.equal(decodeDuf(link), target);
});

test('decodeOutgoingWorkInkUrl decodes query and path tokens', () => {
  const target = 'https://example.com/final?x=1&y=2';
  const token = makeOutgoingToken(target);
  assert.equal(decodeOutgoingWorkInkUrl('https://outgoing.work.ink/?url=' + token), target);
  assert.equal(decodeOutgoingWorkInkUrl('https://outgoing.work.ink/' + token), target);
  assert.equal(decodeOutgoingWorkInkUrl('https://outgoing.work.ink/url=' + token), target);
});

test('decodeOutgoingWorkInkUrl keeps other links and bad tokens', () => {
  const normal = 'https://work.ink/abc?duf=xyz';
  assert.equal(decodeOutgoingWorkInkUrl(normal), normal);
  assert.equal(
    decodeOutgoingWorkInkUrl('https://outgoing.work.ink/not-a-token!!'),
    'https://outgoing.work.ink/not-a-token!!'
  );
  assert.equal(decodeOutgoingWorkInkUrl('https://outgoing.work.ink/'), 'https://outgoing.work.ink/');
  assert.equal(decodeOutgoingWorkInkUrl(''), '');
  assert.equal(decodeOutgoingWorkInkUrl(null), null);
});

test('resolveDestination resolves duf, outgoing and nested links', () => {
  const target = 'https://example.com/page?x=1';
  const dufLink = 'https://work.ink/abc?duf=' + encodeURIComponent(makeDuf(target));
  assert.equal(resolveDestination(dufLink), target);

  const outgoing = 'https://outgoing.work.ink/?url=' + makeOutgoingToken(target);
  assert.equal(resolveDestination(outgoing), target);

  const nested = 'https://work.ink/abc?duf=' + encodeURIComponent(makeDuf(outgoing));
  assert.equal(resolveDestination(nested), target);

  assert.equal(resolveDestination('https://example.com/plain'), 'https://example.com/plain');
  assert.equal(resolveDestination(''), '');
});

test('classifyHost finds link, pass, click and direct hosts', () => {
  assert.equal(classifyHost('work.ink'), 'link');
  assert.equal(classifyHost('www.work.ink'), 'link');
  assert.equal(classifyHost('r.work.ink'), 'link');
  assert.equal(classifyHost('WORK.INK.'), 'link');
  assert.equal(classifyHost('workink.net'), 'link');
  assert.equal(classifyHost('www.workink.me'), 'link');
  assert.equal(classifyHost('pass.work.ink'), 'pass');
  assert.equal(classifyHost('workink.click'), 'click');
  assert.equal(classifyHost('a.workink.click'), 'click');
  assert.equal(classifyHost('outgoing.work.ink'), 'direct');
  assert.equal(classifyHost('example.com'), 'direct');
  assert.equal(classifyHost(''), 'direct');
  assert.equal(classifyHost(null), 'direct');
});

test('getDestinationUrl reads common payload fields', () => {
  assert.equal(getDestinationUrl({ url: 'https://a.test/' }), 'https://a.test/');
  assert.equal(getDestinationUrl({ destination: 'https://b.test/' }), 'https://b.test/');
  assert.equal(getDestinationUrl({ link: 'https://c.test/' }), 'https://c.test/');
  assert.equal(getDestinationUrl({ redirect: 'https://d.test/' }), 'https://d.test/');
  assert.equal(getDestinationUrl('https://e.test/'), 'https://e.test/');
  assert.equal(getDestinationUrl({}), '');
  assert.equal(getDestinationUrl(null), '');
  assert.equal(getDestinationUrl({ url: 123 }), '');
});

test('hasTypeName respects word boundaries', () => {
  assert.equal(hasTypeName("type: 'readArticles2'", 'readArticles'), false);
  assert.equal(hasTypeName("type: 'readArticles2'", 'readArticles2'), true);
  assert.equal(hasTypeName('switch (type) { case "norton": }', 'norton'), true);
  assert.equal(hasTypeName('operaGXpromo', 'operaGX'), false);
});

test('detectMonetizations finds known types in the monetization script', () => {
  const script =
    "if (type === 'norton') {} else if (type === 'betterdeals') {} else if (type === 'operaGX') {}";
  assert.deepEqual(detectMonetizations({ monetizationScript: script }), [
    'operaGX',
    'norton',
    'betterdeals',
  ]);
});

test('detectMonetizations does not treat readArticles2 as readArticles', () => {
  assert.deepEqual(detectMonetizations({ monetizationScript: "case 'readArticles2': run();" }), [
    'readArticles2',
  ]);
});

test('detectMonetizations returns both when both readArticles types are present', () => {
  assert.deepEqual(
    detectMonetizations({
      monetizationScript: "case 'readArticles': a(); case 'readArticles2': b();",
    }),
    ['readArticles', 'readArticles2']
  );
});

test('detectMonetizations reads payload arrays and keeps unknown types', () => {
  const payload = {
    monetizationScript: "case 'norton': case 'betterdeals':",
    monetizations: ['norton', 'newOffer', { type: 'survey' }, { name: 'betterdeals' }, { id: 22 }],
  };
  assert.deepEqual(detectMonetizations(payload), ['norton', 'betterdeals', 'newOffer', 'survey']);
});

test('detectMonetizations reads monetizationTypes and payload.script', () => {
  assert.deepEqual(
    detectMonetizations({
      script: "case 'pdfeditor':",
      monetizationTypes: ['externalArticles'],
    }),
    ['pdfeditor', 'externalArticles']
  );
});

test('detectMonetizations returns an empty list for empty input', () => {
  assert.deepEqual(detectMonetizations(null), []);
  assert.deepEqual(detectMonetizations({}), []);
});

test('buildMonetizationEvents returns the known sequences', () => {
  assert.deepEqual(buildMonetizationEvents('readArticles'), [
    { event: 'start', delay: 0 },
    { event: 'closeClicked', delay: 600 },
  ]);
  assert.deepEqual(buildMonetizationEvents('readArticles2'), [{ event: 'read', delay: 0 }]);
  assert.deepEqual(buildMonetizationEvents('browserExtension'), [{ event: 'start', delay: 0 }]);
  assert.deepEqual(buildMonetizationEvents('browserExtension2'), [{ event: 'start', delay: 0 }]);

  for (const type of ['operaGX', 'norton', 'externalArticles']) {
    assert.deepEqual(buildMonetizationEvents(type), [
      { event: 'start', delay: 0 },
      { event: 'installClicked', delay: 300 },
    ]);
  }

  for (const type of ['pdfeditor', 'betterdeals']) {
    assert.deepEqual(buildMonetizationEvents(type), [{ event: 'installed', delay: 0 }]);
  }
});

test('buildMonetizationEvents uses the full offer sequence for unknown types', () => {
  const events = buildMonetizationEvents('brandNewOffer');
  assert.deepEqual(events, FALLBACK_MONETIZATION_SEQUENCE);
  assert.deepEqual(
    events.map((step) => step.event),
    ['start', 'installClicked', 'installed']
  );
});

test('buildMonetizationEvents returns fresh objects', () => {
  const first = buildMonetizationEvents('pdfeditor');
  first[0].event = 'changed';
  assert.equal(buildMonetizationEvents('pdfeditor')[0].event, 'installed');
});

const BASE_TIMING = { socialDelay: 1200, monetizationDelay: 400 };

test('buildStepList builds social steps then monetization steps with delays', () => {
  const steps = buildStepList({
    config: { ...BASE_TIMING, skipSocials: true, skipMonetization: true },
    socials: [{ url: 'https://x.test/a' }, { url: 'https://x.test/b' }],
    monetizations: ['norton', 'betterdeals'],
  });

  assert.deepEqual(steps, [
    { kind: 'social', url: 'https://x.test/a', delay: 0 },
    { kind: 'social', url: 'https://x.test/b', delay: 1200 },
    { kind: 'monetization', type: 'norton', delay: 2800 },
    { kind: 'monetization', type: 'betterdeals', delay: 3200 },
  ]);
});

test('buildStepList skips socials when skipSocials is false', () => {
  const steps = buildStepList({
    config: { ...BASE_TIMING, skipSocials: false, skipMonetization: true },
    socials: [{ url: 'https://x.test/a' }],
    monetizations: ['norton', 'pdfeditor'],
  });

  assert.deepEqual(steps, [
    { kind: 'monetization', type: 'norton', delay: 400 },
    { kind: 'monetization', type: 'pdfeditor', delay: 800 },
  ]);
});

test('buildStepList skips monetizations when skipMonetization is false', () => {
  const steps = buildStepList({
    config: { ...BASE_TIMING, skipSocials: true, skipMonetization: false },
    socials: [{ url: 'https://x.test/a' }],
    monetizations: ['norton'],
  });

  assert.deepEqual(steps, [{ kind: 'social', url: 'https://x.test/a', delay: 0 }]);
});

test('buildStepList ignores socials without a url and empty input', () => {
  const steps = buildStepList({
    config: { ...BASE_TIMING, skipSocials: true, skipMonetization: true },
    socials: [{}, { url: '' }, { url: 'https://x.test/ok' }, null],
    monetizations: [''],
  });

  assert.deepEqual(steps, [{ kind: 'social', url: 'https://x.test/ok', delay: 0 }]);
  assert.deepEqual(buildStepList(), []);
  assert.deepEqual(buildStepList({ config: { skipSocials: true, skipMonetization: true } }), []);
});

test('buildStepList uses custom delays', () => {
  const steps = buildStepList({
    config: { skipSocials: true, skipMonetization: true, socialDelay: 50, monetizationDelay: 25 },
    socials: [{ url: 'https://x.test/a' }],
    monetizations: ['norton'],
  });

  assert.equal(steps[0].delay, 0);
  assert.equal(steps[1].delay, 75);
});

test('mergeConfig returns a copy of defaults when there are no overrides', () => {
  const merged = mergeConfig(DEFAULT_CONFIG, null);
  assert.deepEqual(merged, DEFAULT_CONFIG);
  assert.notEqual(merged, DEFAULT_CONFIG);
});

test('mergeConfig applies valid overrides and ignores unknown keys', () => {
  const merged = mergeConfig(DEFAULT_CONFIG, {
    debug: true,
    socialDelay: 2500,
    showStats: false,
    unknownKey: 'nope',
  });

  assert.equal(merged.debug, true);
  assert.equal(merged.socialDelay, 2500);
  assert.equal(merged.showStats, false);
  assert.equal('unknownKey' in merged, false);
  assert.equal(DEFAULT_CONFIG.debug, false);
});

test('mergeConfig keeps defaults for bad values', () => {
  const merged = mergeConfig(DEFAULT_CONFIG, {
    socialDelay: -5,
    monetizationDelay: 'abc',
    destinationRetries: Infinity,
    debug: null,
  });

  assert.equal(merged.socialDelay, DEFAULT_CONFIG.socialDelay);
  assert.equal(merged.monetizationDelay, DEFAULT_CONFIG.monetizationDelay);
  assert.equal(merged.destinationRetries, DEFAULT_CONFIG.destinationRetries);
  assert.equal(merged.debug, DEFAULT_CONFIG.debug);
});

test('mergeConfig converts stored string values', () => {
  const merged = mergeConfig(DEFAULT_CONFIG, {
    debug: 'false',
    showStats: '0',
    showBadge: 'true',
    socialDelay: '900',
  });

  assert.equal(merged.debug, false);
  assert.equal(merged.showStats, false);
  assert.equal(merged.showBadge, true);
  assert.equal(merged.socialDelay, 900);
});

test('parseBool handles booleans, numbers and stored strings', () => {
  assert.equal(parseBool(true, false), true);
  assert.equal(parseBool(false, true), false);
  assert.equal(parseBool(1, false), true);
  assert.equal(parseBool(0, true), false);
  assert.equal(parseBool('true', false), true);
  assert.equal(parseBool('yes', false), true);
  assert.equal(parseBool(' OFF ', true), false);
  assert.equal(parseBool('no', true), false);
  assert.equal(parseBool('', true), false);
  assert.equal(parseBool(undefined, true), true);
  assert.equal(parseBool(null, false), false);
});

test('mergeConfig accepts off and no as false strings', () => {
  const merged = mergeConfig(DEFAULT_CONFIG, {
    blockPopups: 'off',
    blockDetections: 'no',
    hidePaywall: 'OFF',
  });
  assert.equal(merged.blockPopups, false);
  assert.equal(merged.blockDetections, false);
  assert.equal(merged.hidePaywall, false);
});

test('formatStats counts social and ad steps', () => {
  assert.deepEqual(formatStats({ socials: 2, monetizations: 1 }), {
    socials: 2,
    monetizations: 1,
    total: 3,
    label: '3 skipped',
    detail: 'Social: 2 · Ads: 1',
  });
  assert.equal(formatStats({ socials: 0, monetizations: 0 }).label, '0 skipped');
  assert.equal(formatStats(null).total, 0);
  assert.equal(formatStats({ socials: -3, monetizations: '2' }).total, 2);
});

test('resolveBadgeVisible uses the saved choice before the default', () => {
  assert.equal(resolveBadgeVisible(true, null), true);
  assert.equal(resolveBadgeVisible(false, null), false);
  assert.equal(resolveBadgeVisible(true, '1'), false);
  assert.equal(resolveBadgeVisible(false, '0'), true);
  assert.equal(resolveBadgeVisible(true, '0'), true);
  assert.equal(resolveBadgeVisible(false, '1'), false);
  assert.equal(resolveBadgeVisible(false, true), false);
  assert.equal(resolveBadgeVisible(true, false), true);
});

test('shouldBlockPopupLink blocks ad hosts and blank tabs', () => {
  assert.equal(shouldBlockPopupLink('https://workink.click/abc', {}), true);
  assert.equal(shouldBlockPopupLink('https://pass.work.ink/xyz', {}), true);
  assert.equal(shouldBlockPopupLink('https://monocle.spur.us/check', {}), true);
  assert.equal(shouldBlockPopupLink('https://ads.example.net/offer', { target: '_blank' }), true);
  assert.equal(shouldBlockPopupLink('https://workink.click/abc', { target: '_blank' }), true);
});

test('shouldBlockPopupLink allows safe links and the destination', () => {
  assert.equal(shouldBlockPopupLink('', {}), false);
  assert.equal(shouldBlockPopupLink('#top', {}), false);
  assert.equal(shouldBlockPopupLink('javascript:void(0)', {}), false);
  assert.equal(shouldBlockPopupLink('https://ko-fi.com/ezurinho', { target: '_blank' }), false);
  assert.equal(shouldBlockPopupLink('https://github.com/ezurinho/workink-bypass', { target: '_blank' }), false);
  assert.equal(shouldBlockPopupLink('https://greasyfork.org/en/scripts/1', { target: '_blank' }), false);
  assert.equal(shouldBlockPopupLink('https://example.com/page', { target: '' }), false);
  assert.equal(
    shouldBlockPopupLink('https://example.com/page', {
      target: '_blank',
      destination: 'https://example.com/page',
    }),
    false
  );
  assert.equal(
    shouldBlockPopupLink('https://example.com/other', {
      target: '_blank',
      destination: 'https://example.com/page',
    }),
    true
  );
  assert.equal(shouldBlockPopupLink('/relative/path', { target: '_blank', base: 'https://work.ink/abc' }), true);
});

test('filterClientPacket drops check and detection packets', () => {
  assert.deepEqual(BLOCKED_CLIENT_PACKETS, [
    'c_adblocker_detected',
    'c_monocle',
    'c_env_check',
    'c_focus_lost',
    'c_bot_detected',
  ]);
  for (const type of BLOCKED_CLIENT_PACKETS) {
    const packet = JSON.stringify({ type, payload: {} });
    assert.equal(filterClientPacket(packet), null);
    assert.equal(filterClientPacket(packet, true), null);
    assert.equal(filterClientPacket(packet, false), packet);
  }
});

test('filterClientPacket keeps normal packets and unknown data', () => {
  const announce = JSON.stringify({ type: 'c_announce', payload: { linkCustom: 'abc' } });
  const ping = JSON.stringify({ type: 'c_ping', payload: {} });
  assert.equal(filterClientPacket(announce), announce);
  assert.equal(filterClientPacket(ping), ping);
  assert.equal(filterClientPacket('not json'), 'not json');
  assert.equal(filterClientPacket(''), '');
  assert.equal(filterClientPacket(null), null);
  const blob = { type: 'c_adblocker_detected' };
  assert.equal(filterClientPacket(blob), blob);
});

test('sanitizeServerMessage turns off isAdblockEnabled in link info', () => {
  const raw = JSON.stringify({
    type: 's_link_info',
    payload: { isAdblockEnabled: true, socials: [{ url: 'https://x.test/a' }] },
  });
  const cleaned = sanitizeServerMessage(raw);
  const parsed = JSON.parse(cleaned);
  assert.equal(parsed.payload.isAdblockEnabled, false);
  assert.deepEqual(parsed.payload.socials, [{ url: 'https://x.test/a' }]);
  assert.equal(sanitizeServerMessage(raw, false), raw);
});

test('sanitizeServerMessage leaves other messages alone', () => {
  const other = JSON.stringify({ type: 's_recaptcha_okay', payload: { isAdblockEnabled: true } });
  assert.equal(sanitizeServerMessage(other), other);
  const alreadyOk = JSON.stringify({ type: 's_link_info', payload: { isAdblockEnabled: false } });
  assert.equal(sanitizeServerMessage(alreadyOk), alreadyOk);
  assert.equal(sanitizeServerMessage('bad json'), 'bad json');
  assert.equal(sanitizeServerMessage(null), null);
  const emptyPayload = JSON.stringify({ type: 's_link_info', payload: null });
  assert.equal(sanitizeServerMessage(emptyPayload), emptyPayload);
});

test('buildTokenConfirm reads nested and flat tokens', () => {
  assert.deepEqual(buildTokenConfirm({ type: 'browserExtension', payload: { token: 'abc' } }), {
    type: 'browserExtension',
    token: 'abc',
  });
  assert.deepEqual(buildTokenConfirm({ payload: { token: 't1' } }), {
    type: 'browserExtension',
    token: 't1',
  });
  assert.deepEqual(buildTokenConfirm({ type: 'pdfeditor', token: 'flat' }), {
    type: 'pdfeditor',
    token: 'flat',
  });
  assert.equal(buildTokenConfirm({ type: 'norton', payload: {} }), null);
  assert.equal(buildTokenConfirm(null), null);
  assert.equal(buildTokenConfirm('token'), null);
});

test('readFrameText reads string, Blob and ArrayBuffer frames', async () => {
  const text = JSON.stringify({ type: 's_link_destination', payload: { url: 'https://example.com/' } });
  assert.equal(await readFrameText(text), text);
  assert.equal(await readFrameText(new Blob([text])), text);
  const bytes = new TextEncoder().encode(text);
  assert.equal(await readFrameText(bytes.buffer), text);
  assert.equal(await readFrameText(bytes), text);
  assert.equal(await readFrameText(null), '');
  assert.equal(await readFrameText(undefined), '');
});

test('getDestinationWaitMs returns a safe non-negative delay', () => {
  assert.equal(getDestinationWaitMs({ destinationDelay: 20000 }), 20000);
  assert.equal(getDestinationWaitMs({ destinationDelay: '5000' }), 5000);
  assert.equal(getDestinationWaitMs({ destinationDelay: 0 }), 0);
  assert.equal(getDestinationWaitMs({ destinationDelay: -10 }), 0);
  assert.equal(getDestinationWaitMs({ destinationDelay: 'abc' }), 0);
  assert.equal(getDestinationWaitMs(null), 0);
});

test('computeRemainingWait counts down and clamps', () => {
  assert.equal(computeRemainingWait(1000, 5000, 10000), 6000);
  assert.equal(computeRemainingWait(1000, 20000, 10000), 0);
  assert.equal(computeRemainingWait(5000, 1000, 10000), 10000);
  assert.equal(computeRemainingWait(1000, 2000, 0), 0);
  assert.equal(computeRemainingWait('bad', 2000, 5000), 5000);
});

test('formatCountdown shows seconds and minutes', () => {
  assert.equal(formatCountdown(0), '0s');
  assert.equal(formatCountdown(1), '1s');
  assert.equal(formatCountdown(1000), '1s');
  assert.equal(formatCountdown(20000), '20s');
  assert.equal(formatCountdown(59000), '59s');
  assert.equal(formatCountdown(60000), '1m 00s');
  assert.equal(formatCountdown(65000), '1m 05s');
  assert.equal(formatCountdown(-5), '0s');
  assert.equal(formatCountdown('bad'), '0s');
});

/* ------------------------------------------------------------------ *
 *  Repo agent
 * ------------------------------------------------------------------ */

function fakeCandidate(kind, base, context) {
  return {
    kind,
    context: context === undefined ? 'ctx' : context,
    title: 'Fix ' + kind,
    reason: 'test rule',
    base,
    expected: 'ok',
  };
}

function fakeStorage(initial) {
  const store = new Map(Object.entries(initial || {}));
  return {
    store,
    getItem: (key) => (store.has(key) ? store.get(key) : null),
    setItem: (key, value) => {
      store.set(key, String(value));
    },
    removeItem: (key) => {
      store.delete(key);
    },
  };
}

test('embedded agent core matches src/agent.js', () => {
  const coreSource = fs
    .readFileSync(path.join(__dirname, 'src', 'agent.js'), 'utf8')
    .replace(/\r\n/g, '\n')
    .trimEnd();
  const lines = scriptSource.replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((line) => line.trim() === '// >>> agent-core:start');
  const end = lines.findIndex((line, index) => index > start && line.trim() === '// <<< agent-core:end');
  assert.ok(start > 0 && end > start, 'agent core markers missing in the userscript');
  const body = lines
    .slice(start + 1, end)
    .filter((line) => !line.includes('Built from src/agent.js'))
    .map((line) => (line.startsWith('  ') ? line.slice(2) : line))
    .join('\n')
    .trimEnd();
  assert.equal(body, coreSource);
});

test('userscript exports the shared agent contract', () => {
  assert.ok(AGENT_CORE, 'embedded agent core is missing');
  for (const name of [
    'createAgent',
    'createBrowserAgent',
    'learn',
    'rate',
    'contextRate',
    'contextRecentRate',
    'contextEffectiveRate',
    'contextWeight',
    'recentRate',
    'effectiveRate',
    'confidence',
    'hitRate',
    'recentHitRate',
    'streakOf',
    'streakCaution',
    'winStreakBoost',
    'staleFactor',
    'contextAgeMs',
    'isContextStale',
    'trendOf',
    'isBlocked',
    'isCooledDown',
    'cooldownMs',
    'summarizeMemory',
    'formatReportLine',
    'streakPenalty',
  ]) {
    assert.equal(typeof AGENT_CORE[name], 'function', 'missing AGENT_CORE.' + name);
  }
  const agent = AGENT_CORE.createAgent({
    observe: () => ({ checks: [] }),
    rules: () => [],
    actions: {},
    loadMemory: () => null,
    saveMemory: () => {},
  });
  for (const name of ['observe', 'decide', 'act', 'learn', 'run_cycle', 'status']) {
    assert.equal(typeof agent[name], 'function', 'missing agent.' + name);
  }
  assert.equal(AGENT_CORE.MEMORY_VERSION, 1);
  assert.equal(AGENT_CORE.HISTORY_LIMIT, 200);
  assert.equal(AGENT_CORE.BLOCK_AFTER_FAILURES, 2);
  assert.equal(AGENT_CORE.COOLDOWN_MS, 30 * 60 * 1000);
  assert.equal(AGENT_CORE.COOLDOWN_MAX_MS, 24 * 60 * 60 * 1000);
  assert.equal(AGENT_CORE.RECENCY_ALPHA, 0.35);
  assert.equal(AGENT_CORE.CONFIDENCE_PRIOR, 4);
  assert.equal(AGENT_CORE.STREAK_PENALTY, 0.85);
  assert.equal(AGENT_CORE.WIN_STREAK_MIN, 4);
  assert.equal(AGENT_CORE.WIN_STREAK_BONUS, 0.05);
  assert.equal(AGENT_CORE.WIN_STREAK_BONUS_MAX, 0.15);
  assert.equal(AGENT_CORE.RECENT_HISTORY_WINDOW, 20);
  assert.equal(AGENT_CORE.STALE_AFTER_MS, 12 * 60 * 60 * 1000);
  assert.equal(AGENT_CORE.STALE_HALF_LIFE_MS, 3 * 24 * 60 * 60 * 1000);
  assert.equal(AGENT_CORE.CONTEXT_MAX_AGE_MS, 90 * 24 * 60 * 60 * 1000);
  assert.equal(AGENT_CORE.CONTEXT_WEIGHT, 0.5);
  assert.equal(AGENT_CORE.CONTEXT_RECENCY_WEIGHT, 0.4);
  assert.equal(AGENT_CORE.CONTEXT_RECENCY_MIN_TRIES, 4);
  assert.equal(AGENT_CORE.RECENCY_WEIGHT, 0.4);
});

test('settings panel has the light repo agent line', () => {
  assert.match(scriptSource, /class="agent"/);
  assert.match(scriptSource, /class="agent-line">agent: nothing to do · hit rate 0% \(0\/0\) · 0 blocked</);
  assert.match(scriptSource, /\.agent \{[\s\S]*?background: linear-gradient\(135deg, #ffffff 0%, #f3efff 100%\)/);
  assert.match(scriptSource, /window\.WorkinkBypassAgentRuntime = localAgent/);
  assert.match(scriptSource, /recordError\('websocket hook'/);
});

test('agent rate starts at 0.5 and scores use it', () => {
  const memory = core.createMemory();
  assert.equal(core.rate(memory, 'sync_version'), 0.5);
  assert.equal(core.hitRate(memory), 0);
  const ranked = core.rankCandidates(
    [{ kind: 'sync_version', context: 'version', title: 'Sync', base: 0.8 }],
    memory
  );
  assert.equal(ranked.length, 1);
  assert.equal(ranked[0].score, 0.5);
  assert.equal(ranked[0].base, 0.8);
  assert.equal(ranked[0].expected, '');
});

test('agent rate rises after wins and the chosen candidate changes', () => {
  let memory = core.createMemory();
  const docs = { kind: 'fix_docs', context: 'docs', title: 'Fix docs', base: 0.8 };
  const sums = { kind: 'refresh_checksums', context: 'SHA256SUMS.txt', title: 'Refresh sums', base: 0.75 };

  const first = core.rankCandidates([docs, sums], memory);
  assert.equal(first[0].kind, 'fix_docs');
  assert.equal(first[0].score, 0.5);
  assert.equal(first[1].score, 0.4688);

  for (let i = 0; i < 3; i += 1) {
    memory = core.learn(memory, sums, { ok: true, detail: 'refreshed' }, '2026-12-29T20:00:0' + i + 'Z');
  }
  memory = core.learn(memory, docs, { ok: false, detail: 'missing key' }, '2026-12-29T20:00:04Z');
  assert.equal(core.rate(memory, 'refresh_checksums'), 0.8);
  assert.equal(Math.round(core.rate(memory, 'fix_docs') * 10000) / 10000, 0.3333);
  assert.ok(core.recentRate(memory, 'refresh_checksums') > core.rate(memory, 'refresh_checksums'));
  assert.ok(core.recentRate(memory, 'fix_docs') < core.rate(memory, 'fix_docs'));

  const second = core.rankCandidates([docs, sums], memory);
  assert.equal(second[0].kind, 'refresh_checksums');
  assert.ok(second[0].score > first[1].score);
  assert.equal(second[0].score, 0.6516);
});

test('agent blocks an action after two failures for the same context and skips it', () => {
  let memory = core.createMemory();
  const candidate = fakeCandidate('fix_docs', 0.9, 'docs');
  memory = core.learn(memory, candidate, { ok: false, detail: 'still missing' }, '2026-12-29T20:00:00Z');
  assert.equal(core.isBlocked(memory, candidate), false);
  assert.equal(memory.blocked.length, 0);
  memory = core.learn(memory, candidate, { ok: false, detail: 'still missing' }, '2026-12-29T20:00:01Z');
  assert.equal(core.isBlocked(memory, candidate), true);
  assert.equal(memory.blocked.length, 1);
  assert.deepEqual(
    { kind: memory.blocked[0].kind, context: memory.blocked[0].context, failures: memory.blocked[0].failures },
    { kind: 'fix_docs', context: 'docs', failures: 2 }
  );
  assert.equal(core.isBlocked(memory, fakeCandidate('fix_docs', 0.9, 'other')), false);

  let acted = 0;
  let saved = memory;
  const agent = core.createAgent({
    observe: () => ({ checks: [] }),
    rules: () => [candidate],
    actions: {
      fix_docs: () => {
        acted += 1;
        return { ok: true, changed: [], detail: 'x' };
      },
    },
    loadMemory: () => saved,
    saveMemory: (next) => {
      saved = next;
    },
    now: () => '2026-12-29T20:00:02Z',
  });
  const report = agent.run_cycle();
  assert.equal(acted, 0);
  assert.equal(report.chosen, null);
  assert.equal(report.skipped_blocked.length, 1);
  assert.equal(report.report_line, 'agent: nothing to do · hit rate 0% (0/2) · 1 blocked');
});

test('a success clears a block and resets the failure streak', () => {
  let memory = core.createMemory();
  const candidate = fakeCandidate('sync_version', 0.95, 'version');
  memory = core.learn(memory, candidate, { ok: false }, '2026-12-29T20:00:00Z');
  memory = core.learn(memory, candidate, { ok: false }, '2026-12-29T20:00:01Z');
  assert.equal(core.isBlocked(memory, candidate), true);
  memory = core.learn(memory, candidate, { ok: true }, '2026-12-29T20:00:02Z');
  assert.equal(core.isBlocked(memory, candidate), false);
  assert.equal(memory.blocked.length, 0);
  const summary = core.summarizeMemory(memory);
  assert.equal(summary.wins, 1);
  assert.equal(summary.tries, 3);
  assert.equal(summary.blocked_count, 0);
  memory = core.learn(memory, candidate, { ok: false }, '2026-12-29T20:00:03Z');
  assert.equal(core.isBlocked(memory, candidate), false);
});

test('agent history is capped at 200 entries', () => {
  let memory = core.createMemory();
  const candidate = fakeCandidate('sync_version', 0.9, 'version');
  for (let i = 0; i < 205; i += 1) {
    memory = core.learn(memory, candidate, { ok: true, detail: 'ok ' + i });
  }
  assert.equal(memory.history.length, 200);
  assert.equal(memory.history[0].detail, 'ok 5');
  assert.equal(memory.stats.sync_version.tries, 205);
  assert.equal(memory.stats.sync_version.wins, 205);
});

test('agent memory persists across runs with the same stats', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wi-agent-mem-'));
  try {
    const file = path.join(dir, 'memory.json');
    const makeAgent = () =>
      core.createAgent({
        observe: () => ({ checks: [] }),
        rules: () => [fakeCandidate('refresh_checksums', 0.8, 'SHA256SUMS.txt')],
        actions: {
          refresh_checksums: () => ({ ok: true, changed: ['SHA256SUMS.txt'], detail: 'refreshed' }),
        },
        loadMemory: () => (fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null),
        saveMemory: (memory) => fs.writeFileSync(file, JSON.stringify(memory)),
        now: () => '2026-12-29T20:00:00Z',
      });
    const first = makeAgent().run_cycle();
    assert.equal(first.result.ok, true);
    const second = makeAgent().status();
    assert.equal(second.wins, 1);
    assert.equal(second.tries, 1);
    assert.equal(second.hit_rate, 1);
    assert.equal(second.per_kind.refresh_checksums.wins, 1);
    assert.equal(second.last.kind, 'refresh_checksums');
    const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(onDisk.version, 1);
    assert.equal(onDisk.stats.refresh_checksums.wins, 1);
    assert.equal(onDisk.history.length, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('dry run decides and reports without acting or learning', () => {
  let acts = 0;
  let saves = 0;
  let memory = core.createMemory();
  const candidate = fakeCandidate('sync_version', 0.95, 'version');
  const agent = core.createAgent({
    observe: () => ({ checks: [{ name: 'version_consistency', ok: false, detail: 'mismatch' }] }),
    rules: () => [candidate],
    actions: {
      sync_version: () => {
        acts += 1;
        return { ok: true, changed: ['README.md'], detail: 'synced' };
      },
    },
    loadMemory: () => memory,
    saveMemory: (next) => {
      saves += 1;
      memory = next;
    },
    now: () => '2026-12-29T20:00:00Z',
  });
  const report = agent.run_cycle({ dryRun: true });
  assert.equal(acts, 0);
  assert.equal(saves, 0);
  assert.equal(memory.history.length, 0);
  assert.equal(report.chosen.kind, 'sync_version');
  assert.equal(report.result, null);
  assert.equal(report.report_line, 'agent: Fix sync_version · hit rate 0% (0/0) · 0 blocked');
  assert.equal(report.memory.tries, 0);
});

test('report line matches the shared format', () => {
  let memory = core.createMemory();
  const candidate = fakeCandidate('sync_version', 0.95, 'version');
  memory = core.learn(memory, candidate, { ok: true }, '2026-12-29T20:00:00Z');
  memory = core.learn(memory, candidate, { ok: true }, '2026-12-29T20:00:01Z');
  memory = core.learn(memory, candidate, { ok: false }, '2026-12-29T20:00:02Z');
  assert.equal(
    core.formatReportLine('Sync version strings', memory),
    'agent: Sync version strings · hit rate 67% (2/3) · 0 blocked'
  );
  assert.equal(core.formatReportLine('', memory), 'agent: nothing to do · hit rate 67% (2/3) · 0 blocked');
});

test('normalizeMemory repairs odd data and keeps the schema', () => {
  const memory = core.normalizeMemory({
    version: 99,
    stats: { fix_docs: { wins: 2, losses: '1', tries: 1, last: '2026-12-29T20:00:00Z' }, bad: null },
    blocked: [
      { kind: 'fix_docs', context: 'docs', failures: 1, since: 'x' },
      { kind: 'fix_docs', context: 'docs', failures: 2, since: 'y' },
      { kind: 'sync_version', context: 'version', failures: 2 },
    ],
    history: [{ ts: 't', kind: 'fix_docs', context: 'docs', score: 0.5, ok: false, detail: 'd' }, null, { kind: '' }],
  });
  assert.equal(memory.version, 1);
  assert.deepEqual(memory.stats.fix_docs, {
    wins: 2,
    losses: 1,
    tries: 3,
    last: '2026-12-29T20:00:00Z',
    ema: 0.6,
    streak: 0,
  });
  assert.deepEqual(memory.stats.bad, { wins: 0, losses: 0, tries: 0, last: null, ema: 0.5, streak: 0 });
  assert.equal(memory.blocked.length, 2);
  assert.equal(memory.blocked[0].failures, 2);
  assert.equal('retry_after' in memory.blocked[0], true);
  assert.equal(memory.history.length, 1);
  assert.equal(memory.history[0].kind, 'fix_docs');
  assert.equal(memory.contexts.fix_docs.docs.tries, 1);
  assert.equal(memory.contexts.fix_docs.docs.losses, 1);
});

test('agent context-aware rate prefers the proven context', () => {
  let memory = core.createMemory();
  const good = fakeCandidate('fix_docs', 0.8, 'docs');
  const bad = fakeCandidate('fix_docs', 0.8, 'other');
  for (let i = 0; i < 3; i += 1) {
    memory = core.learn(memory, good, { ok: true }, '2026-12-29T20:00:0' + i + 'Z');
  }
  assert.equal(core.rate(memory, 'fix_docs'), 0.8);
  assert.equal(Math.round(core.contextRate(memory, 'fix_docs', 'docs') * 10000) / 10000, 0.8);
  assert.equal(core.contextRate(memory, 'fix_docs', 'other'), 0.5);
  const ranked = core.rankCandidates([bad, good], memory);
  assert.equal(ranked[0].context, 'docs');
  assert.ok(ranked[0].learned_rate > ranked[1].learned_rate);
  assert.ok(ranked[0].score > ranked[1].score);
});

test('agent context weight grows with context confidence', () => {
  let memory = core.createMemory();
  const docs = fakeCandidate('fix_docs', 0.8, 'docs');
  for (let i = 0; i < 4; i += 1) {
    memory = core.learn(memory, docs, { ok: true }, '2026-12-29T20:00:0' + i + 'Z');
  }
  const newWeight = core.contextWeight(memory, 'fix_docs', 'new');
  const docsWeight = core.contextWeight(memory, 'fix_docs', 'docs');
  assert.equal(newWeight, 0.25);
  assert.ok(docsWeight > newWeight, 'proven context gets more weight');
  assert.ok(docsWeight < 0.5, 'context weight stays below the cap');
  assert.ok(Math.abs(docsWeight - (0.5 * 5) / 6) < 1e-9);
  const kindRate = core.rate(memory, 'fix_docs');
  const recent = core.recentRate(memory, 'fix_docs');
  const round4 = (value) => Math.round(value * 10000) / 10000;
  const expectedNew = round4(0.6 * ((1 - newWeight) * kindRate + newWeight * 0.5) + 0.4 * recent);
  const effectiveNew = core.effectiveRate(memory, 'fix_docs', 'new');
  const effectiveDocs = core.effectiveRate(memory, 'fix_docs', 'docs');
  assert.equal(effectiveNew, expectedNew);
  assert.ok(effectiveNew > 0.78, 'new context leans on the kind rate');
  assert.ok(effectiveDocs > effectiveNew, 'proven context still wins');
});

test('agent context weight fades with context age', () => {
  let memory = core.createMemory();
  const old = fakeCandidate('fix_docs', 0.8, 'old');
  const other = fakeCandidate('fix_docs', 0.8, 'other');
  for (let i = 0; i < 4; i += 1) {
    memory = core.learn(memory, old, { ok: true }, '2026-12-29T20:00:0' + i + 'Z');
  }
  memory = core.learn(memory, other, { ok: false }, '2027-01-18T20:00:00Z');
  const now = '2027-01-18T21:00:00Z';
  const freshWeight = core.contextWeight(memory, 'fix_docs', 'old', '2026-12-29T20:00:04Z');
  const staleWeight = core.contextWeight(memory, 'fix_docs', 'old', now);
  assert.ok(Math.abs(freshWeight - (0.5 * 5) / 6) < 1e-9);
  assert.ok(staleWeight < freshWeight);
  assert.ok(staleWeight < 0.01);
  assert.equal(core.contextWeight(memory, 'fix_docs', 'new', now), 0.25);
  const kindRate = core.rate(memory, 'fix_docs');
  const ctxRate = core.contextEffectiveRate(memory, 'fix_docs', 'old');
  const recent = core.recentRate(memory, 'fix_docs');
  const expected = Math.round((0.6 * ((1 - staleWeight) * kindRate + staleWeight * ctxRate) + 0.4 * recent) * 10000) / 10000;
  const staleEffective = core.effectiveRate(memory, 'fix_docs', 'old', now);
  const noDecayEffective = core.effectiveRate(memory, 'fix_docs', 'old');
  assert.equal(staleEffective, expected);
  assert.ok(staleEffective < noDecayEffective, 'stale context loses its pull');
  assert.ok(staleEffective > 0.5);
});

test('agent context recency reacts after four tries', () => {
  let memory = core.createMemory();
  const docs = fakeCandidate('fix_docs', 0.8, 'docs');
  for (let i = 0; i < 3; i += 1) {
    memory = core.learn(memory, docs, { ok: true }, '2026-12-29T20:00:0' + i + 'Z');
  }
  assert.equal(core.contextEffectiveRate(memory, 'fix_docs', 'docs'), core.contextRate(memory, 'fix_docs', 'docs'));
  memory = core.learn(memory, docs, { ok: true }, '2026-12-29T20:00:03Z');
  const laplaceBefore = core.contextRate(memory, 'fix_docs', 'docs');
  const recentBefore = core.contextRecentRate(memory, 'fix_docs', 'docs');
  const effectiveBefore = core.contextEffectiveRate(memory, 'fix_docs', 'docs');
  assert.equal(Math.round(laplaceBefore * 10000) / 10000, 0.8333);
  assert.ok(recentBefore > laplaceBefore);
  assert.equal(effectiveBefore, Math.round((0.6 * laplaceBefore + 0.4 * recentBefore) * 10000) / 10000);
  assert.ok(effectiveBefore > laplaceBefore);

  memory = core.learn(memory, docs, { ok: false }, '2026-12-29T20:00:04Z');
  const laplaceAfter = core.contextRate(memory, 'fix_docs', 'docs');
  const effectiveAfter = core.contextEffectiveRate(memory, 'fix_docs', 'docs');
  assert.ok(effectiveAfter < laplaceAfter, 'context recency drops faster');
  assert.ok(effectiveBefore - effectiveAfter > laplaceBefore - laplaceAfter);
  const weight = core.contextWeight(memory, 'fix_docs', 'docs');
  const expected = Math.round(
    (0.6 * ((1 - weight) * core.rate(memory, 'fix_docs') + weight * effectiveAfter) +
      0.4 * core.recentRate(memory, 'fix_docs')) *
      10000
  ) / 10000;
  assert.equal(core.effectiveRate(memory, 'fix_docs', 'docs'), expected);
});

test('agent recency rate reacts faster than the Laplace rate', () => {
  let memory = core.createMemory();
  const candidate = fakeCandidate('sync_version', 0.9, 'version');
  for (let i = 0; i < 4; i += 1) {
    memory = core.learn(memory, candidate, { ok: true }, '2026-12-29T20:00:0' + i + 'Z');
  }
  const recentBefore = core.recentRate(memory, 'sync_version');
  const laplaceBefore = core.rate(memory, 'sync_version');
  assert.ok(recentBefore > laplaceBefore);
  memory = core.learn(memory, candidate, { ok: false }, '2026-12-29T20:00:05Z');
  const recentAfter = core.recentRate(memory, 'sync_version');
  const laplaceAfter = core.rate(memory, 'sync_version');
  assert.ok(recentAfter < recentBefore);
  assert.ok(laplaceAfter < laplaceBefore);
  assert.ok(recentBefore - recentAfter > laplaceBefore - laplaceAfter, 'recent rate drops faster');
  memory = core.learn(memory, candidate, { ok: true }, '2026-12-29T20:00:06Z');
  assert.ok(core.recentRate(memory, 'sync_version') > recentAfter, 'recent rate recovers faster');
});

test('agent failure streak counter resets on success', () => {
  let memory = core.createMemory();
  const candidate = fakeCandidate('refresh_checksums', 0.8, 'SHA256SUMS.txt');
  memory = core.learn(memory, candidate, { ok: false }, '2026-12-29T20:00:00Z');
  assert.equal(memory.stats.refresh_checksums.streak, 1);
  assert.equal(memory.contexts.refresh_checksums['SHA256SUMS.txt'].streak, 1);
  memory = core.learn(memory, candidate, { ok: false }, '2026-12-29T20:00:01Z');
  assert.equal(memory.stats.refresh_checksums.streak, 2);
  assert.equal(core.isBlocked(memory, candidate, '2026-12-29T20:00:02Z'), true);
  memory = core.learn(memory, candidate, { ok: true }, '2026-12-29T20:00:03Z');
  assert.equal(memory.stats.refresh_checksums.streak, 0);
  assert.equal(memory.contexts.refresh_checksums['SHA256SUMS.txt'].streak, 0);
  assert.equal(core.isBlocked(memory, candidate, '2026-12-29T20:00:04Z'), false);
  memory = core.learn(memory, candidate, { ok: false }, '2026-12-29T20:00:05Z');
  assert.equal(memory.stats.refresh_checksums.streak, 1);
  assert.equal(core.isBlocked(memory, candidate, '2026-12-29T20:00:06Z'), false);
});

test('agent win streaks track current and best runs per kind and context', () => {
  let memory = core.createMemory();
  const sync = fakeCandidate('sync_version', 0.95, 'version');
  const other = fakeCandidate('sync_version', 0.95, 'other');
  memory = core.learn(memory, sync, { ok: true }, '2026-12-29T20:00:00Z');
  memory = core.learn(memory, sync, { ok: true }, '2026-12-29T20:00:01Z');
  memory = core.learn(memory, sync, { ok: true }, '2026-12-29T20:00:02Z');
  let summary = core.summarizeMemory(memory);
  assert.equal(summary.per_kind.sync_version.win_streak, 3);
  assert.equal(summary.per_kind.sync_version.best_win_streak, 3);
  assert.equal(summary.per_kind.sync_version.contexts.version.win_streak, 3);
  assert.equal(summary.per_kind.sync_version.contexts.version.best_win_streak, 3);

  memory = core.learn(memory, sync, { ok: false }, '2026-12-29T20:00:03Z');
  summary = core.summarizeMemory(memory);
  assert.equal(summary.per_kind.sync_version.win_streak, 0);
  assert.equal(summary.per_kind.sync_version.best_win_streak, 3);
  assert.equal(summary.per_kind.sync_version.contexts.version.win_streak, 0);
  assert.equal(summary.per_kind.sync_version.contexts.version.best_win_streak, 3);

  memory = core.learn(memory, other, { ok: true }, '2026-12-29T20:00:04Z');
  summary = core.summarizeMemory(memory);
  assert.equal(summary.per_kind.sync_version.win_streak, 1);
  assert.equal(summary.per_kind.sync_version.contexts.version.win_streak, 0);
  assert.equal(summary.per_kind.sync_version.contexts.other.win_streak, 1);
  assert.equal(summary.per_kind.sync_version.contexts.other.best_win_streak, 1);

  memory = core.learn(memory, sync, { ok: true }, '2026-12-29T20:00:05Z');
  summary = core.summarizeMemory(memory);
  assert.equal(summary.per_kind.sync_version.win_streak, 2);
  assert.equal(summary.per_kind.sync_version.best_win_streak, 3);
  assert.equal(summary.per_kind.sync_version.contexts.version.win_streak, 1);
});

test('agent failure streak penalty compounds and resets on success', () => {
  let memory = core.createMemory();
  const first = fakeCandidate('fix_docs', 0.9, 'docs');
  const second = fakeCandidate('fix_docs', 0.9, 'other');
  assert.equal(core.streakPenalty(0), 1);
  assert.equal(core.streakPenalty(1), 0.85);
  assert.ok(Math.abs(core.streakPenalty(2) - 0.7225) < 1e-9);
  assert.equal(core.streakPenalty(6), core.streakPenalty(4));
  memory = core.learn(memory, first, { ok: false }, '2026-12-29T20:00:00Z');
  let ranked = core.rankCandidates([first], memory);
  assert.equal(ranked[0].streak, 1);
  assert.equal(ranked[0].score, Math.round(core.scoreCandidate(0.9, ranked[0].learned_rate) * 0.85 * 10000) / 10000);
  memory = core.learn(memory, second, { ok: false }, '2026-12-29T20:00:01Z');
  ranked = core.rankCandidates([second], memory);
  assert.equal(ranked[0].streak, 2);
  assert.equal(ranked[0].caution, true);
  const expected = Math.round(core.scoreCandidate(0.9, ranked[0].learned_rate) * core.streakPenalty(2) * 10000) / 10000;
  assert.equal(ranked[0].score, expected);
  assert.ok(
    ranked[0].score <
      Math.round(core.scoreCandidate(0.9, ranked[0].learned_rate) * core.streakPenalty(1) * 10000) / 10000
  );
  memory = core.learn(memory, second, { ok: true }, '2026-12-29T20:00:02Z');
  ranked = core.rankCandidates([second], memory);
  assert.equal(ranked[0].streak, 0);
  assert.equal(ranked[0].caution, false);
  assert.equal(ranked[0].score, core.scoreCandidate(0.9, ranked[0].learned_rate));
});

test('agent failure caution fades with age', () => {
  let memory = core.createMemory();
  const candidate = fakeCandidate('fix_docs', 0.9, 'docs');
  memory = core.learn(memory, candidate, { ok: false }, '2026-12-29T20:00:00Z');
  const soon = '2026-12-29T21:00:00Z';
  const later = '2027-01-02T08:00:00Z';
  assert.equal(core.streakCaution(memory, 'fix_docs', 'docs', soon), 0.85);
  assert.equal(core.staleFactor(memory, 'fix_docs', later), 0.5);
  assert.equal(core.streakCaution(memory, 'fix_docs', 'docs', later), 0.925);
  const rankedSoon = core.rankCandidates([candidate], memory, { now: soon });
  assert.equal(
    rankedSoon[0].score,
    Math.round(core.scoreCandidate(0.9, rankedSoon[0].learned_rate) * 0.85 * 10000) / 10000
  );
  const rankedLater = core.rankCandidates([candidate], memory, { now: later });
  assert.equal(
    rankedLater[0].score,
    Math.round(core.scoreCandidate(0.9, rankedLater[0].learned_rate) * 0.925 * 10000) / 10000
  );
  assert.ok(rankedLater[0].score > rankedSoon[0].score);

  memory = core.learn(memory, candidate, { ok: false }, '2026-12-29T20:00:01Z');
  assert.equal(core.streakCaution(memory, 'fix_docs', 'docs', '2026-12-29T20:10:00Z', true), 0.85);
  assert.equal(core.streakCaution(memory, 'fix_docs', 'docs', '2027-01-02T08:00:01Z', true), 0.925);
  assert.ok(Math.abs(core.streakCaution(memory, 'fix_docs', 'other', '2026-12-29T20:10:00Z') - 0.7225) < 1e-9);
});

test('agent win streak momentum boosts proven actions and fades with age', () => {
  let memory = core.createMemory();
  const candidate = fakeCandidate('sync_version', 0.9, 'version');
  assert.equal(core.winStreakBoost(memory, 'sync_version', 'version'), 1);
  for (let i = 0; i < 3; i += 1) {
    memory = core.learn(memory, candidate, { ok: true }, '2026-12-29T20:00:0' + i + 'Z');
  }
  assert.equal(core.winStreakBoost(memory, 'sync_version', 'version'), 1);
  const three = core.rankCandidates([candidate], memory, { now: '2026-12-29T21:00:00Z' });
  assert.equal(three[0].score, core.scoreCandidate(0.9, three[0].learned_rate));

  memory = core.learn(memory, candidate, { ok: true }, '2026-12-29T20:00:03Z');
  assert.equal(core.winStreakBoost(memory, 'sync_version', 'version', '2026-12-29T21:00:00Z'), 1.05);
  const four = core.rankCandidates([candidate], memory, { now: '2026-12-29T21:00:00Z' });
  assert.equal(
    four[0].score,
    Math.round(core.scoreCandidate(0.9, four[0].learned_rate) * 1.05 * 10000) / 10000
  );
  memory = core.learn(memory, candidate, { ok: true }, '2026-12-29T20:00:04Z');
  assert.equal(core.winStreakBoost(memory, 'sync_version', 'version'), 1.1);
  memory = core.learn(memory, candidate, { ok: true }, '2026-12-29T20:00:05Z');
  assert.equal(core.winStreakBoost(memory, 'sync_version', 'version'), 1.15);
  memory = core.learn(memory, candidate, { ok: true }, '2026-12-29T20:00:06Z');
  assert.equal(core.winStreakBoost(memory, 'sync_version', 'version'), 1.15);

  const later = '2027-01-02T08:00:06Z';
  assert.equal(core.staleFactor(memory, 'sync_version', later), 0.5);
  assert.equal(core.winStreakBoost(memory, 'sync_version', 'version', later), 1.075);
  const faded = core.rankCandidates([candidate], memory, { now: later });
  assert.equal(
    faded[0].score,
    Math.round(core.scoreCandidate(0.9, faded[0].learned_rate) * 1.075 * 10000) / 10000
  );
  memory = core.learn(memory, candidate, { ok: false }, '2026-12-29T20:00:07Z');
  assert.equal(core.winStreakBoost(memory, 'sync_version', 'version'), 1);
});

test('agent marks stale memory contexts older than ninety days', () => {
  assert.equal(core.CONTEXT_MAX_AGE_MS, 90 * 24 * 60 * 60 * 1000);
  const oldStat = { wins: 1, losses: 0, tries: 1, last: '2026-01-01T00:00:00Z', ema: 0.7, streak: 0 };
  const freshStat = { wins: 1, losses: 0, tries: 1, last: '2026-12-30T00:00:00Z', ema: 0.7, streak: 0 };
  const now = '2026-12-31T00:00:00Z';
  assert.equal(core.isContextStale(oldStat, now), true);
  assert.equal(core.isContextStale(freshStat, now), false);
  assert.equal(core.isContextStale(oldStat, now, 400 * 24 * 60 * 60 * 1000), false);
  assert.equal(core.isContextStale({ wins: 0, losses: 0, tries: 0, last: null }, now), false);
  assert.equal(core.isContextStale(oldStat, null), false);
  assert.equal(core.contextAgeMs(oldStat, now), 364 * 24 * 60 * 60 * 1000);
  assert.equal(core.contextAgeMs(freshStat, now), 24 * 60 * 60 * 1000);
});

test('agent status reports trend and last failure per kind and context', () => {
  assert.equal(core.trendOf(0.4, 0.4873), 'up');
  assert.equal(core.trendOf(0.6, 0.5), 'down');
  assert.equal(core.trendOf(0.5, 0.51), 'flat');
  assert.equal(core.trendOf(0.5, 0.49), 'flat');
  let memory = core.createMemory();
  const candidate = fakeCandidate('fix_docs', 0.8, 'docs');
  memory = core.learn(memory, candidate, { ok: false, detail: 'missing key' }, '2026-12-29T20:00:00Z');
  memory = core.learn(memory, candidate, { ok: false, detail: 'still missing' }, '2026-12-29T20:00:01Z');
  memory = core.learn(memory, candidate, { ok: true, detail: 'fixed' }, '2026-12-29T20:00:02Z');
  const summary = core.summarizeMemory(memory);
  assert.equal(summary.per_kind.fix_docs.trend, 'up');
  assert.equal(summary.per_kind.fix_docs.contexts.docs.trend, 'up');
  assert.equal(summary.per_kind.fix_docs.last_failure.ts, '2026-12-29T20:00:01Z');
  assert.equal(summary.per_kind.fix_docs.last_failure.context, 'docs');
  assert.equal(summary.per_kind.fix_docs.last_failure.detail, 'still missing');
  assert.equal(summary.per_kind.fix_docs.contexts.docs.last_failure.detail, 'still missing');
  const clean = core.summarizeMemory(core.createMemory());
  assert.equal(Object.keys(clean.per_kind).length, 0);
});

test('agent verifies action results and learns from a failed check', () => {
  let memory = core.createMemory();
  let acts = 0;
  const candidate = fakeCandidate('fix_docs', 0.9, 'docs');
  const makeAgent = (verdict) =>
    core.createAgent({
      observe: () => ({ checks: [{ name: 'docs_readme', ok: false, detail: 'still broken' }] }),
      rules: () => [candidate],
      actions: {
        fix_docs: () => {
          acts += 1;
          return { ok: true, changed: ['README.md'], detail: 'claimed fix' };
        },
      },
      verify: () => verdict,
      loadMemory: () => memory,
      saveMemory: (next) => {
        memory = next;
      },
      now: () => '2026-12-29T20:00:00Z',
    });
  const first = makeAgent({ ok: false, detail: 'docs_readme still fails' }).run_cycle();
  assert.equal(acts, 1);
  assert.equal(first.result.ok, false);
  assert.match(first.result.detail, /verification failed: docs_readme still fails/);
  assert.match(first.result.detail, /claimed fix/);
  assert.deepEqual(first.result.changed, ['README.md']);
  assert.equal(memory.stats.fix_docs.losses, 1);
  assert.equal(memory.stats.fix_docs.wins, 0);
  assert.equal(memory.history[0].ok, false);
  assert.equal(first.report_line, 'agent: Fix fix_docs · hit rate 0% (0/1) · 0 blocked');

  const second = makeAgent({ ok: false, detail: 'docs_readme still fails' }).run_cycle();
  assert.equal(second.result.ok, false);
  assert.equal(memory.blocked.length, 1);
  assert.equal(memory.blocked[0].kind, 'fix_docs');
  assert.equal(memory.blocked[0].failures, 2);
  assert.match(memory.blocked[0].detail, /verification failed: docs_readme still fails/);

  const third = makeAgent({ ok: false, detail: 'docs_readme still fails' }).run_cycle();
  assert.equal(third.chosen, null);
  assert.equal(third.skipped_blocked.length, 1);

  let okMemory = core.createMemory();
  const passing = core.createAgent({
    observe: () => ({ checks: [{ name: 'docs_readme', ok: true, detail: 'fixed' }] }),
    rules: () => [candidate],
    actions: { fix_docs: () => ({ ok: true, changed: ['README.md'], detail: 'fixed docs' }) },
    verify: () => ({ ok: true, detail: 'docs_readme passes' }),
    loadMemory: () => okMemory,
    saveMemory: (next) => {
      okMemory = next;
    },
    now: () => '2026-12-29T20:00:00Z',
  });
  const okReport = passing.run_cycle();
  assert.equal(okReport.result.ok, true);
  assert.equal(okReport.result.detail, 'fixed docs');
  assert.equal(okMemory.stats.fix_docs.wins, 1);
  assert.equal(okMemory.history[0].ok, true);
});

test('agent cooldown blocks a failed action, then allows one retry with a longer cooldown', () => {
  let memory = core.createMemory();
  const candidate = fakeCandidate('fix_docs', 0.9, 'docs');
  memory = core.learn(memory, candidate, { ok: false }, '2026-12-29T20:00:00Z');
  memory = core.learn(memory, candidate, { ok: false }, '2026-12-29T20:00:01Z');
  assert.equal(memory.blocked.length, 1);
  assert.equal(memory.blocked[0].failures, 2);
  assert.equal(memory.blocked[0].retry_after, '2026-12-29T20:30:01.000Z');
  assert.equal(core.isBlocked(memory, candidate, '2026-12-29T20:10:00Z'), true);
  assert.equal(core.isCooledDown(memory, candidate, '2026-12-29T20:10:00Z'), false);
  assert.equal(core.isBlocked(memory, candidate, '2026-12-29T20:30:01Z'), false);
  assert.equal(core.isCooledDown(memory, candidate, '2026-12-29T20:30:01Z'), true);
  memory = core.learn(memory, candidate, { ok: false }, '2026-12-29T20:30:02Z');
  assert.equal(memory.blocked[0].failures, 3);
  assert.equal(memory.blocked[0].retry_after, '2026-12-29T21:30:02.000Z');
  assert.equal(core.isBlocked(memory, candidate, '2026-12-29T21:00:00Z'), true);
  assert.equal(core.isBlocked(memory, candidate, '2026-12-29T21:30:02Z'), false);
  assert.equal(core.cooldownMs(2), 30 * 60 * 1000);
  assert.equal(core.cooldownMs(3), 60 * 60 * 1000);
  assert.equal(core.cooldownMs(20), 24 * 60 * 60 * 1000);
  memory = core.learn(memory, candidate, { ok: true }, '2026-12-29T21:30:03Z');
  assert.equal(memory.blocked.length, 0);
});

test('agent explores a lower-ranked action when the top one is blocked', () => {
  let memory = core.createMemory();
  const top = fakeCandidate('fix_docs', 0.9, 'docs');
  const low = fakeCandidate('write_round_notes', 0.5, 'docs/research/round-1.4.0.md');
  memory = core.learn(memory, top, { ok: false }, '2026-12-29T20:00:00Z');
  memory = core.learn(memory, top, { ok: false }, '2026-12-29T20:00:01Z');
  const acted = [];
  const agent = core.createAgent({
    observe: () => ({ checks: [] }),
    rules: () => [top, low],
    actions: {
      fix_docs: () => {
        acted.push('fix_docs');
        return { ok: true, changed: [], detail: 'x' };
      },
      write_round_notes: () => {
        acted.push('write_round_notes');
        return { ok: true, changed: ['notes'], detail: 'wrote notes' };
      },
    },
    loadMemory: () => memory,
    saveMemory: (next) => {
      memory = next;
    },
    now: () => '2026-12-29T20:00:02Z',
  });
  const report = agent.run_cycle();
  assert.deepEqual(acted, ['write_round_notes']);
  assert.equal(report.explored, true);
  assert.equal(report.chosen.kind, 'write_round_notes');
  assert.equal(report.skipped_blocked.length, 1);
  assert.equal(report.skipped_blocked[0].kind, 'fix_docs');
  assert.equal(report.report_line, 'agent: Fix write_round_notes · hit rate 33% (1/3) · 1 blocked');
});

test('agent prefers a healthy action over a cooled-down retry and retries when alone', () => {
  let memory = core.createMemory();
  const old = fakeCandidate('fix_docs', 0.9, 'docs');
  const fresh = fakeCandidate('refresh_checksums', 0.6, 'SHA256SUMS.txt');
  memory = core.learn(memory, old, { ok: false }, '2026-12-29T20:00:00Z');
  memory = core.learn(memory, old, { ok: false }, '2026-12-29T20:00:01Z');
  const later = '2026-12-29T20:30:01Z';
  const ranked = core.rankCandidates([old, fresh], memory, { now: later });
  assert.equal(ranked.find((item) => item.kind === 'fix_docs').retry, true);
  assert.equal(ranked[0].kind, 'refresh_checksums');
  const rankedAlone = core.rankCandidates([old], memory, { now: later });
  assert.equal(rankedAlone.length, 1);
  assert.equal(rankedAlone[0].retry, true);
  assert.ok(rankedAlone[0].score < core.scoreCandidate(0.9, rankedAlone[0].learned_rate));
});

test('agent status shows per-kind confidence, recent rate, streak and contexts', () => {
  let memory = core.createMemory();
  const sync = fakeCandidate('sync_version', 0.95, 'version');
  const docs = fakeCandidate('fix_docs', 0.8, 'docs');
  memory = core.learn(memory, sync, { ok: true }, '2026-12-29T20:00:00Z');
  memory = core.learn(memory, sync, { ok: true }, '2026-12-29T20:00:01Z');
  memory = core.learn(memory, docs, { ok: false }, '2026-12-29T20:00:02Z');
  const summary = core.summarizeMemory(memory);
  assert.equal(summary.per_kind.sync_version.confidence, 0.3333);
  assert.equal(summary.per_kind.fix_docs.confidence, 0.2);
  assert.equal(summary.per_kind.sync_version.streak, 0);
  assert.equal(summary.per_kind.fix_docs.streak, 1);
  assert.ok(summary.per_kind.sync_version.recent > summary.per_kind.sync_version.rate);
  assert.ok(summary.per_kind.fix_docs.recent < summary.per_kind.fix_docs.rate);
  assert.equal(summary.per_kind.sync_version.contexts.version.wins, 2);
  assert.equal(summary.per_kind.fix_docs.contexts.docs.losses, 1);
});

test('agent records every cycle in memory and dry run keeps it untouched', () => {
  let memory = core.createMemory();
  let saves = 0;
  const agent = core.createAgent({
    observe: () => ({
      version: '1.4.0',
      checks: [
        { name: 'a', ok: true, detail: '' },
        { name: 'b', ok: false, detail: 'bad' },
      ],
      tests: { total: 5, passed: 5, failed: 0, skipped: 0, command: 'node --test' },
    }),
    rules: () => [],
    actions: {},
    loadMemory: () => memory,
    saveMemory: (next) => {
      saves += 1;
      memory = next;
    },
    now: () => '2026-12-29T20:00:00Z',
  });
  const dry = agent.run_cycle({ dryRun: true });
  assert.equal(dry.chosen, null);
  assert.equal(saves, 0);
  assert.equal(memory.cycles, undefined);
  const real = agent.run_cycle();
  assert.equal(saves, 1);
  assert.equal(real.memory.cycles, 1);
  assert.equal(memory.cycles, 1);
  assert.equal(memory.last_observation.checks_ok, 1);
  assert.equal(memory.last_observation.checks_total, 2);
  assert.deepEqual(memory.last_observation.failed, ['b']);
  assert.equal(memory.last_observation.action, null);
  assert.equal(memory.last_observation.ok, null);
  assert.equal(memory.last_observation.tests.passed, 5);
  assert.equal(real.report_line, 'agent: nothing to do · hit rate 0% (0/0) · 0 blocked');
});

test('agent failure streak lowers the score until a success resets it', () => {
  let memory = core.createMemory();
  const top = fakeCandidate('fix_docs', 0.9, 'docs');
  const other = fakeCandidate('refresh_checksums', 0.82, 'SHA256SUMS.txt');
  const fresh = core.rankCandidates([top, other], memory);
  assert.equal(fresh[0].kind, 'fix_docs');
  assert.equal(fresh[0].caution, false);
  assert.equal(fresh[0].streak, 0);

  memory = core.learn(memory, top, { ok: false, detail: 'missing key' }, '2026-12-29T20:00:00Z');
  assert.equal(core.streakOf(memory, 'fix_docs', 'docs'), 1);
  const cautious = core.rankCandidates([top, other], memory);
  const docs = cautious.find((item) => item.kind === 'fix_docs');
  assert.equal(docs.caution, true);
  assert.equal(docs.streak, 1);
  assert.equal(docs.score, Math.round(core.scoreCandidate(0.9, docs.learned_rate) * 0.85 * 10000) / 10000);
  assert.equal(cautious[0].kind, 'refresh_checksums');
  assert.ok(cautious[0].score > docs.score);

  memory = core.learn(memory, top, { ok: true, detail: 'fixed' }, '2026-12-29T20:00:01Z');
  assert.equal(core.streakOf(memory, 'fix_docs', 'docs'), 0);
  const recovered = core.rankCandidates([top, other], memory);
  assert.equal(recovered[0].kind, 'fix_docs');
  assert.equal(recovered[0].caution, false);
  assert.equal(recovered[0].score, core.scoreCandidate(0.9, recovered[0].learned_rate));
});

test('agent recent hit rate uses the newest 20 outcomes', () => {
  let memory = core.createMemory();
  assert.equal(core.recentHitRate(memory), 0);
  const candidate = fakeCandidate('sync_version', 0.9, 'version');
  for (let i = 0; i < 20; i += 1) {
    memory = core.learn(memory, candidate, { ok: true }, '2026-12-29T20:00:00Z');
  }
  for (let i = 0; i < 10; i += 1) {
    memory = core.learn(memory, candidate, { ok: false }, '2026-12-29T20:00:01Z');
  }
  const summary = core.summarizeMemory(memory);
  assert.equal(summary.hit_rate, 0.6667);
  assert.equal(summary.recent_hit_rate, 0.5);
  assert.equal(summary.recent_wins, 10);
  assert.equal(summary.recent_tries, 20);
  assert.equal(core.recentHitRate(memory), 0.5);
  assert.equal(core.recentHitRate(memory, 5), 0);
});

test('agent blocked entries keep the last failure detail', () => {
  let memory = core.createMemory();
  const candidate = fakeCandidate('fix_docs', 0.9, 'docs');
  memory = core.learn(memory, candidate, { ok: false, detail: 'first problem' }, '2026-12-29T20:00:00Z');
  memory = core.learn(memory, candidate, { ok: false, detail: 'still missing key' }, '2026-12-29T20:00:01Z');
  assert.equal(memory.blocked[0].detail, 'still missing key');
  const summary = core.summarizeMemory(memory);
  assert.equal(summary.blocked[0].detail, 'still missing key');
  const reloaded = core.normalizeMemory(JSON.parse(JSON.stringify(memory)));
  assert.equal(reloaded.blocked[0].detail, 'still missing key');
  memory = core.learn(memory, candidate, { ok: true, detail: 'fixed' }, '2026-12-29T20:00:02Z');
  assert.equal(memory.blocked.length, 0);
  const legacy = core.normalizeMemory({
    version: 1,
    stats: {},
    blocked: [{ kind: 'fix_docs', context: 'docs', failures: 2, since: '2026-12-29T20:00:00Z' }],
    history: [],
  });
  assert.equal(legacy.blocked[0].detail, '');
});

test('agent time decay pulls stale rates back toward 0.5', () => {
  let memory = core.createMemory();
  const candidate = fakeCandidate('sync_version', 0.8, 'version');
  for (let i = 0; i < 4; i += 1) {
    memory = core.learn(memory, candidate, { ok: true }, '2026-12-29T20:00:00Z');
  }
  const early = core.effectiveRate(memory, 'sync_version', 'version', '2026-12-29T21:00:00Z');
  assert.equal(early, core.effectiveRate(memory, 'sync_version', 'version'));
  assert.equal(core.staleFactor(memory, 'sync_version', '2026-12-29T21:00:00Z'), 1);
  const later = '2027-01-02T08:00:00Z';
  assert.equal(core.staleFactor(memory, 'sync_version', later), 0.5);
  const decayed = core.effectiveRate(memory, 'sync_version', 'version', later);
  const weight = core.contextWeight(memory, 'sync_version', 'version', later);
  const base =
    0.6 *
      ((1 - weight) * core.rate(memory, 'sync_version') +
        weight * core.contextEffectiveRate(memory, 'sync_version', 'version')) +
    0.4 * core.recentRate(memory, 'sync_version');
  assert.equal(decayed, Math.round((0.5 + (base - 0.5) * 0.5) * 10000) / 10000);
  assert.ok(decayed > 0.5 && decayed < early);
  assert.equal(core.staleFactor(memory, 'unknown_kind', '2027-01-02T08:00:00Z'), 1);
});

test('agent marks stale candidates and prefers a fresh action', () => {
  let memory = core.createMemory();
  const old = fakeCandidate('sync_version', 0.77, 'version');
  const fresh = fakeCandidate('refresh_checksums', 0.78, 'SHA256SUMS.txt');
  for (let i = 0; i < 4; i += 1) {
    memory = core.learn(memory, old, { ok: true }, '2026-12-29T20:00:00Z');
  }
  const soon = core.rankCandidates([old, fresh], memory, { now: '2026-12-29T21:00:00Z' });
  assert.equal(soon[0].kind, 'sync_version');
  assert.equal(soon[0].stale, false);
  assert.equal(soon[1].stale, false);
  const later = core.rankCandidates([old, fresh], memory, { now: '2027-01-30T20:00:00Z' });
  const oldLater = later.find((item) => item.kind === 'sync_version');
  const freshLater = later.find((item) => item.kind === 'refresh_checksums');
  assert.equal(oldLater.stale, true);
  assert.equal(freshLater.stale, false);
  assert.equal(later[0].kind, 'refresh_checksums');
  assert.ok(oldLater.learned_rate < soon[0].learned_rate);
  assert.ok(oldLater.learned_rate > 0.5);
  assert.equal(freshLater.learned_rate, soon[1].learned_rate);
});

test('normalizeMemory keeps new learning fields and rebuilds contexts from history', () => {
  const old = core.normalizeMemory({
    version: 1,
    stats: { fix_docs: { wins: 1, losses: 1, tries: 2, last: 't1' } },
    blocked: [{ kind: 'fix_docs', context: 'docs', failures: 2, since: '2026-12-29T20:00:00Z' }],
    history: [
      { ts: 't1', kind: 'fix_docs', context: 'docs', ok: true, detail: 'a' },
      { ts: 't2', kind: 'fix_docs', context: 'docs', ok: false, detail: 'b' },
      { ts: 't3', kind: 'fix_docs', context: 'other', ok: false, detail: 'c' },
    ],
  });
  assert.equal(old.stats.fix_docs.ema, 0.5);
  assert.equal(old.contexts.fix_docs.docs.wins, 1);
  assert.equal(old.contexts.fix_docs.docs.losses, 1);
  assert.equal(old.contexts.fix_docs.other.losses, 1);
  assert.equal(old.blocked[0].retry_after, '2026-12-29T20:30:00.000Z');
  const kept = core.normalizeMemory({
    version: 1,
    stats: {},
    blocked: [],
    history: [],
    contexts: { a: { b: { wins: 1, losses: 0, tries: 1, ema: 0.7, streak: 0 } } },
    cycles: 3,
    last_observation: {
      ts: 't',
      version: '1.4.0',
      checks_ok: 14,
      checks_total: 14,
      failed: [],
      tests: { passed: 2, total: 2, failed: 0 },
      action: 'x',
      ok: true,
    },
    last_tests: { fingerprint: 'abc', result: { total: 2, passed: 2, failed: 0, skipped: 0, command: 'node --test' } },
  });
  assert.equal(kept.cycles, 3);
  assert.equal(kept.last_observation.checks_ok, 14);
  assert.equal(kept.last_tests.fingerprint, 'abc');
  assert.equal(kept.contexts.a.b.wins, 1);
});

test('browser agent fixes a broken config and learns from it', () => {
  const storage = fakeStorage({ 'wi-bypass-config': '{not json' });
  const makeAgent = () =>
    AGENT_CORE.createBrowserAgent({
      version: pkg.version,
      storage,
      defaultConfig: DEFAULT_CONFIG,
      mergeConfig,
      now: () => '2026-12-29T20:00:00Z',
    });
  const agent = makeAgent();
  const report = agent.run_cycle();
  assert.equal(report.chosen.kind, 'fix_config');
  assert.equal(report.result.ok, true);
  assert.equal(storage.store.has('wi-bypass-config'), false);
  assert.equal(report.report_line, 'agent: Repair saved settings · hit rate 100% (1/1) · 0 blocked');
  assert.ok(storage.store.has('wi-bypass-agent-memory'));
  const again = makeAgent();
  assert.equal(again.status().wins, 1);
  const clean = again.run_cycle();
  assert.equal(clean.chosen, null);
  assert.equal(clean.report_line, 'agent: nothing to do · hit rate 100% (1/1) · 0 blocked');
});

test('browser agent cleans unknown config keys and bad values', () => {
  const storage = fakeStorage({
    'wi-bypass-config': JSON.stringify({ debug: true, bogus: 1, socialDelay: -5 }),
    'wi-bypass-badge-hidden': 'yes',
    'wi-bypass-count': '12abc',
  });
  const agent = AGENT_CORE.createBrowserAgent({
    version: pkg.version,
    storage,
    defaultConfig: DEFAULT_CONFIG,
    mergeConfig,
    now: () => '2026-12-29T20:00:00Z',
  });
  const first = agent.run_cycle();
  assert.equal(first.chosen.kind, 'fix_config');
  assert.equal(first.result.ok, true);
  const saved = JSON.parse(storage.store.get('wi-bypass-config'));
  assert.equal(saved.debug, true);
  assert.equal(saved.socialDelay, DEFAULT_CONFIG.socialDelay);
  assert.equal('bogus' in saved, false);
  const second = agent.run_cycle();
  assert.equal(second.chosen.kind, 'fix_badge_pref');
  assert.equal(storage.store.get('wi-bypass-badge-hidden'), '1');
  const third = agent.run_cycle();
  assert.equal(third.chosen.kind, 'fix_lifetime_count');
  assert.equal(storage.store.get('wi-bypass-count'), '12');
  const fourth = agent.run_cycle();
  assert.equal(fourth.chosen, null);
  const status = agent.status();
  assert.equal(status.wins, 3);
  assert.equal(status.tries, 3);
});

test('browser agent trims a long error log and resets broken memory', () => {
  const errors = [];
  for (let i = 0; i < 14; i += 1) errors.push({ ts: 't' + i, scope: 'hook', message: 'm' + i });
  const storage = fakeStorage({
    'wi-bypass-errors': JSON.stringify(errors),
    'wi-bypass-agent-memory': '{"version":2,"stats":{}}',
  });
  const agent = AGENT_CORE.createBrowserAgent({
    version: pkg.version,
    storage,
    defaultConfig: DEFAULT_CONFIG,
    mergeConfig,
    now: () => '2026-12-29T20:00:00Z',
  });
  const first = agent.run_cycle();
  assert.equal(first.chosen.kind, 'repair_agent_memory');
  const resetMemory = JSON.parse(storage.store.get('wi-bypass-agent-memory'));
  assert.equal(resetMemory.version, 1);
  assert.equal(resetMemory.history.length, 1);
  const second = agent.run_cycle();
  assert.equal(second.chosen.kind, 'trim_error_log');
  const kept = JSON.parse(storage.store.get('wi-bypass-errors'));
  assert.equal(kept.length, 10);
  assert.equal(kept[0].message, 'm4');
  const third = agent.run_cycle();
  assert.equal(third.chosen, null);
  const observation = agent.observe();
  assert.equal(observation.scope, 'browser');
  assert.equal(observation.errors.length, 10);
  assert.equal(observation.checks.every((check) => check.ok), true);
});

test('browser agent reports storage problems without faking a fix', () => {
  const agent = AGENT_CORE.createBrowserAgent({
    version: pkg.version,
    storage: null,
    defaultConfig: DEFAULT_CONFIG,
    mergeConfig,
    now: () => '2026-12-29T20:00:00Z',
  });
  const report = agent.run_cycle();
  assert.equal(report.chosen, null);
  assert.equal(report.observation.checks[0].name, 'storage');
  assert.equal(report.observation.checks[0].ok, false);
  assert.equal(report.report_line, 'agent: nothing to do · hit rate 0% (0/0) · 0 blocked');
});

const TEMP_WORKFLOW = [
  'name: Check',
  '',
  'on:',
  '  push:',
  '  pull_request:',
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

function copyRepoToTemp() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wi-agent-repo-'));
  const items = [
    'package.json',
    'README.md',
    'CHANGELOG.md',
    'SHA256SUMS.txt',
    'workink-bypass.user.js',
    'LICENSE',
    'src',
    'tools',
  ];
  for (const item of items) {
    fs.cpSync(path.join(__dirname, item), path.join(dir, item), { recursive: true });
  }
  fs.writeFileSync(
    path.join(dir, 'workink-bypass.test.js'),
    "const test = require('node:test');\ntest('temp ok', () => {});\n"
  );
  const workflow = path.join(dir, '.github', 'workflows', 'check.yml');
  fs.mkdirSync(path.dirname(workflow), { recursive: true });
  fs.writeFileSync(workflow, TEMP_WORKFLOW);
  return dir;
}

function runCli(dir, args) {
  const options = {
    cwd: dir,
    encoding: 'utf8',
    timeout: 120000,
    windowsHide: true,
    shell: false,
  };
  let res = spawnSync(process.execPath, ['tools/agent-cli.mjs', ...args], options);
  if (res.error || res.status === null || !res.stdout) {
    res = spawnSync(process.execPath, ['tools/agent-cli.mjs', ...args], options);
  }
  return res;
}

test('real CLI dry run changes nothing and the real run fixes a version mismatch', () => {
  const dir = copyRepoToTemp();
  try {
    const pkgPath = path.join(dir, 'package.json');
    const pkgJson = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    pkgJson.version = '1.3.1';
    fs.writeFileSync(pkgPath, JSON.stringify(pkgJson, null, 2) + '\n');
    const before = {
      script: fs.readFileSync(path.join(dir, 'workink-bypass.user.js'), 'utf8'),
      readme: fs.readFileSync(path.join(dir, 'README.md'), 'utf8'),
      changelog: fs.readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8'),
    };

    const dry = runCli(dir, ['run', '--dry-run', '--json']);
    assert.equal(dry.status, 0, dry.stderr);
    const dryReport = JSON.parse(dry.stdout);
    assert.equal(dryReport.dry_run, true);
    assert.equal(dryReport.chosen.kind, 'sync_version');
    assert.equal(dryReport.result, null);
    assert.equal(
      dryReport.report_line,
      'agent: Sync version strings to 1.3.1 · hit rate 0% (0/0) · 0 blocked'
    );
    assert.equal(fs.readFileSync(path.join(dir, 'workink-bypass.user.js'), 'utf8'), before.script);
    assert.equal(fs.readFileSync(path.join(dir, 'README.md'), 'utf8'), before.readme);
    assert.equal(fs.readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8'), before.changelog);
    assert.equal(fs.existsSync(path.join(dir, '.agent', 'memory.json')), false);

    const real = runCli(dir, ['run', '--json']);
    assert.equal(real.status, 0, real.stderr);
    const report = JSON.parse(real.stdout);
    assert.equal(report.chosen.kind, 'sync_version');
    assert.equal(report.result.ok, true);
    assert.equal(report.memory.wins, 1);
    assert.equal(report.memory.tries, 1);
    assert.equal(report.report_line, 'agent: Sync version strings to 1.3.1 · hit rate 100% (1/1) · 0 blocked');
    const memory = JSON.parse(fs.readFileSync(path.join(dir, '.agent', 'memory.json'), 'utf8'));
    assert.equal(memory.version, 1);
    assert.equal(memory.stats.sync_version.wins, 1);
    assert.equal(memory.stats.sync_version.tries, 1);
    assert.equal(memory.history.length, 1);
    const script = fs.readFileSync(path.join(dir, 'workink-bypass.user.js'), 'utf8');
    assert.match(script, /@version\s+1\.3\.1/);
    assert.match(script, /const SCRIPT_VERSION = '1\.3\.1';/);
    assert.ok(fs.readFileSync(path.join(dir, 'README.md'), 'utf8').includes('Current version: 1.3.1'));
    assert.match(fs.readFileSync(path.join(dir, 'CHANGELOG.md'), 'utf8'), /^## 1\.3\.1 — /m);

    const second = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(second.chosen.kind, 'refresh_checksums');
    assert.equal(second.result.ok, true);
    assert.equal(second.memory.wins, 2);
    assert.equal(second.memory.tries, 2);
    assert.equal(second.observation.tests.cached, false);

    const third = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(third.chosen.kind, 'write_round_notes');
    assert.equal(third.result.ok, true);
    assert.equal(third.memory.wins, 3);
    assert.equal(third.memory.tries, 3);
    assert.equal(third.observation.tests.cached, false);
    assert.equal(third.report_line, 'agent: Write round notes for 1.3.1 · hit rate 100% (3/3) · 0 blocked');
    const note = fs.readFileSync(path.join(dir, 'docs', 'research', 'round-1.3.1.md'), 'utf8');
    assert.match(note, /^# Round 1\.3\.1 — /m);
    assert.match(note, /^## Changes$/m);
    assert.match(note, /^## Agent$/m);

    const fourth = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(fourth.chosen.kind, 'update_research_index');
    assert.equal(fourth.result.ok, true);
    assert.equal(fourth.memory.wins, 4);
    assert.equal(fourth.memory.tries, 4);
    assert.equal(fourth.observation.tests.cached, true);
    assert.equal(fourth.report_line, 'agent: Update research docs index · hit rate 100% (4/4) · 0 blocked');
    const indexText = fs.readFileSync(path.join(dir, 'docs', 'research', 'README.md'), 'utf8');
    assert.match(indexText, /^# Round notes$/m);
    assert.match(indexText, /- \[Round 1\.3\.1\]\(round-1\.3\.1\.md\) — \d{4}-\d{2}-\d{2}/);

    const fifth = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(fifth.chosen.kind, 'fix_files_list');
    assert.equal(fifth.result.ok, true);
    assert.equal(fifth.memory.wins, 5);
    assert.equal(fifth.memory.tries, 5);
    assert.equal(fifth.observation.tests.cached, true);
    assert.equal(fifth.report_line, 'agent: Sync README Files list · hit rate 100% (5/5) · 0 blocked');
    const readmeFixed = fs.readFileSync(path.join(dir, 'README.md'), 'utf8');
    assert.match(readmeFixed, /- `docs\/research\/README\.md` — index of round notes\./);
    assert.match(readmeFixed, /- `docs\/research\/round-1\.3\.1\.md` — round notes for this version, written by the repo agent\./);

    const sixth = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(sixth.chosen, null);
    assert.equal(sixth.observation.tests.cached, false);
    assert.equal(sixth.report_line, 'agent: nothing to do · hit rate 100% (5/5) · 0 blocked');
    assert.equal(sixth.memory.cycles, 6);
    assert.equal(sixth.memory.last_observation.action, null);

    const memoryOnDisk = JSON.parse(fs.readFileSync(path.join(dir, '.agent', 'memory.json'), 'utf8'));
    assert.equal(memoryOnDisk.cycles, 6);
    assert.equal(memoryOnDisk.contexts.sync_version.version.wins, 1);
    assert.equal(memoryOnDisk.stats.write_round_notes.streak, 0);
    assert.equal(typeof memoryOnDisk.last_tests.fingerprint, 'string');
    assert.equal(memoryOnDisk.last_observation.checks_total > 0, true);

    const status = JSON.parse(runCli(dir, ['status', '--json']).stdout);
    assert.equal(status.wins, 5);
    assert.equal(status.tries, 5);
    assert.equal(status.cycles, 6);
    assert.equal(status.recent_hit_rate, 1);
    assert.equal(status.recent_wins, 5);
    assert.equal(status.recent_tries, 5);
    assert.equal(status.per_kind.sync_version.wins, 1);
    assert.equal(status.per_kind.refresh_checksums.wins, 1);
    assert.equal(status.per_kind.write_round_notes.wins, 1);
    assert.equal(status.per_kind.update_research_index.wins, 1);
    assert.equal(status.per_kind.fix_files_list.wins, 1);
    assert.equal(status.per_kind.write_round_notes.confidence, 0.2);
    assert.equal(status.per_kind.sync_version.contexts.version.wins, 1);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('real CLI blocks an action after two failures and skips it', () => {
  const dir = copyRepoToTemp();
  try {
    const readmePath = path.join(dir, 'README.md');
    const readme = fs.readFileSync(readmePath, 'utf8');
    fs.writeFileSync(readmePath, readme.replace(/^\s*skipSocials: true,[^\n]*\n/m, ''));

    const first = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(first.chosen.kind, 'fix_docs');
    assert.equal(first.result.ok, false);
    assert.equal(first.memory.wins, 0);
    assert.equal(first.memory.tries, 1);
    assert.equal(first.memory.blocked_count, 0);

    const second = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(second.chosen.kind, 'fix_docs');
    assert.equal(second.result.ok, false);
    assert.equal(second.memory.blocked_count, 1);
    assert.equal(second.memory.blocked[0].kind, 'fix_docs');
    assert.equal(second.memory.blocked[0].failures, 2);
    assert.match(second.memory.blocked[0].detail, /missing config key skipSocials/);

    const third = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(third.chosen.kind, 'write_round_notes');
    assert.equal(third.explored, false);
    assert.equal(third.result.ok, true);
    assert.equal(third.skipped_blocked.length, 1);
    assert.equal(third.skipped_blocked[0].kind, 'fix_docs');
    assert.equal(third.memory.blocked_count, 1);
    assert.equal(third.memory.wins, 1);
    assert.equal(third.memory.tries, 3);
    assert.equal(third.report_line, 'agent: Write round notes for ' + pkg.version + ' · hit rate 33% (1/3) · 1 blocked');

    const fourth = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(fourth.chosen.kind, 'update_research_index');
    assert.equal(fourth.explored, true);
    assert.equal(fourth.result.ok, true);
    assert.equal(fourth.skipped_blocked.length, 1);
    assert.equal(fourth.skipped_blocked[0].kind, 'fix_docs');
    assert.equal(fourth.memory.blocked_count, 1);
    assert.equal(fourth.memory.wins, 2);
    assert.equal(fourth.memory.tries, 4);

    const fifth = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(fifth.chosen, null);
    assert.equal(fifth.skipped_blocked.length, 1);
    assert.equal(fifth.skipped_blocked[0].kind, 'fix_docs');
    assert.equal(fifth.report_line, 'agent: nothing to do · hit rate 50% (2/4) · 1 blocked');
    const blockedOnDisk = JSON.parse(fs.readFileSync(path.join(dir, '.agent', 'memory.json'), 'utf8')).blocked;
    assert.match(blockedOnDisk[0].detail, /missing config key skipSocials/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('real CLI reset-memory archives the old memory and starts fresh', () => {
  const dir = copyRepoToTemp();
  try {
    const pkgPath = path.join(dir, 'package.json');
    const pkgJson = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    pkgJson.version = '1.3.1';
    fs.writeFileSync(pkgPath, JSON.stringify(pkgJson, null, 2) + '\n');
    const run = runCli(dir, ['run']);
    assert.equal(run.status, 0, run.stderr);
    assert.ok(fs.existsSync(path.join(dir, '.agent', 'memory.json')));
    const reset = runCli(dir, ['reset-memory']);
    assert.equal(reset.status, 0, reset.stderr);
    const files = fs.readdirSync(path.join(dir, '.agent'));
    assert.ok(files.some((name) => name.startsWith('memory.archive-')));
    const fresh = JSON.parse(fs.readFileSync(path.join(dir, '.agent', 'memory.json'), 'utf8'));
    assert.deepEqual(fresh, { version: 1, stats: {}, blocked: [], history: [] });
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('real CLI fixes a broken userscript header and then stays clean', () => {
  const dir = copyRepoToTemp();
  try {
    const scriptPath = path.join(dir, 'workink-bypass.user.js');
    const original = fs.readFileSync(scriptPath, 'utf8');
    const broken = original
      .replace(/^\/\/ @updateURL\s+.*\r?\n/m, '')
      .replace(/^\/\/ @match\s+\*:\/\/workink\.me\/\*\r?\n/m, '');
    assert.notEqual(broken, original);
    fs.writeFileSync(scriptPath, broken);

    const dry = runCli(dir, ['run', '--dry-run', '--json']);
    assert.equal(dry.status, 0, dry.stderr);
    const dryReport = JSON.parse(dry.stdout);
    assert.equal(dryReport.chosen.kind, 'fix_userscript_header');
    assert.equal(dryReport.result, null);
    assert.equal(fs.readFileSync(scriptPath, 'utf8'), broken);

    const real = runCli(dir, ['run', '--json']);
    assert.equal(real.status, 0, real.stderr);
    const report = JSON.parse(real.stdout);
    assert.equal(report.chosen.kind, 'fix_userscript_header');
    assert.equal(report.result.ok, true);
    assert.equal(report.result.changed.includes('workink-bypass.user.js'), true);
    const headerCheck = report.observation.checks.find((check) => check.name === 'userscript_header');
    assert.equal(headerCheck.ok, false);
    assert.match(headerCheck.detail, /missing @updateURL/);
    assert.match(headerCheck.detail, /missing @match \*:\/\/workink\.me\/\*/);

    const fixed = fs.readFileSync(scriptPath, 'utf8');
    assert.match(
      fixed,
      /^\/\/ @updateURL\s+https:\/\/raw\.githubusercontent\.com\/ezurinho\/workink-bypass\/main\/workink-bypass\.user\.js$/m
    );
    assert.match(fixed, /^\/\/ @match\s+\*:\/\/workink\.me\/\*$/m);

    const next = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.notEqual(next.chosen && next.chosen.kind, 'fix_userscript_header');
    assert.equal(next.skipped_blocked.length, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('real CLI writes round notes and leaves a broken note for a human', () => {
  const dir = copyRepoToTemp();
  try {
    const notePath = path.join(dir, 'docs', 'research', 'round-' + pkg.version + '.md');
    assert.equal(fs.existsSync(notePath), false);

    const first = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(first.chosen.kind, 'write_round_notes');
    assert.equal(first.result.ok, true);
    assert.equal(first.result.changed.includes('docs/research/round-' + pkg.version + '.md'), true);
    const text = fs.readFileSync(notePath, 'utf8');
    assert.match(text, new RegExp('^# Round ' + pkg.version.replace(/\./g, '\\.') + ' — ', 'm'));
    assert.match(text, /^## Changes$/m);
    assert.match(text, /^## Learning$/m);
    assert.match(text, /^## Agent$/m);
    assert.match(text, /agent: Write round notes · hit rate 0% \(0\/0\) · 0 blocked/);
    assert.match(text, /- Tests: 1\/1 passed/);
    assert.match(text, /- No outcomes recorded yet\. Every action starts at rate 0\.5\./);

    const second = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(second.chosen.kind, 'update_research_index');
    assert.equal(second.result.ok, true);
    assert.equal(second.memory.cycles, 2);

    const third = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(third.chosen, null);
    assert.equal(third.memory.cycles, 3);

    fs.writeFileSync(notePath, '# Round ' + pkg.version + '\n\nNo sections here.\n');
    const fourth = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(fourth.chosen.kind, 'write_round_notes');
    assert.equal(fourth.result.ok, false);
    assert.match(fourth.result.detail, /edit it by hand/);
    assert.equal(fs.readFileSync(notePath, 'utf8'), '# Round ' + pkg.version + '\n\nNo sections here.\n');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('real CLI writes the research docs index and repairs a broken one', () => {
  const dir = copyRepoToTemp();
  try {
    const indexPath = path.join(dir, 'docs', 'research', 'README.md');
    const first = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(first.chosen.kind, 'write_round_notes');
    assert.equal(fs.existsSync(indexPath), false);
    const indexCheck = first.observation.checks.find((check) => check.name === 'docs_index');
    assert.equal(indexCheck.ok, false);

    const second = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(second.chosen.kind, 'update_research_index');
    assert.equal(second.result.ok, true);
    assert.equal(second.result.changed.includes('docs/research/README.md'), true);
    const text = fs.readFileSync(indexPath, 'utf8');
    assert.match(text, /^# Round notes$/m);
    assert.match(
      text,
      new RegExp(
        '- \\[Round ' +
          pkg.version.replace(/\./g, '\\.') +
          '\\]\\(round-' +
          pkg.version.replace(/\./g, '\\.') +
          '\\.md\\) — \\d{4}-\\d{2}-\\d{2}'
      )
    );

    const clean = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(clean.chosen, null);
    assert.equal(clean.observation.checks.every((check) => check.ok), true);

    const broken = text.replace(/^- \[Round .*$/m, '');
    fs.writeFileSync(indexPath, broken);
    const dry = JSON.parse(runCli(dir, ['run', '--dry-run', '--json']).stdout);
    assert.equal(dry.chosen.kind, 'update_research_index');
    assert.equal(dry.result, null);
    assert.equal(fs.readFileSync(indexPath, 'utf8'), broken);

    const fixed = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(fixed.chosen.kind, 'update_research_index');
    assert.equal(fixed.result.ok, true);
    assert.equal(fs.readFileSync(indexPath, 'utf8'), text);
    const after = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(after.chosen, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('real CLI syncs the README Files list with the repo files', () => {
  const dir = copyRepoToTemp();
  try {
    const readmePath = path.join(dir, 'README.md');
    const first = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(first.chosen.kind, 'write_round_notes');
    const second = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(second.chosen.kind, 'update_research_index');

    const readme = fs.readFileSync(readmePath, 'utf8');
    const broken = readme
      .replace(/^- `LICENSE` — .*\n/m, '')
      .replace(/^## Files$/m, '## Files\n\n- `docs/research/round-0.0.1.md` — ghost note.');
    assert.notEqual(broken, readme);
    fs.writeFileSync(readmePath, broken);

    const dry = JSON.parse(runCli(dir, ['run', '--dry-run', '--json']).stdout);
    assert.equal(dry.chosen.kind, 'fix_files_list');
    assert.equal(dry.result, null);
    const filesCheck = dry.observation.checks.find((check) => check.name === 'docs_files_list');
    assert.equal(filesCheck.ok, false);
    assert.match(filesCheck.detail, /missing file entry LICENSE/);
    assert.match(filesCheck.detail, /entry points to missing file docs\/research\/round-0\.0\.1\.md/);
    assert.equal(fs.readFileSync(readmePath, 'utf8'), broken);

    const fixed = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(fixed.chosen.kind, 'fix_files_list');
    assert.equal(fixed.result.ok, true);
    assert.equal(fixed.result.changed.includes('README.md'), true);
    const next = fs.readFileSync(readmePath, 'utf8');
    assert.match(next, /- `LICENSE` — MIT\./);
    assert.match(next, /- `docs\/research\/README\.md` — index of round notes\./);
    assert.match(
      next,
      new RegExp('- `docs/research/round-' + pkg.version.replace(/\./g, '\\.') + '\\.md` — round notes for this version')
    );
    assert.equal(next.includes('round-0.0.1.md'), false);
    assert.match(next, /^## Notes$/m);

    const after = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(after.chosen, null);
    assert.equal(after.observation.checks.every((check) => check.ok), true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('real CLI syncs the README Repo agent section with the CLI text', () => {
  const dir = copyRepoToTemp();
  try {
    const readmePath = path.join(dir, 'README.md');
    const original = fs.readFileSync(readmePath, 'utf8');
    const stale = 'This repo has its own small agent. No LLM and no chat: it runs a fixed loop with rules and a memory file.';
    const broken = original.replace(stale, 'Old agent notes that no longer match the CLI text.');
    assert.notEqual(broken, original);
    fs.writeFileSync(readmePath, broken);

    const first = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(first.chosen.kind, 'write_round_notes');
    const second = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(second.chosen.kind, 'update_research_index');
    let dry = JSON.parse(runCli(dir, ['run', '--dry-run', '--json']).stdout);
    if (dry.chosen.kind === 'fix_files_list') {
      const filesFix = JSON.parse(runCli(dir, ['run', '--json']).stdout);
      assert.equal(filesFix.chosen.kind, 'fix_files_list');
      assert.equal(filesFix.result.ok, true);
      dry = JSON.parse(runCli(dir, ['run', '--dry-run', '--json']).stdout);
    }
    const beforeSync = fs.readFileSync(readmePath, 'utf8');
    assert.ok(beforeSync.includes('Old agent notes that no longer match the CLI text.'));
    assert.equal(dry.chosen.kind, 'sync_agent_section');
    assert.equal(dry.result, null);
    const sectionCheck = dry.observation.checks.find((check) => check.name === 'docs_agent_section');
    assert.equal(sectionCheck.ok, false);
    assert.match(sectionCheck.detail, /differs at line/);
    assert.equal(fs.readFileSync(readmePath, 'utf8'), beforeSync);

    const real = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(real.chosen.kind, 'sync_agent_section');
    assert.equal(real.result.ok, true);
    assert.equal(real.result.changed.includes('README.md'), true);
    const next = fs.readFileSync(readmePath, 'utf8');
    assert.equal(next.includes('Old agent notes that no longer match the CLI text.'), false);
    assert.ok(next.includes(stale));
    assert.match(next, /^## Files$/m);

    const after = JSON.parse(runCli(dir, ['run', '--dry-run', '--json']).stdout);
    const okCheck = after.observation.checks.find((check) => check.name === 'docs_agent_section');
    assert.equal(okCheck.ok, true);
    assert.match(okCheck.detail, /matches the CLI section text/);
    assert.equal(after.chosen, null);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('real CLI adds the CI check workflow and leaves custom workflows alone', () => {
  const dir = copyRepoToTemp();
  try {
    const workflowsDir = path.join(dir, '.github', 'workflows');
    const workflowPath = path.join(workflowsDir, 'check.yml');
    fs.rmSync(path.join(dir, '.github'), { recursive: true, force: true });

    const dry = JSON.parse(runCli(dir, ['run', '--dry-run', '--json']).stdout);
    assert.equal(dry.chosen.kind, 'add_ci_workflow');
    assert.equal(dry.result, null);
    const ciCheck = dry.observation.checks.find((check) => check.name === 'ci_workflow');
    assert.equal(ciCheck.ok, false);
    assert.match(ciCheck.detail, /no workflow files/);
    assert.equal(fs.existsSync(path.join(dir, '.github')), false);

    const real = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(real.chosen.kind, 'add_ci_workflow');
    assert.equal(real.result.ok, true);
    assert.equal(real.result.changed.includes('.github/workflows/check.yml'), true);
    const workflow = fs.readFileSync(workflowPath, 'utf8');
    assert.match(workflow, /^name: Check$/m);
    assert.match(workflow, /actions\/checkout@v4/);
    assert.match(workflow, /actions\/setup-node@v4/);
    assert.match(workflow, /run: npm run check/);
    assert.match(workflow, /pull_request/);

    const next = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(next.chosen.kind, 'write_round_notes');
    const ciAfter = next.observation.checks.find((check) => check.name === 'ci_workflow');
    assert.equal(ciAfter.ok, true);
    assert.match(ciAfter.detail, /check\.yml runs npm run check/);

    const custom = 'name: Custom\non: push\njobs: {}\n';
    fs.writeFileSync(workflowPath, custom);
    const blocked = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(blocked.chosen.kind, 'add_ci_workflow');
    assert.equal(blocked.result.ok, false);
    assert.match(blocked.result.detail, /edit them by hand/);
    assert.equal(fs.readFileSync(workflowPath, 'utf8'), custom);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('real CLI documents the agent actions in README', () => {
  const dir = copyRepoToTemp();
  try {
    const readmePath = path.join(dir, 'README.md');
    const original = fs.readFileSync(readmePath, 'utf8');
    const broken = original.replace(/### Actions\n[\s\S]*?\n\n(?=```bash)/, '');
    assert.notEqual(broken, original);
    assert.equal(broken.includes('### Actions'), false);
    fs.writeFileSync(readmePath, broken);

    const first = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(first.chosen.kind, 'write_round_notes');
    const second = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(second.chosen.kind, 'update_research_index');

    const dry = JSON.parse(runCli(dir, ['run', '--dry-run', '--json']).stdout);
    assert.equal(dry.chosen.kind, 'fix_agent_docs');
    assert.equal(dry.result, null);
    const agentCheck = dry.observation.checks.find((check) => check.name === 'docs_agent_actions');
    assert.equal(agentCheck.ok, false);
    assert.match(agentCheck.detail, /### Actions list/);
    assert.equal(fs.readFileSync(readmePath, 'utf8'), broken);

    const real = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(real.chosen.kind, 'fix_agent_docs');
    assert.equal(real.result.ok, true);
    assert.equal(real.result.changed.includes('README.md'), true);
    const next = fs.readFileSync(readmePath, 'utf8');
    assert.match(next, /^### Actions$/m);
    assert.match(next, /- `fix_agent_docs` — document every agent action in README\./);
    assert.equal(next, original);

    const after = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    const afterCheck = after.observation.checks.find((check) => check.name === 'docs_agent_actions');
    assert.equal(afterCheck.ok, true);
    assert.match(afterCheck.detail, /README lists all 17 agent actions/);

    const partial = original.replace(/^- `fix_files_list` — .*\n/m, '');
    assert.notEqual(partial, original);
    fs.writeFileSync(readmePath, partial);
    const partialDry = JSON.parse(runCli(dir, ['run', '--dry-run', '--json']).stdout);
    assert.equal(partialDry.chosen.kind, 'fix_agent_docs');
    const partialCheck = partialDry.observation.checks.find((check) => check.name === 'docs_agent_actions');
    assert.equal(partialCheck.ok, false);
    assert.match(partialCheck.detail, /missing action fix_files_list/);
    assert.equal(fs.readFileSync(readmePath, 'utf8'), partial);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('real CLI repairs the package manifest', () => {
  const dir = copyRepoToTemp();
  try {
    const pkgPath = path.join(dir, 'package.json');
    const original = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    const broken = JSON.parse(JSON.stringify(original));
    broken.author = 'someone';
    delete broken.description;
    broken.license = 'Apache-2.0';
    broken.scripts.test = 'echo nope';
    broken.custom = { keep: true };
    fs.writeFileSync(pkgPath, JSON.stringify(broken, null, 2) + '\n');

    const dry = JSON.parse(runCli(dir, ['run', '--dry-run', '--json']).stdout);
    assert.equal(dry.chosen.kind, 'fix_package_manifest');
    assert.equal(dry.result, null);
    const manifestCheck = dry.observation.checks.find((check) => check.name === 'package_manifest');
    assert.equal(manifestCheck.ok, false);
    assert.match(manifestCheck.detail, /author is not ezurinho/);
    assert.match(manifestCheck.detail, /missing description/);
    assert.match(manifestCheck.detail, /license is not MIT/);
    assert.equal(JSON.parse(fs.readFileSync(pkgPath, 'utf8')).author, 'someone');

    const real = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(real.chosen.kind, 'fix_package_manifest');
    assert.equal(real.result.ok, true);
    assert.equal(real.result.changed.includes('package.json'), true);
    const fixed = JSON.parse(fs.readFileSync(pkgPath, 'utf8'));
    assert.equal(fixed.author, 'ezurinho');
    assert.equal(fixed.license, 'MIT');
    assert.equal(fixed.description, original.description);
    assert.equal(fixed.scripts.test, 'node --test');
    assert.deepEqual(fixed.custom, { keep: true });
    const next = JSON.parse(runCli(dir, ['run', '--dry-run', '--json']).stdout);
    const okCheck = next.observation.checks.find((check) => check.name === 'package_manifest');
    assert.equal(okCheck.ok, true);
    assert.equal(next.chosen.kind, 'write_round_notes');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('real CLI checks and restores the MIT license file', () => {
  const dir = copyRepoToTemp();
  try {
    const licensePath = path.join(dir, 'LICENSE');
    const original = fs.readFileSync(licensePath, 'utf8').replace(/\r\n/g, '\n');
    fs.writeFileSync(licensePath, 'Not a license.\n');

    const dry = JSON.parse(runCli(dir, ['run', '--dry-run', '--json']).stdout);
    assert.equal(dry.chosen.kind, 'fix_license');
    assert.equal(dry.result, null);
    const licenseCheck = dry.observation.checks.find((check) => check.name === 'license_file');
    assert.equal(licenseCheck.ok, false);
    assert.match(licenseCheck.detail, /LICENSE is not MIT/);
    assert.equal(fs.readFileSync(licensePath, 'utf8'), 'Not a license.\n');

    const real = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(real.chosen.kind, 'fix_license');
    assert.equal(real.result.ok, true);
    assert.equal(real.result.changed.includes('LICENSE'), true);
    assert.equal(fs.readFileSync(licensePath, 'utf8').replace(/\r\n/g, '\n'), original);
    const fixed = JSON.parse(runCli(dir, ['run', '--dry-run', '--json']).stdout);
    const okCheck = fixed.observation.checks.find((check) => check.name === 'license_file');
    assert.equal(okCheck.ok, true);
    assert.match(okCheck.detail, /LICENSE is MIT with ezurinho copyright/);
    assert.equal(fixed.chosen.kind, 'write_round_notes');

    fs.rmSync(licensePath);
    const missingDry = JSON.parse(runCli(dir, ['run', '--dry-run', '--json']).stdout);
    assert.equal(missingDry.chosen.kind, 'fix_license');
    const missingCheck = missingDry.observation.checks.find((check) => check.name === 'license_file');
    assert.equal(missingCheck.ok, false);
    assert.match(missingCheck.detail, /LICENSE is missing/);
    const missingReal = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(missingReal.chosen.kind, 'fix_license');
    assert.equal(missingReal.result.ok, true);
    assert.match(missingReal.result.detail, /wrote the MIT LICENSE file/);
    assert.equal(fs.readFileSync(licensePath, 'utf8').replace(/\r\n/g, '\n'), original);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('real CLI prunes stale memory contexts and their old history', () => {
  const dir = copyRepoToTemp();
  try {
    const memDir = path.join(dir, '.agent');
    const memPath = path.join(memDir, 'memory.json');
    fs.mkdirSync(memDir, { recursive: true });
    const memory = {
      version: 1,
      stats: {
        fix_docs: { wins: 2, losses: 0, tries: 2, last: '2026-12-30T00:00:00Z', ema: 0.8, streak: 0 },
      },
      contexts: {
        fix_docs: {
          old: { wins: 1, losses: 0, tries: 1, last: '2026-01-01T00:00:00Z', ema: 0.7, streak: 0 },
          fresh: { wins: 1, losses: 0, tries: 1, last: '2026-12-30T00:00:00Z', ema: 0.7, streak: 0 },
        },
      },
      blocked: [],
      history: [
        { ts: '2026-01-01T00:00:00Z', kind: 'fix_docs', context: 'old', score: 0.5, ok: true, detail: 'old win' },
        { ts: '2026-12-30T00:00:00Z', kind: 'fix_docs', context: 'fresh', score: 0.5, ok: true, detail: 'fresh win' },
      ],
      cycles: 3,
    };
    const text = JSON.stringify(memory, null, 2) + '\n';
    fs.writeFileSync(memPath, text);

    const dry = JSON.parse(runCli(dir, ['run', '--dry-run', '--json']).stdout);
    assert.equal(dry.chosen.kind, 'prune_agent_memory');
    assert.equal(dry.result, null);
    const ageCheck = dry.observation.checks.find((check) => check.name === 'memory_context_age');
    assert.equal(ageCheck.ok, false);
    assert.match(ageCheck.detail, /stale memory contexts: fix_docs \[old\]/);
    assert.equal(fs.readFileSync(memPath, 'utf8'), text);

    const real = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(real.chosen.kind, 'prune_agent_memory');
    assert.equal(real.result.ok, true);
    assert.equal(real.result.changed.includes('.agent/memory.json'), true);
    const fixed = JSON.parse(fs.readFileSync(memPath, 'utf8'));
    assert.equal(fixed.contexts.fix_docs.old, undefined);
    assert.equal(fixed.contexts.fix_docs.fresh.wins, 1);
    assert.equal(fixed.stats.fix_docs.wins, 2);
    assert.equal(fixed.stats.prune_agent_memory.wins, 1);
    assert.equal(fixed.stats.prune_agent_memory.tries, 1);
    assert.equal(fixed.history.some((item) => item.kind === 'fix_docs' && item.context === 'old'), false);
    assert.equal(fixed.history.some((item) => item.kind === 'fix_docs' && item.context === 'fresh'), true);
    const next = JSON.parse(runCli(dir, ['run', '--dry-run', '--json']).stdout);
    const okAge = next.observation.checks.find((check) => check.name === 'memory_context_age');
    assert.equal(okAge.ok, true);
    assert.match(okAge.detail, /memory contexts are fresh/);
    assert.equal(next.chosen.kind, 'write_round_notes');

    const onlyOld = {
      version: 1,
      stats: { fix_docs: { wins: 1, losses: 0, tries: 1, last: '2026-01-01T00:00:00Z', ema: 0.7, streak: 0 } },
      contexts: {
        fix_docs: { old: { wins: 1, losses: 0, tries: 1, last: '2026-01-01T00:00:00Z', ema: 0.7, streak: 0 } },
      },
      blocked: [],
      history: [{ ts: '2026-01-01T00:00:00Z', kind: 'fix_docs', context: 'old', score: 0.5, ok: true, detail: 'old win' }],
      cycles: 4,
    };
    fs.writeFileSync(memPath, JSON.stringify(onlyOld, null, 2) + '\n');
    const onlyDry = JSON.parse(runCli(dir, ['run', '--dry-run', '--json']).stdout);
    assert.equal(onlyDry.chosen.kind, 'prune_agent_memory');
    const onlyReal = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(onlyReal.chosen.kind, 'prune_agent_memory');
    assert.equal(onlyReal.result.ok, true);
    const afterAll = JSON.parse(fs.readFileSync(memPath, 'utf8'));
    assert.equal(afterAll.contexts && afterAll.contexts.fix_docs, undefined);
    assert.equal(afterAll.history.some((item) => item.kind === 'fix_docs'), false);
    const afterAllDry = JSON.parse(runCli(dir, ['run', '--dry-run', '--json']).stdout);
    const ageAfter = afterAllDry.observation.checks.find((check) => check.name === 'memory_context_age');
    assert.equal(ageAfter.ok, true);
    const healthAfter = afterAllDry.observation.checks.find((check) => check.name === 'memory_health');
    assert.equal(healthAfter.ok, true);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('real CLI checks memory health and compacts broken counts', () => {
  const dir = copyRepoToTemp();
  try {
    const memDir = path.join(dir, '.agent');
    const memPath = path.join(memDir, 'memory.json');
    fs.mkdirSync(memDir, { recursive: true });
    const brokenMemory = {
      version: 1,
      stats: {
        fix_docs: {
          wins: 2,
          losses: 0,
          tries: 5,
          last: '2026-12-29T20:00:00Z',
          ema: 0.8,
          streak: 0,
        },
        empty_kind: {
          wins: 0,
          losses: 0,
          tries: 0,
          last: null,
          ema: 0.5,
          streak: 0,
        },
      },
      contexts: {
        fix_docs: {
          docs: {
            wins: 1,
            losses: 0,
            tries: 3,
            last: '2026-12-29T20:00:00Z',
            ema: 0.7,
            streak: 0,
          },
        },
        ghost: {
          x: { wins: 1, losses: 0, tries: 1, ema: 0.7, streak: 0 },
        },
      },
      blocked: [
        { kind: 'fix_docs', context: 'docs', failures: 1, since: '2026-12-29T20:00:00Z' },
        { kind: 'sync_version', context: 'version', failures: 2, since: '2026-12-29T20:00:00Z', detail: 'old' },
        { kind: 'sync_version', context: 'version', failures: 3, since: '2026-12-29T20:00:00Z', detail: 'new' },
      ],
      history: [
        { ts: 't1', kind: 'fix_docs', context: 'docs', score: 0.5, ok: true, detail: 'a' },
        { ts: 't2', kind: '', context: 'x', ok: true },
      ],
      cycles: 4,
    };
    const brokenText = JSON.stringify(brokenMemory, null, 2) + '\n';
    fs.writeFileSync(memPath, brokenText);

    const dry = JSON.parse(runCli(dir, ['run', '--dry-run', '--json']).stdout);
    assert.equal(dry.chosen.kind, 'compact_agent_memory');
    assert.equal(dry.result, null);
    const healthCheck = dry.observation.checks.find((check) => check.name === 'memory_health');
    assert.equal(healthCheck.ok, false);
    assert.match(healthCheck.detail, /tries does not match/);
    assert.equal(fs.readFileSync(memPath, 'utf8'), brokenText);

    const real = JSON.parse(runCli(dir, ['run', '--json']).stdout);
    assert.equal(real.chosen.kind, 'compact_agent_memory');
    assert.equal(real.result.ok, true);
    assert.equal(real.result.changed.includes('.agent/memory.json'), true);
    const fixed = JSON.parse(fs.readFileSync(memPath, 'utf8'));
    assert.deepEqual(fixed.stats.fix_docs, {
      wins: 2,
      losses: 0,
      tries: 2,
      last: '2026-12-29T20:00:00Z',
      ema: 0.8,
      streak: 0,
    });
    assert.equal(fixed.stats.empty_kind, undefined);
    assert.deepEqual(fixed.contexts.fix_docs.docs, {
      wins: 1,
      losses: 0,
      tries: 1,
      last: '2026-12-29T20:00:00Z',
      ema: 0.7,
      streak: 0,
    });
    assert.equal(fixed.contexts.ghost, undefined);
    assert.equal(fixed.blocked.length, 1);
    assert.equal(fixed.blocked[0].kind, 'sync_version');
    assert.equal(fixed.blocked[0].failures, 3);
    assert.equal(fixed.blocked[0].detail, 'new');
    assert.equal(fixed.blocked[0].retry_after, '2026-12-29T21:00:00.000Z');
    assert.equal(fixed.stats.compact_agent_memory.wins, 1);
    assert.equal(fixed.stats.compact_agent_memory.tries, 1);
    assert.equal(fixed.history.length, 2);
    assert.equal(fixed.history[0].kind, 'fix_docs');
    assert.equal(fixed.history[1].kind, 'compact_agent_memory');
    assert.equal(fixed.history[1].ok, true);
    assert.equal(fixed.cycles, 5);

    const next = JSON.parse(runCli(dir, ['run', '--dry-run', '--json']).stdout);
    const healthAfter = next.observation.checks.find((check) => check.name === 'memory_health');
    assert.equal(healthAfter.ok, true);
    assert.match(healthAfter.detail, /memory is consistent/);
    assert.equal(next.chosen.kind, 'write_round_notes');
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('real CLI ignores empty cached test runs', () => {
  const dir = copyRepoToTemp();
  try {
    const first = JSON.parse(runCli(dir, ['run', '--dry-run', '--json']).stdout);
    assert.equal(first.observation.tests.cached, false);
    assert.equal(first.observation.tests.total, 1);
    const fingerprint = first.observation.tests.fingerprint;
    const memDir = path.join(dir, '.agent');
    fs.mkdirSync(memDir, { recursive: true });
    fs.writeFileSync(
      path.join(memDir, 'memory.json'),
      JSON.stringify(
        {
          version: 1,
          stats: {},
          blocked: [],
          history: [],
          last_tests: {
            fingerprint,
            result: { total: 0, passed: 0, failed: 1, skipped: 0, command: 'node --test' },
          },
        },
        null,
        2
      ) + '\n'
    );
    const second = JSON.parse(runCli(dir, ['run', '--dry-run', '--json']).stdout);
    assert.equal(second.observation.tests.cached, false);
    assert.equal(second.observation.tests.total, 1);
    assert.equal(second.observation.tests.passed, 1);
    assert.equal(second.observation.tests.failed, 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('real CLI observes the userscript panel agent line', () => {
  const dir = copyRepoToTemp();
  try {
    const clean = JSON.parse(runCli(dir, ['run', '--dry-run', '--json']).stdout);
    const panel = clean.observation.checks.find((check) => check.name === 'panel_agent_line');
    assert.equal(panel.ok, true);
    assert.match(panel.detail, /agent line/);

    const scriptPath = path.join(dir, 'workink-bypass.user.js');
    fs.writeFileSync(
      scriptPath,
      fs.readFileSync(scriptPath, 'utf8').replace('class="agent-line"', 'class="agent-text"')
    );
    const broken = JSON.parse(runCli(dir, ['run', '--dry-run', '--json']).stdout);
    const panelBroken = broken.observation.checks.find((check) => check.name === 'panel_agent_line');
    assert.equal(panelBroken.ok, false);
    assert.match(panelBroken.detail, /missing agent line/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('real CLI English check covers the research docs', () => {
  const dir = copyRepoToTemp();
  try {
    const docsDir = path.join(dir, 'docs', 'research');
    fs.mkdirSync(docsDir, { recursive: true });
    fs.writeFileSync(
      path.join(docsDir, 'round-1.5.0.md'),
      '# Round 1.5.0 — 2026-12-30\n\nEsto es una prueba para ver el texto.\n'
    );
    const report = JSON.parse(runCli(dir, ['run', '--dry-run', '--json']).stdout);
    const english = report.observation.checks.find((check) => check.name === 'english_check');
    assert.equal(english.ok, false);
    assert.match(english.detail, /docs\/research\/round-1\.5\.0\.md/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
