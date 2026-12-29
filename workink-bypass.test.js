'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const scriptPath = path.join(__dirname, 'workink-bypass.user.js');
const scriptSource = fs.readFileSync(scriptPath, 'utf8');

const {
  DEFAULT_CONFIG,
  MONETIZATION_TYPES,
  FALLBACK_MONETIZATION_SEQUENCE,
  mergeConfig,
  decodeDuf,
  getDestinationUrl,
  hasTypeName,
  detectMonetizations,
  buildMonetizationEvents,
  buildStepList,
  formatStats,
  resolveBadgeVisible,
} = require('./workink-bypass.user.js');

function makeDuf(url, urlSafe) {
  let b64 = Buffer.from(url, 'utf8').toString('base64');
  if (urlSafe) b64 = b64.replace(/\+/g, '-').replace(/\//g, '_');
  return b64.split('').reverse().join('');
}

test('userscript header has version 1.1.0 and valid update URLs', () => {
  assert.match(scriptSource, /@version\s+1\.1\.0/);
  assert.match(
    scriptSource,
    /@updateURL\s+https:\/\/raw\.githubusercontent\.com\/ezurinho\/workink-bypass\/main\/workink-bypass\.user\.js/
  );
  assert.match(
    scriptSource,
    /@downloadURL\s+https:\/\/raw\.githubusercontent\.com\/ezurinho\/workink-bypass\/main\/workink-bypass\.user\.js/
  );
});

test('DEFAULT_CONFIG has the new 1.1.0 options', () => {
  assert.equal(DEFAULT_CONFIG.showStats, true);
  assert.equal(DEFAULT_CONFIG.showBadge, true);
  assert.equal(DEFAULT_CONFIG.destinationRetries, 4);
  assert.equal(DEFAULT_CONFIG.destinationRetryDelay, 800);
  assert.equal(DEFAULT_CONFIG.debug, false);
  assert.ok(MONETIZATION_TYPES.includes('browserExtension2'));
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
