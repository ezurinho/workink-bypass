'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const scriptPath = path.join(__dirname, 'workink-bypass.user.js');
const scriptSource = fs.readFileSync(scriptPath, 'utf8');
const readmeSource = fs.readFileSync(path.join(__dirname, 'README.md'), 'utf8');
const changelogSource = fs.readFileSync(path.join(__dirname, 'CHANGELOG.md'), 'utf8');

const {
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

test('userscript header has version 1.2.0 and valid update URLs', () => {
  assert.match(scriptSource, /@version\s+1\.2\.0/);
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

test('docs cover the 1.2.0 options and release', () => {
  assert.match(changelogSource, /## 1\.2\.0/);
  for (const key of Object.keys(DEFAULT_CONFIG)) {
    assert.ok(readmeSource.includes(key + ':'), 'README config block missing ' + key);
  }
  assert.ok(readmeSource.includes('Alt+Shift+G'));
  assert.ok(readmeSource.includes('outgoing.work.ink'));
  assert.ok(readmeSource.includes('blockDetections'));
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
