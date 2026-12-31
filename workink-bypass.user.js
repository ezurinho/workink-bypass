// ==UserScript==
// @name         Work.ink Bypass
// @namespace    https://github.com/ezurinho/workink-bypass
// @version      1.12.0
// @description  Skips the work.ink ad steps and sends you straight to the destination.
// @author       ezurinho
// @match        *://work.ink/*
// @match        *://*.work.ink/*
// @match        *://workink.click/*
// @match        *://*.workink.click/*
// @match        *://workink.net/*
// @match        *://*.workink.net/*
// @match        *://workink.me/*
// @match        *://*.workink.me/*
// @match        *://*/direct/?*
// @run-at       document-start
// @grant        none
// @license      MIT
// @downloadURL  https://raw.githubusercontent.com/ezurinho/workink-bypass/main/workink-bypass.user.js
// @updateURL    https://raw.githubusercontent.com/ezurinho/workink-bypass/main/workink-bypass.user.js
// ==/UserScript==

(function () {
  'use strict';

  const SCRIPT_VERSION = '1.12.0'; // synced to package.json by the repo agent

  /* ------------------------------------------------------------------ *
   *  Settings
   * ------------------------------------------------------------------ */
  const DEFAULT_CONFIG = {
    skipSocials: true,          // auto-complete the "follow / join" steps
    skipMonetization: true,     // auto-complete the ad / task steps
    blockPopups: true,          // block workink.click and pass.work.ink tabs
    blockDetections: true,      // block adblock, proxy, focus and bot checks
    hidePaywall: true,          // hide the work.ink paywall modal
    autoClick: true,            // click the final "Proceed to destination" button
    showBadge: true,            // show the status pill by default
    showStats: true,            // show the skipped step count in the badge
    socialDelay: 1200,          // ms between social steps
    monetizationDelay: 400,     // ms between monetization steps
    destinationDelay: 20000,    // ms to wait after the destination arrives before the final click
    destinationRetries: 4,      // retries when the page is not ready or the final button is missing
    destinationRetryDelay: 800, // ms between destination retries
    debug: false,               // log WebSocket packets and steps to the console
  };

  function parseBool(value, fallback) {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value !== 0;
    if (typeof value === 'string') {
      const text = value.trim().toLowerCase();
      if (text === '' || text === '0' || text === 'false' || text === 'off' || text === 'no') return false;
      return true;
    }
    return fallback;
  }

  function mergeConfig(defaults, overrides) {
    const base = defaults && typeof defaults === 'object' ? defaults : {};
    const extra = overrides && typeof overrides === 'object' ? overrides : {};
    const out = {};

    Object.keys(base).forEach((key) => {
      const fallback = base[key];
      if (!Object.prototype.hasOwnProperty.call(extra, key)) {
        out[key] = fallback;
        return;
      }

      const value = extra[key];
      if (value === undefined || value === null) {
        out[key] = fallback;
      } else if (typeof fallback === 'boolean') {
        out[key] = parseBool(value, fallback);
      } else if (typeof fallback === 'number') {
        const num = Number(value);
        out[key] = Number.isFinite(num) && num >= 0 ? num : fallback;
      } else if (typeof fallback === 'string') {
        out[key] = String(value);
      } else {
        out[key] = value;
      }
    });

    return out;
  }

  function readStoredJson(key) {
    try {
      if (typeof localStorage === 'undefined') return null;
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch (err) {
      return null;
    }
  }

  function loadConfig() {
    let cfg = mergeConfig(DEFAULT_CONFIG, readStoredJson('wi-bypass-config'));
    try {
      if (typeof window !== 'undefined' && window.WORKINK_BYPASS_CONFIG && typeof window.WORKINK_BYPASS_CONFIG === 'object') {
        cfg = mergeConfig(cfg, window.WORKINK_BYPASS_CONFIG);
      }
    } catch (err) {}
    return cfg;
  }

  const CONFIG = loadConfig();

  /* ------------------------------------------------------------------ *
   *  Logging
   * ------------------------------------------------------------------ */
  const log = (...args) => {
    if (!CONFIG.debug) return;
    try {
      console.log('%c[wi-bypass]', 'color:#7c5cff;font-weight:700', ...args);
    } catch (err) {}
  };

  /* ------------------------------------------------------------------ *
   *  Pure helpers (also used by workink-bypass.test.js)
   * ------------------------------------------------------------------ */
  function decodeBase64(text) {
    let b64 = String(text || '')
      .trim()
      .replace(/ /g, '+')
      .replace(/-/g, '+')
      .replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    return atob(b64);
  }

  function decodeDuf(url, base) {
    try {
      const baseUrl = base || (typeof location !== 'undefined' && location.href) || 'https://work.ink/';
      const parsed = new URL(url, baseUrl);
      const duf = parsed.searchParams.get('duf');
      if (!duf) return url;

      const candidates = [duf.split('').reverse().join(''), duf];
      for (let i = 0; i < candidates.length; i += 1) {
        try {
          const decoded = decodeBase64(candidates[i]);
          if (/^https?:\/\//i.test(decoded)) return decoded;
        } catch (err) {}
      }
    } catch (err) {
      recordError('duf decode', err);
      log('duf decode failed', err);
    }
    return url;
  }

  const OUTGOING_WORKINK_KEY = '3ksx4i5MEPdnj3RaobgT8sAK948gaqgqerfijoeiojerf';

  function decodeBase64UrlBytes(text) {
    let b64 = String(text || '')
      .trim()
      .replace(/ /g, '+')
      .replace(/-/g, '+')
      .replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    const binary = atob(b64);
    const bytes = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i += 1) bytes[i] = binary.charCodeAt(i);
    return bytes;
  }

  function decryptOutgoingToken(token) {
    try {
      const bytes = decodeBase64UrlBytes(token);
      const key = OUTGOING_WORKINK_KEY;
      const out = new Uint8Array(bytes.length);
      for (let i = 0; i < bytes.length; i += 1) {
        out[i] = bytes[i] ^ (key.charCodeAt(i % key.length) & 0xff);
      }
      let text = '';
      for (let i = 0; i < out.length; i += 1) text += String.fromCharCode(out[i]);
      let match = text.match(/https?:\/\/[^\s"'<>]+/i);
      if (!match) {
        try {
          match = decodeURIComponent(text).match(/https?:\/\/[^\s"'<>]+/i);
        } catch (err) {}
      }
      return match ? match[0] : '';
    } catch (err) {
      return '';
    }
  }

  function decodeOutgoingWorkInkUrl(rawUrl) {
    try {
      const parsed = new URL(String(rawUrl || ''));
      if (!/(^|\.)outgoing\.work\.ink$/i.test(parsed.hostname)) return rawUrl;
      let token = (parsed.searchParams.get('url') || '').trim();
      if (!token) {
        const last = parsed.pathname.split('/').filter(Boolean).pop() || '';
        token = last.startsWith('url=') ? last.slice(4) : last;
      }
      try {
        token = decodeURIComponent(token);
      } catch (err) {}
      if (!token) return rawUrl;
      const decoded = decryptOutgoingToken(token);
      return /^https?:\/\//i.test(decoded) ? decoded : rawUrl;
    } catch (err) {
      return rawUrl;
    }
  }

  function resolveDestination(url, base) {
    let current = String(url || '');
    for (let i = 0; i < 3; i += 1) {
      const next = decodeDuf(decodeOutgoingWorkInkUrl(current), base);
      if (!next || next === current) break;
      current = next;
    }
    return current;
  }

  function classifyHost(hostname) {
    const host = String(hostname || '').toLowerCase().replace(/\.$/, '');
    if (!host) return 'direct';
    if (host === 'pass.work.ink') return 'pass';
    if (host === 'outgoing.work.ink') return 'direct';
    if (host === 'workink.click' || host.endsWith('.workink.click')) return 'click';
    if (
      host === 'work.ink' ||
      host.endsWith('.work.ink') ||
      host === 'workink.net' ||
      host.endsWith('.workink.net') ||
      host === 'workink.me' ||
      host.endsWith('.workink.me')
    ) {
      return 'link';
    }
    return 'direct';
  }

  const POPUP_ALLOW_HOSTS = ['ko-fi.com', 'greasyfork.org', 'github.com'];

  function hostMatches(host, list) {
    const value = String(host || '').toLowerCase();
    return list.some((item) => value === item || value.endsWith('.' + item));
  }

  function isAdPopupHost(hostname) {
    const host = String(hostname || '').toLowerCase();
    if (!host) return false;
    if (host === 'pass.work.ink') return true;
    if (host === 'workink.click' || host.endsWith('.workink.click')) return true;
    if (host === 'spur.us' || host.endsWith('.spur.us')) return true;
    if (host.includes('monocle')) return true;
    return false;
  }

  function parseUrlSafe(url, base) {
    try {
      return new URL(String(url || ''), base || 'https://work.ink/');
    } catch (err) {
      return null;
    }
  }

  function shouldBlockPopupLink(href, options) {
    const opts = options || {};
    const raw = String(href || '').trim();
    if (!raw || raw.startsWith('#')) return false;
    const parsed = parseUrlSafe(raw, opts.base);
    if (!parsed) return false;
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
    if (hostMatches(parsed.hostname, POPUP_ALLOW_HOSTS)) return false;
    if (opts.destination && parsed.href === opts.destination) return false;
    if (isAdPopupHost(parsed.hostname)) return true;
    return opts.target === '_blank';
  }

  const BLOCKED_CLIENT_PACKETS = [
    'c_adblocker_detected',
    'c_monocle',
    'c_env_check',
    'c_focus_lost',
    'c_bot_detected',
  ];

  function parsePacket(raw) {
    try {
      const msg = JSON.parse(raw);
      return msg && typeof msg === 'object' ? msg : null;
    } catch (err) {
      return null;
    }
  }

  function filterClientPacket(raw, enabled) {
    if (enabled === false) return raw;
    if (typeof raw !== 'string') return raw;
    const msg = parsePacket(raw);
    if (!msg || typeof msg.type !== 'string') return raw;
    return BLOCKED_CLIENT_PACKETS.includes(msg.type) ? null : raw;
  }

  function sanitizeServerMessage(raw, enabled) {
    if (enabled === false) return raw;
    if (typeof raw !== 'string') return raw;
    const msg = parsePacket(raw);
    if (!msg || msg.type !== 's_link_info') return raw;
    const payload = msg.payload;
    if (!payload || typeof payload !== 'object') return raw;
    if (payload.isAdblockEnabled) {
      payload.isAdblockEnabled = false;
      return JSON.stringify(msg);
    }
    return raw;
  }

  function buildTokenConfirm(payload) {
    if (!payload || typeof payload !== 'object') return null;
    const inner = payload.payload && typeof payload.payload === 'object' ? payload.payload : {};
    const token = inner.token || payload.token;
    if (!token) return null;
    return {
      type: payload.type || 'browserExtension',
      token: token,
    };
  }

  async function readFrameText(data) {
    if (typeof data === 'string') return data;
    if (!data) return '';
    if (typeof data.text === 'function') return data.text();
    if (typeof ArrayBuffer !== 'undefined') {
      if (data instanceof ArrayBuffer) return new TextDecoder().decode(new Uint8Array(data));
      if (ArrayBuffer.isView(data)) return new TextDecoder().decode(data);
    }
    return String(data);
  }

  function getDestinationWaitMs(config) {
    const value = Number(config && config.destinationDelay);
    return Number.isFinite(value) && value > 0 ? value : 0;
  }

  function computeRemainingWait(startedAt, now, delayMs) {
    const start = Number(startedAt);
    const end = Number(now);
    const elapsed = Number.isFinite(start) && Number.isFinite(end) ? Math.max(0, end - start) : 0;
    const delay = Math.max(0, Number(delayMs) || 0);
    return Math.max(0, delay - elapsed);
  }

  function formatCountdown(ms) {
    const total = Math.max(0, Math.ceil((Number(ms) || 0) / 1000));
    if (total >= 60) {
      const mins = Math.floor(total / 60);
      const secs = total % 60;
      return mins + 'm ' + String(secs).padStart(2, '0') + 's';
    }
    return total + 's';
  }

  function getDestinationUrl(payload) {
    if (!payload) return '';
    if (typeof payload === 'string') return payload;
    const raw = payload.url || payload.destination || payload.link || payload.redirect;
    return typeof raw === 'string' ? raw : '';
  }

  function hasTypeName(text, type) {
    const escaped = String(type).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    return new RegExp('(^|[^A-Za-z0-9_])' + escaped + '($|[^A-Za-z0-9_])').test(text);
  }

  const MONETIZATION_TYPES = [
    'readArticles',
    'readArticles2',
    'browserExtension',
    'browserExtension2',
    'operaGX',
    'norton',
    'externalArticles',
    'pdfeditor',
    'betterdeals',
  ];

  function detectMonetizations(payload) {
    const script = String((payload && (payload.monetizationScript || payload.script)) || '');
    const found = [];
    const add = (type) => {
      if (typeof type === 'string' && type && !found.includes(type)) found.push(type);
    };

    MONETIZATION_TYPES.forEach((type) => {
      if (hasTypeName(script, type)) add(type);
    });

    [payload && payload.monetizations, payload && payload.monetizationTypes].forEach((list) => {
      if (!Array.isArray(list)) return;
      list.forEach((item) => {
        if (typeof item === 'string') add(item);
        else if (item && typeof item === 'object') add(item.type || item.name);
      });
    });

    return found;
  }

  const MONETIZATION_SEQUENCES = {
    readArticles: [
      { event: 'start', delay: 0 },
      { event: 'closeClicked', delay: 600 },
    ],
    readArticles2: [{ event: 'read', delay: 0 }],
    browserExtension: [{ event: 'start', delay: 0 }],
    browserExtension2: [{ event: 'start', delay: 0 }],
    operaGX: [
      { event: 'start', delay: 0 },
      { event: 'installClicked', delay: 300 },
    ],
    norton: [
      { event: 'start', delay: 0 },
      { event: 'installClicked', delay: 300 },
    ],
    externalArticles: [
      { event: 'start', delay: 0 },
      { event: 'installClicked', delay: 300 },
    ],
    pdfeditor: [{ event: 'installed', delay: 0 }],
    betterdeals: [{ event: 'installed', delay: 0 }],
  };

  const FALLBACK_MONETIZATION_SEQUENCE = [
    { event: 'start', delay: 0 },
    { event: 'installClicked', delay: 300 },
    { event: 'installed', delay: 1200 },
  ];

  function buildMonetizationEvents(type) {
    const sequence = MONETIZATION_SEQUENCES[type] || FALLBACK_MONETIZATION_SEQUENCE;
    return sequence.map((step) => ({ event: step.event, delay: step.delay }));
  }

  function buildStepList(options) {
    const opts = options || {};
    const cfg = opts.config || {};
    const socials = Array.isArray(opts.socials) ? opts.socials : [];
    const monetizations = Array.isArray(opts.monetizations) ? opts.monetizations : [];
    const steps = [];
    let delay = 0;

    if (cfg.skipSocials) {
      socials.forEach((social) => {
        const url = social && social.url;
        if (!url) return;
        steps.push({ kind: 'social', url, delay });
        delay += Number(cfg.socialDelay) || 0;
      });
    }

    if (cfg.skipMonetization) {
      delay += Number(cfg.monetizationDelay) || 0;
      monetizations.forEach((type) => {
        if (!type) return;
        steps.push({ kind: 'monetization', type, delay });
        delay += Number(cfg.monetizationDelay) || 0;
      });
    }

    return steps;
  }

  function formatStats(stats) {
    const socials = Math.max(0, Math.floor(Number(stats && stats.socials) || 0));
    const monetizations = Math.max(0, Math.floor(Number(stats && stats.monetizations) || 0));
    const total = socials + monetizations;
    return {
      socials,
      monetizations,
      total,
      label: total + ' skipped',
      detail: 'Social: ' + socials + ' · Ads: ' + monetizations,
    };
  }

  function resolveBadgeVisible(defaultShow, savedPref) {
    if (savedPref === '1' || savedPref === true) return false;
    if (savedPref === '0' || savedPref === false) return true;
    return Boolean(defaultShow);
  }

  /* ------------------------------------------------------------------ *
   *  Repo agent core (built from src/agent.js — do not edit by hand)
   * ------------------------------------------------------------------ */
  // >>> agent-core:start
  // Built from src/agent.js by tools/build.mjs. Do not edit this block by hand.
  /* Repo agent core for workink-bypass.
   *
   * One small autonomous agent per ezurinho repo. No LLM, no chat, no network.
   * It runs the same loop everywhere:
   *   OBSERVE -> DECIDE -> ACT -> LEARN
   *
   * This file is pure JavaScript: no DOM, no Node APIs.
   * The Node CLI (tools/agent-cli.mjs) imports it.
   * tools/build.mjs copies it into workink-bypass.user.js.
   */
  (function (root, factory) {
    'use strict';
    var api = factory();
    if (typeof module === 'object' && module && module.exports) module.exports = api;
    if (root && typeof root === 'object') root.WorkinkBypassAgent = api;
  })(typeof window !== 'undefined' ? window : null, function () {
    'use strict';

    var REPO = 'ezurinho/workink-bypass';
    var MEMORY_VERSION = 1;
    var HISTORY_LIMIT = 200;
    var BLOCK_AFTER_FAILURES = 2;
    var COOLDOWN_MS = 30 * 60 * 1000;
    var COOLDOWN_MAX_MS = 24 * 60 * 60 * 1000;
    var RECENCY_ALPHA = 0.35;
    var CONTEXT_WEIGHT = 0.5;
    var CONTEXT_RECENCY_WEIGHT = 0.4;
    var CONTEXT_RECENCY_MIN_TRIES = 4;
    var RECENCY_WEIGHT = 0.4;
    var CONFIDENCE_PRIOR = 4;
    var EXPLORE_PENALTY = 0.5;
    var STREAK_PENALTY = 0.85;
    var WIN_STREAK_MIN = 4;
    var WIN_STREAK_BONUS = 0.05;
    var WIN_STREAK_BONUS_MAX = 0.15;
    var RECENT_HISTORY_WINDOW = 20;
    var STALE_AFTER_MS = 12 * 60 * 60 * 1000;
    var STALE_HALF_LIFE_MS = 3 * 24 * 60 * 60 * 1000;
    var CONTEXT_MAX_AGE_MS = 90 * 24 * 60 * 60 * 1000;

    var BROWSER_KEYS = {
      config: 'wi-bypass-config',
      badge: 'wi-bypass-badge-hidden',
      count: 'wi-bypass-count',
      errors: 'wi-bypass-errors',
      memory: 'wi-bypass-agent-memory',
    };

    /* ------------------------------------------------------------------ *
     *  Small helpers
     * ------------------------------------------------------------------ */

    function isObject(value) {
      return Boolean(value) && typeof value === 'object' && !Array.isArray(value);
    }

    function toCount(value) {
      var n = Number(value);
      return Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
    }

    function round4(value) {
      var n = Number(value);
      return Number.isFinite(n) ? Math.round(n * 10000) / 10000 : 0;
    }

    function nowIso(now) {
      if (now instanceof Date) return now.toISOString();
      if (typeof now === 'string' && now) return now;
      return new Date().toISOString();
    }

    function parseTime(value) {
      if (value instanceof Date) {
        var t = value.getTime();
        return Number.isFinite(t) ? t : NaN;
      }
      if (typeof value === 'number' && Number.isFinite(value)) return value;
      if (typeof value === 'string' && value) {
        var ms = Date.parse(value);
        return Number.isFinite(ms) ? ms : NaN;
      }
      return NaN;
    }

    function clamp01(value) {
      var n = Number(value);
      if (!Number.isFinite(n)) return 0;
      return Math.min(1, Math.max(0, n));
    }

    function contextOf(candidate) {
      return candidate && candidate.context != null ? String(candidate.context) : '';
    }

    /* ------------------------------------------------------------------ *
     *  Memory (same schema in the repo and in the userscript)
     * ------------------------------------------------------------------ */

    function createMemory() {
      return { version: MEMORY_VERSION, stats: {}, blocked: [], history: [] };
    }

    function normalizeStat(stat) {
      var out = { wins: 0, losses: 0, tries: 0, last: null, ema: 0.5, streak: 0 };
      if (!isObject(stat)) return out;
      out.wins = toCount(stat.wins);
      out.losses = toCount(stat.losses);
      out.tries = Math.max(toCount(stat.tries), out.wins + out.losses);
      out.last = typeof stat.last === 'string' ? stat.last : null;
      if (Number.isFinite(Number(stat.ema))) {
        out.ema = round4(clamp01(Number(stat.ema)));
      } else if (out.wins + out.losses > 0) {
        out.ema = round4((out.wins + 1) / (out.wins + out.losses + 2));
      }
      out.streak = toCount(stat.streak);
      return out;
    }

    function normalizeContexts(raw) {
      var out = {};
      if (!isObject(raw)) return out;
      Object.keys(raw).forEach(function (kind) {
        if (!kind || !isObject(raw[kind])) return;
        var map = {};
        Object.keys(raw[kind]).forEach(function (context) {
          if (!isObject(raw[kind][context])) return;
          map[context] = normalizeStat(raw[kind][context]);
        });
        if (Object.keys(map).length) out[kind] = map;
      });
      return out;
    }

    function rebuildContextsFromHistory(history) {
      var out = {};
      (Array.isArray(history) ? history : []).forEach(function (item) {
        if (!item || !item.kind) return;
        var kind = item.kind;
        var context = contextOf(item);
        if (!isObject(out[kind])) out[kind] = {};
        var stat = isObject(out[kind][context])
          ? out[kind][context]
          : { wins: 0, losses: 0, tries: 0, last: null, ema: 0.5, streak: 0 };
        stat.tries += 1;
        if (item.ok) {
          stat.wins += 1;
          stat.streak = 0;
          stat.ema = round4(stat.ema + RECENCY_ALPHA * (1 - stat.ema));
        } else {
          stat.losses += 1;
          stat.streak += 1;
          stat.ema = round4(stat.ema + RECENCY_ALPHA * (0 - stat.ema));
        }
        if (item.ts) stat.last = item.ts;
        out[kind][context] = stat;
      });
      return out;
    }

    function cooldownMs(failures) {
      var extra = Math.max(0, toCount(failures) - BLOCK_AFTER_FAILURES);
      return Math.min(COOLDOWN_MS * Math.pow(2, extra), COOLDOWN_MAX_MS);
    }

    function retryAfterIso(ts, failures) {
      var ms = parseTime(ts);
      if (!Number.isFinite(ms)) return null;
      return new Date(ms + cooldownMs(failures)).toISOString();
    }

    function findBlocked(list, kind, context) {
      for (var i = 0; i < list.length; i += 1) {
        if (list[i] && list[i].kind === kind && list[i].context === context) return list[i];
      }
      return null;
    }

    function normalizeObservationSummary(raw) {
      if (!isObject(raw)) return null;
      return {
        ts: typeof raw.ts === 'string' ? raw.ts : '',
        version: typeof raw.version === 'string' ? raw.version : '',
        checks_ok: toCount(raw.checks_ok),
        checks_total: toCount(raw.checks_total),
        failed: Array.isArray(raw.failed)
          ? raw.failed.filter(function (item) {
              return typeof item === 'string' && item;
            }).slice(0, 10)
          : [],
        tests: isObject(raw.tests)
          ? {
              passed: toCount(raw.tests.passed),
              total: toCount(raw.tests.total),
              failed: toCount(raw.tests.failed),
            }
          : { passed: 0, total: 0, failed: 0 },
        action: typeof raw.action === 'string' && raw.action ? raw.action : null,
        ok: typeof raw.ok === 'boolean' ? raw.ok : null,
      };
    }

    function normalizeLastTests(raw) {
      if (!isObject(raw) || typeof raw.fingerprint !== 'string' || !raw.fingerprint || !isObject(raw.result)) return null;
      return {
        fingerprint: raw.fingerprint,
        result: {
          total: toCount(raw.result.total),
          passed: toCount(raw.result.passed),
          failed: toCount(raw.result.failed),
          skipped: toCount(raw.result.skipped),
          command: typeof raw.result.command === 'string' ? raw.result.command : 'node --test',
          failed_names: Array.isArray(raw.result.failed_names)
            ? raw.result.failed_names.filter(function (item) {
                return typeof item === 'string' && item;
              }).slice(0, 5)
            : [],
        },
      };
    }

    function normalizeMemory(raw) {
      var mem = createMemory();
      if (!isObject(raw)) return mem;

      if (isObject(raw.stats)) {
        Object.keys(raw.stats).forEach(function (kind) {
          if (!kind) return;
          mem.stats[kind] = normalizeStat(raw.stats[kind]);
        });
      }

      if (Array.isArray(raw.blocked)) {
        raw.blocked.forEach(function (entry) {
          if (!isObject(entry) || typeof entry.kind !== 'string' || !entry.kind) return;
          var context = contextOf(entry);
          var failures = toCount(entry.failures);
          if (failures < BLOCK_AFTER_FAILURES) return;
          var existing = findBlocked(mem.blocked, entry.kind, context);
          var since = typeof entry.since === 'string' && entry.since ? entry.since : null;
          var retryAfter = typeof entry.retry_after === 'string' && entry.retry_after ? entry.retry_after : null;
          if (!retryAfter && since) retryAfter = retryAfterIso(since, failures);
          var blockedDetail = typeof entry.detail === 'string' ? entry.detail.slice(0, 300) : '';
          if (existing) {
            existing.failures = Math.max(existing.failures, failures);
            existing.since = existing.since || since;
            existing.retry_after = existing.retry_after || retryAfter;
            existing.detail = existing.detail || blockedDetail;
          } else {
            mem.blocked.push({
              kind: entry.kind,
              context: context,
              failures: failures,
              since: since,
              retry_after: retryAfter,
              detail: blockedDetail,
            });
          }
        });
      }

      if (Array.isArray(raw.history)) {
        mem.history = raw.history
          .filter(isObject)
          .map(function (item) {
            return {
              ts: typeof item.ts === 'string' ? item.ts : '',
              kind: typeof item.kind === 'string' ? item.kind : '',
              context: contextOf(item),
              score: round4(item.score),
              ok: Boolean(item.ok),
              detail: typeof item.detail === 'string' ? item.detail.slice(0, 500) : '',
            };
          })
          .filter(function (item) {
            return item.kind;
          });
        if (mem.history.length > HISTORY_LIMIT) {
          mem.history = mem.history.slice(mem.history.length - HISTORY_LIMIT);
        }
      }

      if (isObject(raw.contexts)) {
        var contexts = normalizeContexts(raw.contexts);
        if (Object.keys(contexts).length) mem.contexts = contexts;
      } else if (mem.history.length) {
        var rebuilt = rebuildContextsFromHistory(mem.history);
        if (Object.keys(rebuilt).length) mem.contexts = rebuilt;
      }

      if (raw.cycles !== undefined && Number.isFinite(Number(raw.cycles))) {
        mem.cycles = toCount(raw.cycles);
      }
      if (isObject(raw.last_observation)) {
        var summary = normalizeObservationSummary(raw.last_observation);
        if (summary) mem.last_observation = summary;
      }
      if (isObject(raw.last_tests)) {
        var lastTests = normalizeLastTests(raw.last_tests);
        if (lastTests) mem.last_tests = lastTests;
      }

      return mem;
    }

    function rate(memory, kind) {
      var stats = memory && isObject(memory.stats) ? memory.stats : {};
      var stat = stats[kind];
      var wins = stat ? toCount(stat.wins) : 0;
      var losses = stat ? toCount(stat.losses) : 0;
      return (wins + 1) / (wins + losses + 2);
    }

    function contextStat(memory, kind, context) {
      var map = memory && isObject(memory.contexts) && isObject(memory.contexts[kind]) ? memory.contexts[kind] : null;
      return map ? map[contextOf({ context: context })] || null : null;
    }

    function contextRate(memory, kind, context) {
      var stat = contextStat(memory, kind, context);
      var wins = stat ? toCount(stat.wins) : 0;
      var losses = stat ? toCount(stat.losses) : 0;
      return (wins + 1) / (wins + losses + 2);
    }

    function recentRate(memory, kind) {
      var stats = memory && isObject(memory.stats) ? memory.stats : {};
      var stat = stats[kind];
      if (!stat) return 0.5;
      if (Number.isFinite(Number(stat.ema))) return clamp01(Number(stat.ema));
      var wins = toCount(stat.wins);
      var losses = toCount(stat.losses);
      if (wins + losses > 0) return (wins + 1) / (wins + losses + 2);
      return 0.5;
    }

    function staleDecay(last, now) {
      var lastMs = parseTime(last);
      var nowMs = parseTime(now);
      if (!Number.isFinite(lastMs) || !Number.isFinite(nowMs)) return 1;
      var age = nowMs - lastMs;
      if (age <= STALE_AFTER_MS) return 1;
      return Math.pow(0.5, (age - STALE_AFTER_MS) / STALE_HALF_LIFE_MS);
    }

    function contextAgeMs(stat, now) {
      var lastMs = parseTime(stat && stat.last);
      var nowMs = parseTime(now);
      if (!Number.isFinite(lastMs) || !Number.isFinite(nowMs)) return 0;
      return Math.max(0, nowMs - lastMs);
    }

    function isContextStale(stat, now, maxAgeMs) {
      if (!stat || !stat.last) return false;
      var limit = Number.isFinite(Number(maxAgeMs)) ? Number(maxAgeMs) : CONTEXT_MAX_AGE_MS;
      return contextAgeMs(stat, now) > limit;
    }

    function staleFactor(memory, kind, now) {
      var stats = memory && isObject(memory.stats) ? memory.stats : {};
      var stat = stats[kind];
      if (!stat) return 1;
      return round4(staleDecay(stat.last, now));
    }

    function contextTries(memory, kind, context) {
      var stat = contextStat(memory, kind, context);
      return stat ? toCount(stat.tries) : 0;
    }

    function contextWeight(memory, kind, context, now) {
      var stat = contextStat(memory, kind, context);
      var tries = stat ? toCount(stat.tries) : 0;
      var weight = CONTEXT_WEIGHT * ((tries + 1) / (tries + 2));
      if (!tries) return weight;
      return weight * staleDecay(stat.last, now);
    }

    function contextRecentRate(memory, kind, context) {
      var stat = contextStat(memory, kind, context);
      if (!stat) return 0.5;
      if (Number.isFinite(Number(stat.ema))) return clamp01(Number(stat.ema));
      var wins = toCount(stat.wins);
      var losses = toCount(stat.losses);
      if (wins + losses > 0) return (wins + 1) / (wins + losses + 2);
      return 0.5;
    }

    function contextEffectiveRate(memory, kind, context) {
      var stat = contextStat(memory, kind, context);
      var tries = stat ? toCount(stat.tries) : 0;
      var laplace = contextRate(memory, kind, context);
      if (tries < CONTEXT_RECENCY_MIN_TRIES) return round4(laplace);
      var recent = contextRecentRate(memory, kind, context);
      return round4((1 - CONTEXT_RECENCY_WEIGHT) * laplace + CONTEXT_RECENCY_WEIGHT * recent);
    }

    function effectiveRate(memory, kind, context, now) {
      var kindRate = rate(memory, kind);
      var ctxRate = contextEffectiveRate(memory, kind, context);
      var weight = contextWeight(memory, kind, context, now);
      var baseRate = (1 - weight) * kindRate + weight * ctxRate;
      var recent = recentRate(memory, kind);
      var blended = (1 - RECENCY_WEIGHT) * baseRate + RECENCY_WEIGHT * recent;
      var decay = staleDecay(memory && isObject(memory.stats) && memory.stats[kind] ? memory.stats[kind].last : null, now);
      if (decay < 1) blended = 0.5 + (blended - 0.5) * decay;
      return round4(blended);
    }

    function confidence(memory, kind) {
      var stats = memory && isObject(memory.stats) ? memory.stats : {};
      var stat = stats[kind];
      var tries = stat ? toCount(stat.tries) : 0;
      return tries / (tries + CONFIDENCE_PRIOR);
    }

    function trendOf(rateValue, recentValue) {
      var r = Number(rateValue);
      var n = Number(recentValue);
      if (!Number.isFinite(r) || !Number.isFinite(n)) return 'flat';
      if (n > r + 0.02) return 'up';
      if (n < r - 0.02) return 'down';
      return 'flat';
    }

    function hitRate(memory) {
      var stats = memory && isObject(memory.stats) ? memory.stats : {};
      var wins = 0;
      var tries = 0;
      Object.keys(stats).forEach(function (kind) {
        var stat = stats[kind];
        wins += toCount(stat && stat.wins);
        tries += toCount(stat && stat.tries);
      });
      return tries > 0 ? wins / tries : 0;
    }

    function recentOutcomes(memory, windowSize) {
      var history = memory && Array.isArray(memory.history) ? memory.history : [];
      var size = toCount(windowSize) || RECENT_HISTORY_WINDOW;
      var slice = history.slice(-size);
      var wins = 0;
      slice.forEach(function (item) {
        if (item && item.ok) wins += 1;
      });
      return { wins: wins, tries: slice.length };
    }

    function recentHitRate(memory, windowSize) {
      var out = recentOutcomes(memory, windowSize);
      return out.tries > 0 ? round4(out.wins / out.tries) : 0;
    }

    function streakOf(memory, kind, context) {
      var stats = memory && isObject(memory.stats) ? memory.stats : {};
      var stat = stats[kind];
      var kindStreak = stat ? toCount(stat.streak) : 0;
      var map = memory && isObject(memory.contexts) && isObject(memory.contexts[kind]) ? memory.contexts[kind] : null;
      var ctxStat = map ? map[contextOf({ context: context })] : null;
      var ctxStreak = ctxStat ? toCount(ctxStat.streak) : 0;
      return Math.max(kindStreak, ctxStreak);
    }

    function streakCaution(memory, kind, context, now, flatPenalty) {
      var stats = memory && isObject(memory.stats) ? memory.stats : {};
      var stat = stats[kind];
      var kindStreak = stat ? toCount(stat.streak) : 0;
      var ctxStat = contextStat(memory, kind, context);
      var ctxStreak = ctxStat ? toCount(ctxStat.streak) : 0;
      var streak = Math.max(kindStreak, ctxStreak);
      if (streak <= 0) return 1;
      var last = kindStreak >= ctxStreak ? (stat ? stat.last : null) : (ctxStat ? ctxStat.last : null);
      var base = flatPenalty ? STREAK_PENALTY : streakPenalty(streak);
      var decay = staleDecay(last, now);
      return 1 - (1 - base) * decay;
    }

    function winStreakState(memory, kind, context) {
      var history = memory && Array.isArray(memory.history) ? memory.history : [];
      var kindCount = 0;
      var kindLast = null;
      var ctxCount = 0;
      var ctxLast = null;
      for (var i = history.length - 1; i >= 0; i -= 1) {
        var item = history[i];
        if (!item || item.kind !== kind) continue;
        if (!item.ok) break;
        kindCount += 1;
        if (!kindLast && item.ts) kindLast = item.ts;
      }
      for (var j = history.length - 1; j >= 0; j -= 1) {
        var entry = history[j];
        if (!entry || entry.kind !== kind || contextOf(entry) !== context) continue;
        if (!entry.ok) break;
        ctxCount += 1;
        if (!ctxLast && entry.ts) ctxLast = entry.ts;
      }
      if (kindCount >= ctxCount) return { streak: kindCount, last: kindLast };
      return { streak: ctxCount, last: ctxLast };
    }

    function winStreakBoost(memory, kind, context, now) {
      var info = winStreakState(memory, kind, context);
      if (info.streak < WIN_STREAK_MIN) return 1;
      var extra = info.streak - (WIN_STREAK_MIN - 1);
      var bonus = Math.min(extra * WIN_STREAK_BONUS, WIN_STREAK_BONUS_MAX);
      return round4(1 + bonus * staleDecay(info.last, now));
    }

    function isBlocked(memory, candidate, now) {
      if (!candidate) return false;
      var kind = String(candidate.kind || '');
      var context = contextOf(candidate);
      var list = memory && Array.isArray(memory.blocked) ? memory.blocked : [];
      var entry = findBlocked(list, kind, context);
      if (!entry || toCount(entry.failures) < BLOCK_AFTER_FAILURES) return false;
      if (now === undefined || now === null) return true;
      var nowMs = parseTime(now);
      var retryMs = parseTime(entry.retry_after);
      if (Number.isFinite(nowMs) && Number.isFinite(retryMs) && nowMs >= retryMs) return false;
      return true;
    }

    function isCooledDown(memory, candidate, now) {
      if (!candidate) return false;
      var kind = String(candidate.kind || '');
      var context = contextOf(candidate);
      var list = memory && Array.isArray(memory.blocked) ? memory.blocked : [];
      var entry = findBlocked(list, kind, context);
      if (!entry || toCount(entry.failures) < BLOCK_AFTER_FAILURES) return false;
      var nowMs = parseTime(now);
      var retryMs = parseTime(entry.retry_after);
      return Number.isFinite(nowMs) && Number.isFinite(retryMs) && nowMs >= retryMs;
    }


    function summarizeStat(stat, kindRateValue, kindRecentValue, kindConfidenceValue, winStreak) {
      var streakInfo = winStreak || { current: 0, best: 0 };
      return {
        wins: stat.wins,
        losses: stat.losses,
        tries: stat.tries,
        rate: round4(kindRateValue),
        recent: round4(kindRecentValue),
        confidence: round4(kindConfidenceValue),
        streak: toCount(stat.streak),
        win_streak: toCount(streakInfo.current),
        best_win_streak: toCount(streakInfo.best),
        last: stat.last || null,
      };
    }

    function winStreaksFromHistory(history) {
      var kinds = {};
      var contexts = {};
      (Array.isArray(history) ? history : []).forEach(function (item) {
        if (!item || !item.kind) return;
        var kind = item.kind;
        var context = contextOf(item);
        if (!isObject(kinds[kind])) kinds[kind] = { current: 0, best: 0 };
        if (!isObject(contexts[kind])) contexts[kind] = {};
        if (!isObject(contexts[kind][context])) contexts[kind][context] = { current: 0, best: 0 };
        [kinds[kind], contexts[kind][context]].forEach(function (entry) {
          if (item.ok) {
            entry.current += 1;
            if (entry.current > entry.best) entry.best = entry.current;
          } else {
            entry.current = 0;
          }
        });
      });
      return { kinds: kinds, contexts: contexts };
    }

    function lastFailuresFromHistory(history) {
      var kinds = {};
      var contexts = {};
      (Array.isArray(history) ? history : []).forEach(function (item) {
        if (!item || !item.kind || item.ok) return;
        var kind = item.kind;
        var context = contextOf(item);
        var info = { ts: item.ts || '', context: context, detail: item.detail || '' };
        kinds[kind] = info;
        if (!isObject(contexts[kind])) contexts[kind] = {};
        contexts[kind][context] = info;
      });
      return { kinds: kinds, contexts: contexts };
    }

    function summarizeMemory(memory) {
      var mem = normalizeMemory(memory);
      var perKind = {};
      var wins = 0;
      var tries = 0;
      var winStreaks = winStreaksFromHistory(mem.history);
      var lastFailures = lastFailuresFromHistory(mem.history);

      Object.keys(mem.stats)
        .sort()
        .forEach(function (kind) {
          var stat = mem.stats[kind];
          wins += stat.wins;
          tries += stat.tries;
          var entry = summarizeStat(stat, rate(mem, kind), recentRate(mem, kind), confidence(mem, kind), winStreaks.kinds[kind]);
          entry.trend = trendOf(entry.rate, entry.recent);
          entry.last_failure = lastFailures.kinds[kind] || null;
          var contexts = {};
          var map = isObject(mem.contexts) && isObject(mem.contexts[kind]) ? mem.contexts[kind] : {};
          Object.keys(map)
            .sort()
            .forEach(function (context) {
              var cstat = map[context];
              var contextStreaks = winStreaks.contexts[kind] && winStreaks.contexts[kind][context];
              contexts[context] = summarizeStat(
                cstat,
                (cstat.wins + 1) / (cstat.wins + cstat.losses + 2),
                cstat.ema,
                cstat.tries / (cstat.tries + CONFIDENCE_PRIOR),
                contextStreaks
              );
              contexts[context].weight = round4(contextWeight(mem, kind, context));
              contexts[context].trend = trendOf(contexts[context].rate, contexts[context].recent);
              contexts[context].last_failure =
                (lastFailures.contexts[kind] && lastFailures.contexts[kind][context]) || null;
            });
          entry.contexts = contexts;
          perKind[kind] = entry;
        });

      var blocked = mem.blocked
        .filter(function (entry) {
          return toCount(entry.failures) >= BLOCK_AFTER_FAILURES;
        })
        .map(function (entry) {
          return {
            kind: entry.kind,
            context: entry.context,
            failures: entry.failures,
            since: entry.since || null,
            retry_after: entry.retry_after || null,
            detail: entry.detail || '',
          };
        });
      var recent = recentOutcomes(mem);

      return {
        hit_rate: tries > 0 ? round4(wins / tries) : 0,
        wins: wins,
        tries: tries,
        recent_hit_rate: recent.tries > 0 ? round4(recent.wins / recent.tries) : 0,
        recent_wins: recent.wins,
        recent_tries: recent.tries,
        per_kind: perKind,
        blocked: blocked,
        blocked_count: blocked.length,
        cycles: toCount(mem.cycles),
        last_observation: mem.last_observation || null,
        last: mem.history.length ? mem.history[mem.history.length - 1] : null,
      };
    }

    function formatReportLine(title, memory) {
      var summary = summarizeMemory(memory);
      var pct = Math.round(summary.hit_rate * 100);
      return (
        'agent: ' +
        (title || 'nothing to do') +
        ' · hit rate ' +
        pct +
        '% (' +
        summary.wins +
        '/' +
        summary.tries +
        ') · ' +
        summary.blocked_count +
        ' blocked'
      );
    }

    /* ------------------------------------------------------------------ *
     *  Scoring and learning
     * ------------------------------------------------------------------ */

    function scoreCandidate(base, learnedRate) {
      var b = clamp01(base);
      var r = Number(learnedRate);
      if (!Number.isFinite(r)) r = 0.5;
      return round4(b * (0.25 + 0.75 * r));
    }

    function streakPenalty(streak) {
      var count = toCount(streak);
      if (count <= 0) return 1;
      return Math.pow(STREAK_PENALTY, Math.min(count, 4));
    }

    function rankCandidates(candidates, memory, options) {
      var mem = normalizeMemory(memory);
      var opts = options || {};
      var now = opts.now !== undefined && opts.now !== null ? opts.now : null;
      var list = (Array.isArray(candidates) ? candidates : [])
        .filter(Boolean)
        .map(function (item) {
          var kind = String(item.kind || '');
          var context = contextOf(item);
          var base = clamp01(item.base);
          var learned = effectiveRate(mem, kind, context, now);
          var blockedNow = isBlocked(mem, { kind: kind, context: context }, now);
          var retry = isCooledDown(mem, { kind: kind, context: context }, now);
          var streak = streakOf(mem, kind, context);
          var stale = staleFactor(mem, kind, now) < 1;
          var cautionFactor = streakCaution(mem, kind, context, now, blockedNow);
          var winBoost = winStreakBoost(mem, kind, context, now);
          var score = scoreCandidate(base, learned);
          if (streak > 0) score = round4(score * cautionFactor);
          if (winBoost > 1) score = round4(score * winBoost);
          if (retry) score = round4(score * EXPLORE_PENALTY);
          return {
            id: String(item.id || kind + ':' + context),
            kind: kind,
            context: context,
            title: String(item.title || kind || 'action'),
            reason: String(item.reason || ''),
            base: round4(base),
            score: score,
            learned_rate: round4(learned),
            confidence: round4(confidence(mem, kind)),
            momentum: round4(winBoost),
            streak: streak,
            caution: streak > 0,
            stale: stale,
            retry: retry,
            expected: String(item.expected || ''),
          };
        });

      list.sort(function (a, b) {
        if (b.score !== a.score) return b.score - a.score;
        if (b.base !== a.base) return b.base - a.base;
        if (a.kind !== b.kind) return a.kind < b.kind ? -1 : 1;
        if (a.id !== b.id) return a.id < b.id ? -1 : 1;
        return 0;
      });

      return list;
    }

    function learnMemory(memory, candidate, result, now) {
      var mem = normalizeMemory(memory);
      var ts = nowIso(now);
      var kind = String((candidate && (candidate.kind || candidate.id)) || 'unknown');
      var context = contextOf(candidate);
      var ok = Boolean(result && result.ok);
      var detail = String((result && result.detail) || '').slice(0, 500);
      var outcome = ok ? 1 : 0;

      var stat = mem.stats[kind] || normalizeStat(null);
      stat.tries += 1;
      if (ok) stat.wins += 1;
      else stat.losses += 1;
      stat.last = ts;
      stat.ema = round4(stat.ema + RECENCY_ALPHA * (outcome - stat.ema));
      stat.streak = ok ? 0 : stat.streak + 1;
      mem.stats[kind] = stat;

      if (!isObject(mem.contexts)) mem.contexts = {};
      if (!isObject(mem.contexts[kind])) mem.contexts[kind] = {};
      var ctxStat = isObject(mem.contexts[kind][context]) ? mem.contexts[kind][context] : normalizeStat(null);
      ctxStat.tries += 1;
      if (ok) ctxStat.wins += 1;
      else ctxStat.losses += 1;
      ctxStat.last = ts;
      ctxStat.ema = round4(ctxStat.ema + RECENCY_ALPHA * (outcome - ctxStat.ema));
      ctxStat.streak = ok ? 0 : ctxStat.streak + 1;
      mem.contexts[kind][context] = ctxStat;

      mem.history.push({
        ts: ts,
        kind: kind,
        context: context,
        score: round4(candidate && candidate.score),
        ok: ok,
        detail: detail,
      });
      if (mem.history.length > HISTORY_LIMIT) {
        mem.history = mem.history.slice(mem.history.length - HISTORY_LIMIT);
      }

      var existing = findBlocked(mem.blocked, kind, context);
      if (ok) {
        if (existing) mem.blocked.splice(mem.blocked.indexOf(existing), 1);
      } else {
        var previous = existing ? toCount(existing.failures) : 0;
        var failures = Math.max(ctxStat.streak, previous + 1, 1);
        if (failures >= BLOCK_AFTER_FAILURES) {
          var since = existing && existing.since ? existing.since : ts;
          var retryAfter = retryAfterIso(ts, failures);
          if (existing) {
            existing.failures = failures;
            existing.since = since;
            existing.retry_after = retryAfter;
            existing.detail = detail.slice(0, 300);
          } else {
            mem.blocked.push({
              kind: kind,
              context: context,
              failures: failures,
              since: since,
              retry_after: retryAfter,
              detail: detail.slice(0, 300),
            });
          }
        }
      }

      return mem;
    }

    function recordCycle(memory, observation, ts, chosen, result) {
      var mem = normalizeMemory(memory);
      var obs = observation || {};
      var checks = Array.isArray(obs.checks) ? obs.checks : [];
      var failed = checks
        .filter(function (check) {
          return check && !check.ok;
        })
        .map(function (check) {
          return String(check.name || 'check');
        });
      var tests = obs.tests || {};
      mem.cycles = toCount(mem.cycles) + 1;
      mem.last_observation = {
        ts: ts,
        version: String(obs.version || ''),
        checks_ok: checks.filter(function (check) {
          return check && check.ok;
        }).length,
        checks_total: checks.length,
        failed: failed.slice(0, 10),
        tests: {
          passed: toCount(tests.passed),
          total: toCount(tests.total),
          failed: toCount(tests.failed),
        },
        action: chosen ? String(chosen.kind || '') : null,
        ok: result ? Boolean(result.ok) : null,
      };
      return mem;
    }

    function recordTests(memory, tests) {
      if (!tests || typeof tests.fingerprint !== 'string' || !tests.fingerprint) return memory;
      var mem = normalizeMemory(memory);
      mem.last_tests = {
        fingerprint: tests.fingerprint,
        result: {
          total: toCount(tests.total),
          passed: toCount(tests.passed),
          failed: toCount(tests.failed),
          skipped: toCount(tests.skipped),
          command: typeof tests.command === 'string' ? tests.command : 'node --test',
          failed_names: Array.isArray(tests.failed_names)
            ? tests.failed_names.filter(function (item) {
                return typeof item === 'string' && item;
              }).slice(0, 5)
            : [],
        },
      };
      return mem;
    }

    /* ------------------------------------------------------------------ *
     *  Agent loop: observe, decide, act, learn, run_cycle, status
     * ------------------------------------------------------------------ */

    function createAgent(env) {
      var options = env || {};
      var actions = options.actions || {};

      function loadMemory() {
        var raw = null;
        try {
          raw = typeof options.loadMemory === 'function' ? options.loadMemory() : null;
        } catch (err) {
          raw = null;
        }
        return normalizeMemory(raw);
      }

      function saveMemory(memory) {
        var normalized = normalizeMemory(memory);
        if (typeof options.saveMemory === 'function') options.saveMemory(normalized);
        return normalized;
      }

      function now() {
        return typeof options.now === 'function' ? options.now() : new Date();
      }

      function observe() {
        if (typeof options.observe !== 'function') throw new Error('agent: observe is not configured');
        return options.observe();
      }

      function candidatesFrom(observation) {
        var obs = observation || {};
        var rules = options.rules;
        if (typeof rules === 'function') {
          var produced = rules(obs);
          return Array.isArray(produced) ? produced : [];
        }
        if (Array.isArray(rules)) {
          var out = [];
          rules.forEach(function (rule) {
            if (!rule || typeof rule.when !== 'function' || !rule.when(obs)) return;
            out.push({
              kind: rule.kind,
              context: typeof rule.context === 'function' ? rule.context(obs) : rule.context || '',
              title: typeof rule.title === 'function' ? rule.title(obs) : rule.title || rule.kind,
              reason: typeof rule.reason === 'function' ? rule.reason(obs) : rule.reason || '',
              base: rule.base,
              expected: typeof rule.expected === 'function' ? rule.expected(obs) : rule.expected || '',
            });
          });
          return out;
        }
        return [];
      }

      function decide(observation) {
        return rankCandidates(candidatesFrom(observation), loadMemory(), { now: nowIso(now()) });
      }

      function act(candidate, actOptions) {
        if (!candidate || !candidate.kind) return { ok: false, changed: [], detail: 'no candidate' };
        var handler = actions[candidate.kind];
        if (typeof handler !== 'function') {
          return { ok: false, changed: [], detail: 'no action for kind ' + candidate.kind };
        }
        try {
          var result = handler(candidate, actOptions || {});
          if (!result || typeof result !== 'object') {
            return { ok: false, changed: [], detail: 'action returned no result' };
          }
          var changed = Array.isArray(result.changed)
            ? result.changed.slice()
            : result.changed
              ? [String(result.changed)]
              : [];
          return { ok: Boolean(result.ok), changed: changed, detail: String(result.detail || '') };
        } catch (err) {
          return { ok: false, changed: [], detail: 'action failed: ' + String(err && err.message ? err.message : err) };
        }
      }

      function learn(candidate, result) {
        var updated = learnMemory(loadMemory(), candidate, result, now());
        saveMemory(updated);
        return summarizeMemory(updated);
      }

      function runCycle(cycleOptions) {
        var opts = cycleOptions || {};
        var dryRun = Boolean(opts.dryRun);
        var ts = nowIso(now());
        var observation = observe();
        var memory = loadMemory();
        var ranked = rankCandidates(candidatesFrom(observation), memory, { now: ts });
        var runnable = [];
        var skipped = [];

        ranked.forEach(function (candidate) {
          if (isBlocked(memory, candidate, ts)) skipped.push(candidate);
          else runnable.push(candidate);
        });

        var chosen = runnable.length ? runnable[0] : null;
        var explored = Boolean(chosen && ranked.length && ranked[0].id !== chosen.id);
        var result = null;

        if (dryRun) {
          result = null;
        } else {
          if (chosen) {
            var actOptions = {};
            Object.keys(opts).forEach(function (key) {
              actOptions[key] = opts[key];
            });
            actOptions.observation = observation;
            result = act(chosen, actOptions);
            if (result && result.ok && typeof options.verify === 'function') {
              var verdict = null;
              try {
                verdict = options.verify(chosen, result, observation);
              } catch (err) {
                verdict = { ok: false, detail: 'verification error: ' + String(err && err.message ? err.message : err) };
              }
              if (verdict && verdict.ok === false) {
                result = {
                  ok: false,
                  changed: result.changed,
                  detail:
                    'verification failed: ' +
                    String(verdict.detail || 'the check still fails') +
                    (result.detail ? ' (' + result.detail + ')' : ''),
                };
              }
            }
            memory = learnMemory(loadMemory(), chosen, result, ts);
          }
          memory = recordCycle(memory, observation, ts, chosen, result);
          memory = recordTests(memory, observation && observation.tests);
          saveMemory(memory);
        }

        return {
          observation: observation,
          candidates: runnable,
          skipped_blocked: skipped,
          chosen: chosen,
          explored: explored,
          result: result,
          memory: summarizeMemory(memory),
          report_line: formatReportLine(chosen ? chosen.title : 'nothing to do', memory),
          dry_run: dryRun,
        };
      }

      function status() {
        return summarizeMemory(loadMemory());
      }

      return {
        observe: observe,
        decide: decide,
        act: act,
        learn: learn,
        run_cycle: runCycle,
        runCycle: runCycle,
        status: status,
      };
    }

    /* ------------------------------------------------------------------ *
     *  Browser side: the userscript checks its own localStorage stores
     * ------------------------------------------------------------------ */

    function safeGet(storage, key) {
      try {
        return storage && typeof storage.getItem === 'function' ? storage.getItem(key) : null;
      } catch (err) {
        return null;
      }
    }

    function safeSet(storage, key, value) {
      try {
        if (storage && typeof storage.setItem === 'function') {
          storage.setItem(key, value);
          return true;
        }
      } catch (err) {}
      return false;
    }

    function safeRemove(storage, key) {
      try {
        if (storage && typeof storage.removeItem === 'function') {
          storage.removeItem(key);
          return true;
        }
      } catch (err) {}
      return false;
    }

    function inspectConfigStore(storage, defaultConfig) {
      var raw = safeGet(storage, BROWSER_KEYS.config);
      if (raw === null || raw === undefined || raw === '') return { ok: true, parsed: null, issues: [] };
      var parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (err) {
        return { ok: false, parsed: null, issues: ['saved settings are not valid JSON'] };
      }
      if (!isObject(parsed)) return { ok: false, parsed: null, issues: ['saved settings are not an object'] };
      var issues = [];
      var defaults = isObject(defaultConfig) ? defaultConfig : {};
      Object.keys(parsed).forEach(function (key) {
        if (!Object.prototype.hasOwnProperty.call(defaults, key)) {
          issues.push('unknown key ' + key);
          return;
        }
        var fallback = defaults[key];
        var value = parsed[key];
        if (typeof fallback === 'boolean') {
          if (typeof value !== 'boolean' && typeof value !== 'string' && typeof value !== 'number') {
            issues.push('bad value for ' + key);
          }
        } else if (typeof fallback === 'number') {
          var num = Number(value);
          if (!Number.isFinite(num) || num < 0) issues.push('bad value for ' + key);
        }
      });
      return { ok: issues.length === 0, parsed: parsed, issues: issues };
    }

    function inspectMemoryStore(storage) {
      var raw = safeGet(storage, BROWSER_KEYS.memory);
      if (raw === null || raw === undefined || raw === '') return { ok: true, issues: [] };
      var parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (err) {
        return { ok: false, issues: ['agent memory is not valid JSON'] };
      }
      if (!isObject(parsed)) return { ok: false, issues: ['agent memory is not an object'] };
      if (parsed.version !== MEMORY_VERSION) return { ok: false, issues: ['agent memory version is ' + parsed.version] };
      if (!isObject(parsed.stats)) return { ok: false, issues: ['agent memory has no stats'] };
      if (!Array.isArray(parsed.blocked)) return { ok: false, issues: ['agent memory has no blocked list'] };
      if (!Array.isArray(parsed.history)) return { ok: false, issues: ['agent memory has no history'] };
      return { ok: true, issues: [] };
    }

    function inspectErrorLog(storage) {
      var raw = safeGet(storage, BROWSER_KEYS.errors);
      if (raw === null || raw === undefined || raw === '') return { ok: true, issues: [] };
      var parsed;
      try {
        parsed = JSON.parse(raw);
      } catch (err) {
        return { ok: false, issues: ['error log is not valid JSON'] };
      }
      if (!Array.isArray(parsed)) return { ok: false, issues: ['error log is not an array'] };
      if (parsed.length > 10) return { ok: false, issues: ['error log has ' + parsed.length + ' entries'] };
      var bad = parsed.some(function (item) {
        return !(typeof item === 'string' || isObject(item));
      });
      if (bad) return { ok: false, issues: ['error log has bad entries'] };
      return { ok: true, issues: [] };
    }

    function createBrowserAgent(options) {
      var opts = options || {};
      var storage = opts.storage || null;
      var defaultConfig = isObject(opts.defaultConfig) ? opts.defaultConfig : {};
      var version = String(opts.version || '0.0.0');
      var nowFn = typeof opts.now === 'function' ? opts.now : function () { return new Date(); };
      var merge =
        typeof opts.mergeConfig === 'function'
          ? opts.mergeConfig
          : function (defaults, extra) {
              var out = {};
              Object.keys(defaults || {}).forEach(function (key) {
                out[key] =
                  extra && Object.prototype.hasOwnProperty.call(extra, key) && extra[key] !== undefined && extra[key] !== null
                    ? extra[key]
                    : defaults[key];
              });
              return out;
            };

      function storageReady() {
        return Boolean(storage && typeof storage.getItem === 'function' && typeof storage.setItem === 'function');
      }

      function readErrors() {
        var raw = safeGet(storage, BROWSER_KEYS.errors);
        if (!raw) return [];
        try {
          var parsed = JSON.parse(raw);
          if (!Array.isArray(parsed)) return [];
          return parsed
            .map(function (item) {
              if (typeof item === 'string') return item;
              if (isObject(item)) {
                return String(item.ts || '') + ' ' + String(item.scope || 'script') + ': ' + String(item.message || '');
              }
              return '';
            })
            .filter(Boolean)
            .slice(-10);
        } catch (err) {
          return ['error log is not valid JSON'];
        }
      }

      function observe() {
        var ready = storageReady();
        var checks = [];
        var configInfo = ready ? inspectConfigStore(storage, defaultConfig) : { ok: false, issues: ['storage unavailable'] };
        var memoryInfo = ready ? inspectMemoryStore(storage) : { ok: false, issues: ['storage unavailable'] };
        var logInfo = ready ? inspectErrorLog(storage) : { ok: false, issues: ['storage unavailable'] };
        var badgeRaw = ready ? safeGet(storage, BROWSER_KEYS.badge) : null;
        var countRaw = ready ? safeGet(storage, BROWSER_KEYS.count) : null;

        checks.push({
          name: 'storage',
          ok: ready,
          detail: ready ? 'localStorage is ready' : 'localStorage is not available',
        });
        checks.push({
          name: 'config_store',
          ok: ready && configInfo.ok,
          detail: !ready ? 'storage unavailable' : configInfo.ok ? 'saved settings are clean' : configInfo.issues.join('; '),
        });
        checks.push({
          name: 'memory_store',
          ok: ready && memoryInfo.ok,
          detail: !ready ? 'storage unavailable' : memoryInfo.ok ? 'agent memory is valid' : memoryInfo.issues.join('; '),
        });
        var badgeOk = ready && (badgeRaw === null || badgeRaw === undefined || badgeRaw === '0' || badgeRaw === '1');
        checks.push({
          name: 'badge_store',
          ok: badgeOk,
          detail: !ready ? 'storage unavailable' : badgeOk ? 'badge choice is clean' : 'badge choice is ' + JSON.stringify(badgeRaw),
        });
        var countOk = ready && (countRaw === null || countRaw === undefined || /^\d+$/.test(String(countRaw)));
        checks.push({
          name: 'count_store',
          ok: countOk,
          detail: !ready ? 'storage unavailable' : countOk ? 'link counter is clean' : 'link counter is ' + JSON.stringify(countRaw),
        });
        checks.push({
          name: 'error_log',
          ok: ready && logInfo.ok,
          detail: !ready ? 'storage unavailable' : logInfo.ok ? 'error log is clean' : logInfo.issues.join('; '),
        });

        var failed = checks
          .filter(function (check) {
            return !check.ok && check.name !== 'storage';
          })
          .map(function (check) {
            return check.name + ': ' + check.detail;
          });

        return {
          scope: 'browser',
          version: version,
          tests: { total: 0, passed: 0, failed: 0, skipped: 0, command: 'node --test (CLI only)' },
          checks: checks,
          ci: { status: 'unknown', workflows: [], detail: 'not available in the browser' },
          errors: failed.concat(ready ? readErrors() : []).slice(0, 10),
          deps: { missing: 0, outdated: 0, pinned: 0, total: 0 },
          timestamp: nowIso(nowFn()),
        };
      }

      function rules(observation) {
        var checks = {};
        ((observation && observation.checks) || []).forEach(function (check) {
          if (check && check.name) checks[check.name] = check;
        });
        var storageOk = checks.storage && checks.storage.ok;
        var out = [];
        var add = function (kind, context, title, reason, base, expected) {
          out.push({ kind: kind, context: context, title: title, reason: reason, base: base, expected: expected });
        };

        if (storageOk && checks.config_store && !checks.config_store.ok) {
          add('fix_config', BROWSER_KEYS.config, 'Repair saved settings', checks.config_store.detail, 0.9, 'saved settings are clean');
        }
        if (storageOk && checks.memory_store && !checks.memory_store.ok) {
          add('repair_agent_memory', BROWSER_KEYS.memory, 'Reset broken agent memory', checks.memory_store.detail, 0.85, 'agent memory is valid');
        }
        if (storageOk && checks.badge_store && !checks.badge_store.ok) {
          add('fix_badge_pref', BROWSER_KEYS.badge, 'Fix badge setting', checks.badge_store.detail, 0.8, 'badge choice is clean');
        }
        if (storageOk && checks.count_store && !checks.count_store.ok) {
          add('fix_lifetime_count', BROWSER_KEYS.count, 'Fix link counter', checks.count_store.detail, 0.7, 'link counter is clean');
        }
        if (storageOk && checks.error_log && !checks.error_log.ok) {
          add('trim_error_log', BROWSER_KEYS.errors, 'Trim error log', checks.error_log.detail, 0.6, 'error log is clean');
        }
        return out;
      }

      function actions() {
        var notReady = function () {
          return { ok: false, changed: [], detail: 'localStorage is not available' };
        };

        return {
          fix_config: function (candidate, actOptions) {
            if (!storageReady()) return notReady();
            var info = inspectConfigStore(storage, defaultConfig);
            if (info.ok) return { ok: true, changed: [], detail: 'saved settings are already clean' };
            var dryRun = Boolean(actOptions && actOptions.dryRun);
            if (info.parsed) {
              var clean = merge(defaultConfig, info.parsed);
              if (dryRun) {
                return { ok: true, changed: [BROWSER_KEYS.config], detail: 'dry run: would clean saved settings (' + info.issues.join('; ') + ')' };
              }
              if (!safeSet(storage, BROWSER_KEYS.config, JSON.stringify(clean))) {
                return { ok: false, changed: [], detail: 'could not write saved settings' };
              }
              return { ok: true, changed: [BROWSER_KEYS.config], detail: 'cleaned saved settings (' + info.issues.join('; ') + ')' };
            }
            if (dryRun) {
              return { ok: true, changed: [BROWSER_KEYS.config], detail: 'dry run: would remove broken saved settings' };
            }
            if (!safeRemove(storage, BROWSER_KEYS.config)) {
              return { ok: false, changed: [], detail: 'could not remove broken saved settings' };
            }
            return { ok: true, changed: [BROWSER_KEYS.config], detail: 'removed broken saved settings; defaults apply' };
          },

          repair_agent_memory: function (candidate, actOptions) {
            if (!storageReady()) return notReady();
            if (inspectMemoryStore(storage).ok) return { ok: true, changed: [], detail: 'agent memory is already valid' };
            if (actOptions && actOptions.dryRun) {
              return { ok: true, changed: [BROWSER_KEYS.memory], detail: 'dry run: would reset broken agent memory' };
            }
            if (!safeRemove(storage, BROWSER_KEYS.memory)) {
              return { ok: false, changed: [], detail: 'could not reset agent memory' };
            }
            return { ok: true, changed: [BROWSER_KEYS.memory], detail: 'reset broken agent memory' };
          },

          fix_badge_pref: function (candidate, actOptions) {
            if (!storageReady()) return notReady();
            var raw = safeGet(storage, BROWSER_KEYS.badge);
            if (raw === null || raw === undefined || raw === '0' || raw === '1') {
              return { ok: true, changed: [], detail: 'badge choice is already clean' };
            }
            var text = String(raw).trim().toLowerCase();
            var next = '';
            if (text === '1' || text === 'true' || text === 'yes' || text === 'on') next = '1';
            else if (text === '0' || text === 'false' || text === 'no' || text === 'off') next = '0';
            if (actOptions && actOptions.dryRun) {
              return {
                ok: true,
                changed: [BROWSER_KEYS.badge],
                detail: next ? 'dry run: would normalize badge choice to ' + next : 'dry run: would remove bad badge choice',
              };
            }
            if (next) {
              if (!safeSet(storage, BROWSER_KEYS.badge, next)) {
                return { ok: false, changed: [], detail: 'could not write badge choice' };
              }
              return { ok: true, changed: [BROWSER_KEYS.badge], detail: 'normalized badge choice to ' + next };
            }
            if (!safeRemove(storage, BROWSER_KEYS.badge)) {
              return { ok: false, changed: [], detail: 'could not remove bad badge choice' };
            }
            return { ok: true, changed: [BROWSER_KEYS.badge], detail: 'removed bad badge choice; badge shows by default' };
          },

          fix_lifetime_count: function (candidate, actOptions) {
            if (!storageReady()) return notReady();
            var raw = safeGet(storage, BROWSER_KEYS.count);
            if (raw === null || raw === undefined || /^\d+$/.test(String(raw))) {
              return { ok: true, changed: [], detail: 'link counter is already clean' };
            }
            var parsed = parseInt(String(raw), 10);
            var next = Number.isFinite(parsed) && parsed > 0 ? String(parsed) : '0';
            if (actOptions && actOptions.dryRun) {
              return { ok: true, changed: [BROWSER_KEYS.count], detail: 'dry run: would reset link counter to ' + next };
            }
            if (!safeSet(storage, BROWSER_KEYS.count, next)) {
              return { ok: false, changed: [], detail: 'could not write link counter' };
            }
            return { ok: true, changed: [BROWSER_KEYS.count], detail: 'reset link counter to ' + next };
          },

          trim_error_log: function (candidate, actOptions) {
            if (!storageReady()) return notReady();
            if (inspectErrorLog(storage).ok) return { ok: true, changed: [], detail: 'error log is already clean' };
            var raw = safeGet(storage, BROWSER_KEYS.errors);
            var list = [];
            try {
              var parsed = JSON.parse(raw);
              if (Array.isArray(parsed)) {
                list = parsed
                  .filter(function (item) {
                    return typeof item === 'string' || isObject(item);
                  })
                  .slice(-10);
              }
            } catch (err) {
              list = [];
            }
            if (actOptions && actOptions.dryRun) {
              return {
                ok: true,
                changed: [BROWSER_KEYS.errors],
                detail: list.length ? 'dry run: would keep the last ' + list.length + ' error(s)' : 'dry run: would clear the broken error log',
              };
            }
            if (!list.length) {
              if (!safeRemove(storage, BROWSER_KEYS.errors)) {
                return { ok: false, changed: [], detail: 'could not clear error log' };
              }
              return { ok: true, changed: [BROWSER_KEYS.errors], detail: 'cleared broken error log' };
            }
            if (!safeSet(storage, BROWSER_KEYS.errors, JSON.stringify(list))) {
              return { ok: false, changed: [], detail: 'could not trim error log' };
            }
            return { ok: true, changed: [BROWSER_KEYS.errors], detail: 'kept the last ' + list.length + ' error(s)' };
          },
        };
      }

      return createAgent({
        observe: observe,
        rules: rules,
        actions: actions(),
        loadMemory: function () {
          var raw = safeGet(storage, BROWSER_KEYS.memory);
          if (!raw) return null;
          try {
            return JSON.parse(raw);
          } catch (err) {
            return null;
          }
        },
        saveMemory: function (memory) {
          if (!storageReady()) return;
          safeSet(storage, BROWSER_KEYS.memory, JSON.stringify(memory));
        },
        now: nowFn,
      });
    }

    return {
      REPO: REPO,
      MEMORY_VERSION: MEMORY_VERSION,
      HISTORY_LIMIT: HISTORY_LIMIT,
      BLOCK_AFTER_FAILURES: BLOCK_AFTER_FAILURES,
      COOLDOWN_MS: COOLDOWN_MS,
      COOLDOWN_MAX_MS: COOLDOWN_MAX_MS,
      RECENCY_ALPHA: RECENCY_ALPHA,
      CONFIDENCE_PRIOR: CONFIDENCE_PRIOR,
      STREAK_PENALTY: STREAK_PENALTY,
      WIN_STREAK_MIN: WIN_STREAK_MIN,
      WIN_STREAK_BONUS: WIN_STREAK_BONUS,
      WIN_STREAK_BONUS_MAX: WIN_STREAK_BONUS_MAX,
      RECENT_HISTORY_WINDOW: RECENT_HISTORY_WINDOW,
      STALE_AFTER_MS: STALE_AFTER_MS,
      STALE_HALF_LIFE_MS: STALE_HALF_LIFE_MS,
      CONTEXT_MAX_AGE_MS: CONTEXT_MAX_AGE_MS,
      CONTEXT_WEIGHT: CONTEXT_WEIGHT,
      CONTEXT_RECENCY_WEIGHT: CONTEXT_RECENCY_WEIGHT,
      CONTEXT_RECENCY_MIN_TRIES: CONTEXT_RECENCY_MIN_TRIES,
      RECENCY_WEIGHT: RECENCY_WEIGHT,
      BROWSER_KEYS: BROWSER_KEYS,
      createMemory: createMemory,
      normalizeMemory: normalizeMemory,
      rate: rate,
      contextRate: contextRate,
      contextRecentRate: contextRecentRate,
      contextEffectiveRate: contextEffectiveRate,
      contextWeight: contextWeight,
      recentRate: recentRate,
      staleFactor: staleFactor,
      contextAgeMs: contextAgeMs,
      isContextStale: isContextStale,
      effectiveRate: effectiveRate,
      confidence: confidence,
      trendOf: trendOf,
      hitRate: hitRate,
      recentHitRate: recentHitRate,
      streakOf: streakOf,
      streakCaution: streakCaution,
      winStreakBoost: winStreakBoost,
      isBlocked: isBlocked,
      isCooledDown: isCooledDown,
      cooldownMs: cooldownMs,
      summarizeMemory: summarizeMemory,
      formatReportLine: formatReportLine,
      scoreCandidate: scoreCandidate,
      streakPenalty: streakPenalty,
      rankCandidates: rankCandidates,
      learn: learnMemory,
      createAgent: createAgent,
      createBrowserAgent: createBrowserAgent,
    };
  });
  // <<< agent-core:end

  /* ------------------------------------------------------------------ *
   *  Node test hook: stop before any browser-only code runs.
   * ------------------------------------------------------------------ */
  if (typeof module !== 'undefined' && module.exports && typeof window === 'undefined') {
    const embeddedAgent = module.exports && typeof module.exports.createAgent === 'function' ? module.exports : null;
    module.exports = {
      SCRIPT_VERSION,
      DEFAULT_CONFIG,
      MONETIZATION_TYPES,
      MONETIZATION_SEQUENCES,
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
      AGENT_CORE: embeddedAgent,
    };
    return;
  }

  /* ------------------------------------------------------------------ *
   *  Repo agent runtime (browser side, light card in the panel)
   * ------------------------------------------------------------------ */
  const AGENT_CORE = typeof window !== 'undefined' && window.WorkinkBypassAgent ? window.WorkinkBypassAgent : null;
  const ERROR_LOG_KEY = 'wi-bypass-errors';

  let localAgent = null;
  let lastAgentReport = null;
  let badgeAgentLine = null;
  let badgeAgentOrb = null;

  function getStorage() {
    try {
      if (typeof localStorage !== 'undefined' && localStorage && typeof localStorage.getItem === 'function') {
        return localStorage;
      }
    } catch (err) {}
    return null;
  }

  function recordError(scope, err) {
    try {
      const storage = getStorage();
      if (!storage) return;
      let list = [];
      try {
        const parsed = JSON.parse(storage.getItem(ERROR_LOG_KEY) || '[]');
        if (Array.isArray(parsed)) list = parsed;
      } catch (parseErr) {
        list = [];
      }
      const message = String((err && err.message) || err || 'unknown error').slice(0, 160);
      list.push({ ts: new Date().toISOString(), scope: String(scope || 'script'), message: message });
      if (list.length > 10) list = list.slice(list.length - 10);
      storage.setItem(ERROR_LOG_KEY, JSON.stringify(list));
    } catch (err) {}
  }

  function runLocalAgent() {
    if (!localAgent && AGENT_CORE && typeof AGENT_CORE.createBrowserAgent === 'function') {
      localAgent = AGENT_CORE.createBrowserAgent({
        version: SCRIPT_VERSION,
        storage: getStorage(),
        defaultConfig: DEFAULT_CONFIG,
        mergeConfig: mergeConfig,
        now: () => new Date(),
      });
      try {
        window.WorkinkBypassAgentRuntime = localAgent;
      } catch (err) {}
    }
    if (!localAgent) return null;
    try {
      lastAgentReport = localAgent.run_cycle();
    } catch (err) {
      recordError('agent cycle', err);
      log('agent cycle failed', err);
    }
    return lastAgentReport;
  }

  function updateAgentLine() {
    if (!badgeAgentLine) return;
    let line = 'agent: nothing to do · hit rate 0% (0/0) · 0 blocked';
    let tone = '';
    const report = lastAgentReport;
    if (report && report.report_line) {
      line = report.report_line;
      const memory = report.memory || {};
      if (memory.blocked_count > 0) tone = 'warn';
      else if (memory.last && memory.last.ok) tone = 'ok';
      else if (memory.last && !memory.last.ok) tone = 'warn';
    } else if (localAgent) {
      try {
        const summary = localAgent.status();
        const pct = Math.round(summary.hit_rate * 100);
        line =
          'agent: nothing to do · hit rate ' +
          pct +
          '% (' +
          summary.wins +
          '/' +
          summary.tries +
          ') · ' +
          summary.blocked_count +
          ' blocked';
        if (summary.blocked_count > 0) tone = 'warn';
        else if (summary.last && summary.last.ok) tone = 'ok';
        else if (summary.last && !summary.last.ok) tone = 'warn';
      } catch (err) {}
    }
    if (badgeAgentLine.textContent !== line) badgeAgentLine.textContent = line;
    if (badgeAgentOrb) badgeAgentOrb.className = 'agent-orb' + (tone ? ' ' + tone : '');
  }

  /* ------------------------------------------------------------------ *
   *  Page info
   * ------------------------------------------------------------------ */
  const HOST = location.hostname;
  const PAGE_KIND = classifyHost(HOST);
  const IS_DIRECT_PATH =
    (location.pathname === '/direct' || location.pathname.startsWith('/direct/')) &&
    resolveDestination(location.href) !== location.href;
  const IS_LINK_PAGE = PAGE_KIND === 'link' && !IS_DIRECT_PATH;
  const IS_PASS_PAGE = PAGE_KIND === 'pass';
  const IS_CLICK_PAGE = PAGE_KIND === 'click';

  /* ------------------------------------------------------------------ *
   *  State
   * ------------------------------------------------------------------ */
  const state = {
    socials: [],
    monetizations: [],
    bypassed: false,
    destination: null,
    target: null,
    destinationAt: 0,
    navigating: false,
    navAttempts: 0,
    waitTimer: null,
    stats: { socials: 0, monetizations: 0 },
  };

  /* ------------------------------------------------------------------ *
   *  Status badge (shadow DOM so page CSS can't touch it)
   * ------------------------------------------------------------------ */
  const BADGE_HIDDEN_KEY = 'wi-bypass-badge-hidden';
  const CONFIG_KEY = 'wi-bypass-config';
  const COUNT_KEY = 'wi-bypass-count';

  let badge = null;
  let badgeDot = null;
  let badgeText = null;
  let badgeStats = null;
  let badgeCopy = null;
  let badgeGo = null;
  let badgeGear = null;
  let badgePanel = null;
  let badgeLifetime = null;
  let lastStatus = { text: 'starting…', tone: '' };

  const TOGGLE_FIELDS = [
    ['skipSocials', 'Skip socials', 'Follow and join steps'],
    ['skipMonetization', 'Skip ads', 'Articles, extensions and offers'],
    ['blockPopups', 'Block popups', 'Stop ad tabs from opening'],
    ['blockDetections', 'Block checks', 'Adblock, proxy and bot checks'],
    ['hidePaywall', 'Hide paywall', 'Remove the sign-in modal'],
    ['autoClick', 'Auto click', 'Click the final button'],
    ['showStats', 'Show stats', 'Step counter in the badge'],
    ['debug', 'Debug logs', 'Print packets to the console'],
  ];

  const NUMBER_FIELDS = [
    { key: 'socialDelay', label: 'Social delay (ms)', min: 0, step: 50 },
    { key: 'monetizationDelay', label: 'Ad delay (ms)', min: 0, step: 50 },
    { key: 'destinationDelay', label: 'Destination wait (s)', min: 0, step: 1, scale: 1000 },
    { key: 'destinationRetries', label: 'Destination retries', min: 0, max: 20, step: 1 },
    { key: 'destinationRetryDelay', label: 'Retry delay (ms)', min: 50, step: 50 },
  ];

  function readBadgePref() {
    try {
      if (typeof localStorage === 'undefined') return null;
      return localStorage.getItem(BADGE_HIDDEN_KEY);
    } catch (err) {
      return null;
    }
  }

  function writeBadgePref(visible) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(BADGE_HIDDEN_KEY, visible ? '0' : '1');
      }
    } catch (err) {}
  }

  function readLifetimeCount() {
    try {
      if (typeof localStorage === 'undefined') return 0;
      return Math.max(0, parseInt(localStorage.getItem(COUNT_KEY) || '0', 10) || 0);
    } catch (err) {
      return 0;
    }
  }

  function bumpLifetimeCount() {
    try {
      if (typeof localStorage === 'undefined') return 0;
      const count = readLifetimeCount() + 1;
      localStorage.setItem(COUNT_KEY, String(count));
      return count;
    } catch (err) {
      return 0;
    }
  }

  function saveConfig() {
    try {
      if (typeof localStorage === 'undefined') return;
      localStorage.setItem(CONFIG_KEY, JSON.stringify(mergeConfig(DEFAULT_CONFIG, CONFIG)));
    } catch (err) {}
  }

  function buildPanelHtml() {
    const toggles = TOGGLE_FIELDS.map(([key, title, hint]) => `
      <label class="row">
        <span class="row-label"><b>${title}</b><small>${hint}</small></span>
        <input class="sw" type="checkbox" data-toggle="${key}">
        <span class="track"><span class="knob"></span></span>
      </label>`).join('');

    const numbers = NUMBER_FIELDS.map((field) => {
      const max = field.max !== undefined ? ' max="' + field.max + '"' : '';
      return `
      <div class="num-row">
        <label for="wi-num-${field.key}">${field.label}</label>
        <input class="num" id="wi-num-${field.key}" type="number" data-number="${field.key}" min="${field.min}"${max} step="${field.step}">
      </div>`;
    }).join('');

    return `
      <div class="agent" title="Repo agent: local checks, one action, learns from the result">
        <span class="agent-orb" aria-hidden="true"></span>
        <span class="agent-line">agent: nothing to do · hit rate 0% (0/0) · 0 blocked</span>
      </div>
      <div class="panel-head">
        <span class="panel-title">Controls</span>
        <span class="panel-sub">Saved on this browser</span>
      </div>
      <div class="rows">${toggles}</div>
      <div class="divider"></div>
      <div class="rows">${numbers}</div>
      <div class="panel-foot">
        <span class="lifetime">Links bypassed: 0</span>
        <button class="btn ghost reset" type="button">Reset</button>
      </div>
    `;
  }

  function syncSettingsPanel() {
    if (!badgePanel) return;
    badgePanel.querySelectorAll('.sw').forEach((input) => {
      const key = input.getAttribute('data-toggle');
      input.checked = Boolean(CONFIG[key]);
    });
    badgePanel.querySelectorAll('.num').forEach((input) => {
      const key = input.getAttribute('data-number');
      const field = NUMBER_FIELDS.find((item) => item.key === key);
      const scale = (field && field.scale) || 1;
      input.value = String(Math.round((Number(CONFIG[key]) || 0) / scale));
    });
    if (badgeLifetime) badgeLifetime.textContent = 'Links bypassed: ' + readLifetimeCount();
    updateAgentLine();
  }

  function applyPanelSettings() {
    if (!badgePanel) return;
    const next = {};
    badgePanel.querySelectorAll('.sw').forEach((input) => {
      next[input.getAttribute('data-toggle')] = input.checked;
    });
    badgePanel.querySelectorAll('.num').forEach((input) => {
      const key = input.getAttribute('data-number');
      const field = NUMBER_FIELDS.find((item) => item.key === key);
      const scale = (field && field.scale) || 1;
      next[key] = Number(input.value) * scale;
    });
    Object.assign(CONFIG, mergeConfig(DEFAULT_CONFIG, next));
    saveConfig();
    syncSettingsPanel();
    updateBadgeStats();
    updateGoButton();
    log('settings saved', CONFIG);
  }

  function resetConfig() {
    Object.assign(CONFIG, DEFAULT_CONFIG);
    try {
      if (typeof localStorage !== 'undefined') localStorage.removeItem(CONFIG_KEY);
    } catch (err) {}
    syncSettingsPanel();
    updateBadgeStats();
    updateGoButton();
    log('settings reset', CONFIG);
  }

  function toggleSettingsPanel(force) {
    if (!badgePanel) return;
    const open = typeof force === 'boolean' ? force : badgePanel.hidden;
    badgePanel.hidden = !open;
    if (badgeGear) {
      badgeGear.classList.toggle('active', open);
      badgeGear.setAttribute('aria-expanded', open ? 'true' : 'false');
    }
    if (open) {
      syncSettingsPanel();
      runLocalAgent();
      updateAgentLine();
    }
  }

  function badgeAllowed() {
    if (!IS_LINK_PAGE && !IS_PASS_PAGE && !IS_CLICK_PAGE) return false;
    return resolveBadgeVisible(CONFIG.showBadge, readBadgePref());
  }

  function ensureBadge() {
    if (badge || !badgeAllowed() || !document.documentElement) return;

    badge = document.createElement('div');
    badge.id = 'wi-bypass-badge';
    badge.style.cssText =
      'position:fixed;right:16px;bottom:16px;z-index:2147483647;pointer-events:auto;';

    const root = badge.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>
        .wrap {
          display: flex; flex-direction: column; align-items: flex-end; gap: 8px;
          max-width: calc(100vw - 32px);
        }
        .pill {
          display: flex; align-items: center; flex-wrap: wrap; gap: 8px;
          max-width: calc(100vw - 32px);
          padding: 8px 10px 8px 12px; border-radius: 999px;
          background: rgba(14, 14, 20, 0.92);
          border: 1px solid rgba(255, 255, 255, 0.14);
          box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35);
          color: #f4f4f6;
          font: 500 12px/1.2 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
          letter-spacing: 0.01em;
          user-select: none;
          white-space: nowrap;
          backdrop-filter: blur(12px);
        }
        .dot {
          width: 8px; height: 8px; border-radius: 50%;
          background: #8b8b9a;
          box-shadow: 0 0 0 3px rgba(139, 139, 154, 0.18);
          transition: background 0.2s ease, box-shadow 0.2s ease;
        }
        .dot.busy { background: #fbbf24; box-shadow: 0 0 0 3px rgba(251, 191, 36, 0.18); }
        .dot.ok   { background: #34d399; box-shadow: 0 0 0 3px rgba(52, 211, 153, 0.18); }
        .dot.err  { background: #f87171; box-shadow: 0 0 0 3px rgba(248, 113, 113, 0.18); }
        .label { font-weight: 700; }
        .text { opacity: 0.78; }
        .stats {
          padding: 3px 8px; border-radius: 999px;
          background: rgba(124, 92, 255, 0.2);
          border: 1px solid rgba(124, 92, 255, 0.4);
          color: #cfc3ff; font-weight: 600; font-size: 11px;
        }
        .btn {
          appearance: none; -webkit-appearance: none;
          border: 1px solid rgba(255, 255, 255, 0.16);
          background: rgba(255, 255, 255, 0.08);
          color: #f4f4f6; border-radius: 999px;
          padding: 3px 9px; font: inherit; font-size: 11px; font-weight: 600;
          line-height: 1.2; cursor: pointer;
          transition: background 0.16s ease, border-color 0.16s ease, color 0.16s ease;
        }
        .btn:hover { background: rgba(255, 255, 255, 0.16); }
        .btn:disabled { opacity: 0.38; cursor: default; }
        .btn.copied { background: rgba(52, 211, 153, 0.2); border-color: rgba(52, 211, 153, 0.45); color: #a7f3d0; }
        .btn.go { border-color: rgba(52, 211, 153, 0.38); color: #a7f3d0; }
        .btn.go:not(:disabled):hover { background: rgba(52, 211, 153, 0.18); }
        .btn.hide { padding: 3px 8px; font-size: 13px; }
        .btn.gear { display: inline-flex; align-items: center; justify-content: center; padding: 4px 7px; }
        .btn.gear.active { background: rgba(124, 92, 255, 0.28); border-color: rgba(124, 92, 255, 0.55); color: #e7e0ff; }
        .btn.ghost { background: transparent; color: rgba(244, 244, 246, 0.72); }
        .btn.ghost:hover { background: rgba(255, 255, 255, 0.1); color: #f4f4f6; }
        .panel {
          width: min(304px, calc(100vw - 32px));
          max-height: min(70vh, 460px);
          overflow-y: auto;
          padding: 14px;
          border-radius: 18px;
          background: linear-gradient(180deg, rgba(21, 21, 30, 0.98), rgba(12, 12, 18, 0.98));
          border: 1px solid rgba(255, 255, 255, 0.14);
          box-shadow: 0 18px 50px rgba(0, 0, 0, 0.45), inset 0 0 0 1px rgba(124, 92, 255, 0.12);
          color: #f4f4f6;
          font: 500 12px/1.35 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
          backdrop-filter: blur(14px);
          animation: panel-in 0.16s ease-out;
        }
        .panel[hidden] { display: none !important; }
        @keyframes panel-in {
          from { opacity: 0; transform: translateY(6px) scale(0.98); }
          to { opacity: 1; transform: none; }
        }
        .panel-head {
          display: flex; align-items: baseline; justify-content: space-between;
          gap: 8px; margin-bottom: 10px;
        }
        .panel-title {
          font-size: 11px; font-weight: 800; letter-spacing: 0.14em;
          text-transform: uppercase; color: #cfc3ff;
        }
        .panel-sub { font-size: 10px; color: rgba(244, 244, 246, 0.5); }
        .agent {
          display: flex; align-items: center; gap: 8px;
          margin-bottom: 10px; padding: 8px 10px;
          border-radius: 12px;
          background: linear-gradient(135deg, #ffffff 0%, #f3efff 100%);
          border: 1px solid rgba(124, 92, 255, 0.32);
          box-shadow: 0 6px 18px rgba(10, 6, 30, 0.28), inset 0 1px 0 #ffffff;
          color: #1b1633;
        }
        .agent-orb {
          flex: none; width: 11px; height: 11px; border-radius: 50%;
          background: conic-gradient(from 210deg, #7c5cff, #ec4899, #f59e0b, #7c5cff);
          box-shadow: inset 0 0 0 2.5px #ffffff, 0 0 0 2px rgba(124, 92, 255, 0.18);
        }
        .agent-orb.ok { background: conic-gradient(from 210deg, #16a34a, #34d399, #16a34a); }
        .agent-orb.warn { background: conic-gradient(from 210deg, #d97706, #fbbf24, #d97706); }
        .agent-line {
          min-width: 0; font-weight: 650; font-size: 10px; line-height: 1.35;
          color: #241d42; letter-spacing: 0.005em;
          font-family: ui-monospace, "Cascadia Mono", "SFMono-Regular", Menlo, Consolas, monospace;
          overflow-wrap: anywhere;
        }
        .rows { display: flex; flex-direction: column; gap: 2px; }
        .row {
          display: flex; align-items: center; justify-content: space-between;
          gap: 10px; padding: 7px 4px; border-radius: 10px; cursor: pointer;
        }
        .row:hover { background: rgba(255, 255, 255, 0.045); }
        .row-label { display: flex; flex-direction: column; gap: 1px; min-width: 0; }
        .row-label b { font-weight: 650; font-size: 12px; }
        .row-label small { font-size: 10px; color: rgba(244, 244, 246, 0.52); }
        .sw { position: absolute; opacity: 0; pointer-events: none; }
        .track {
          position: relative; flex: none; width: 34px; height: 19px; border-radius: 999px;
          background: rgba(255, 255, 255, 0.14);
          border: 1px solid rgba(255, 255, 255, 0.16);
          transition: background 0.18s ease, border-color 0.18s ease;
        }
        .knob {
          position: absolute; top: 2px; left: 2px; width: 13px; height: 13px;
          border-radius: 50%; background: #f4f4f6;
          box-shadow: 0 1px 4px rgba(0, 0, 0, 0.4);
          transition: transform 0.18s ease, background 0.18s ease;
        }
        .sw:checked + .track { background: rgba(124, 92, 255, 0.55); border-color: rgba(124, 92, 255, 0.85); }
        .sw:checked + .track .knob { transform: translateX(15px); background: #fff; }
        .sw:focus-visible + .track { outline: 2px solid #cfc3ff; outline-offset: 2px; }
        .num-row {
          display: flex; align-items: center; justify-content: space-between;
          gap: 10px; padding: 6px 4px;
        }
        .num-row label { font-size: 11px; color: rgba(244, 244, 246, 0.78); }
        .num {
          width: 86px; padding: 5px 8px; border-radius: 9px;
          border: 1px solid rgba(255, 255, 255, 0.16);
          background: rgba(0, 0, 0, 0.3); color: #f4f4f6;
          font: inherit; font-size: 11px; text-align: right;
        }
        .num:focus {
          outline: none; border-color: rgba(124, 92, 255, 0.85);
          box-shadow: 0 0 0 2px rgba(124, 92, 255, 0.22);
        }
        .divider { height: 1px; margin: 8px 2px; background: rgba(255, 255, 255, 0.08); }
        .panel-foot {
          display: flex; align-items: center; justify-content: space-between;
          gap: 8px; margin-top: 10px;
        }
        .lifetime { font-size: 10px; color: rgba(244, 244, 246, 0.55); }
        @media (prefers-reduced-motion: reduce) {
          .panel { animation: none; }
          .dot, .track, .knob, .btn { transition: none !important; }
        }
      </style>
      <div class="wrap">
        <div class="panel" hidden>${buildPanelHtml()}</div>
        <div class="pill">
          <span class="dot"></span>
          <span class="label">Work.ink Bypass</span>
          <span class="text">starting…</span>
          <span class="stats" title="Skipped steps: Social: 0 · Ads: 0">0 skipped</span>
          <button class="btn go" type="button" title="Go to destination (not ready yet)" disabled>Go</button>
          <button class="btn copy" type="button" title="Copy destination link" disabled>Copy</button>
          <button class="btn gear" type="button" title="Settings" aria-label="Settings" aria-expanded="false">
            <svg width="12" height="12" viewBox="0 0 12 12" fill="none" aria-hidden="true">
              <path d="M1.5 3h9M1.5 6h9M1.5 9h9" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>
              <circle cx="4" cy="3" r="1.4" fill="#0e0e14" stroke="currentColor" stroke-width="1.3"/>
              <circle cx="8" cy="6" r="1.4" fill="#0e0e14" stroke="currentColor" stroke-width="1.3"/>
              <circle cx="5" cy="9" r="1.4" fill="#0e0e14" stroke="currentColor" stroke-width="1.3"/>
            </svg>
          </button>
          <button class="btn hide" type="button" title="Hide badge (Alt+Shift+B to show)">×</button>
        </div>
      </div>
    `;

    badgeDot = root.querySelector('.dot');
    badgeText = root.querySelector('.text');
    badgeStats = root.querySelector('.stats');
    badgeCopy = root.querySelector('.copy');
    badgeGo = root.querySelector('.go');
    badgeGear = root.querySelector('.gear');
    badgePanel = root.querySelector('.panel');
    badgeLifetime = root.querySelector('.lifetime');
    badgeAgentLine = root.querySelector('.agent-line');
    badgeAgentOrb = root.querySelector('.agent-orb');
    const hideBtn = root.querySelector('.hide');
    const resetBtn = root.querySelector('.reset');

    badgeCopy.addEventListener('click', onCopyClick);
    badgeGo.addEventListener('click', (event) => {
      if (event) event.stopPropagation();
      goNow();
    });
    badgeGear.addEventListener('click', (event) => {
      if (event) event.stopPropagation();
      toggleSettingsPanel();
    });
    resetBtn.addEventListener('click', (event) => {
      if (event) event.stopPropagation();
      resetConfig();
    });
    root.querySelectorAll('.sw').forEach((input) => {
      input.addEventListener('change', applyPanelSettings);
    });
    root.querySelectorAll('.num').forEach((input) => {
      input.addEventListener('change', applyPanelSettings);
    });
    hideBtn.addEventListener('click', () => {
      log('badge hidden by button');
      writeBadgePref(false);
      removeBadge();
    });

    (document.body || document.documentElement).appendChild(badge);
    applyStatus();
    updateBadgeStats();
    updateCopyButton();
    updateGoButton();
    syncSettingsPanel();
    updateAgentLine();
  }

  function removeBadge() {
    if (badge) badge.remove();
    badge = null;
    badgeDot = null;
    badgeText = null;
    badgeStats = null;
    badgeCopy = null;
    badgeGo = null;
    badgeGear = null;
    badgePanel = null;
    badgeLifetime = null;
    badgeAgentLine = null;
    badgeAgentOrb = null;
  }

  function applyStatus() {
    if (!badgeText) return;
    if (badgeText.textContent !== lastStatus.text) badgeText.textContent = lastStatus.text;
    const dotClass = 'dot' + (lastStatus.tone ? ' ' + lastStatus.tone : '');
    if (badgeDot.className !== dotClass) badgeDot.className = dotClass;
  }

  function setStatus(text, tone) {
    lastStatus = { text: text, tone: tone || '' };
    ensureBadge();
    applyStatus();
  }

  function updateBadgeStats() {
    ensureBadge();
    if (!badgeStats) return;
    if (!CONFIG.showStats) {
      badgeStats.style.display = 'none';
      return;
    }
    const info = formatStats(state.stats);
    badgeStats.style.display = '';
    badgeStats.textContent = info.label;
    badgeStats.title =
      'Skipped steps: ' + info.detail + ' · Links bypassed: ' + readLifetimeCount();
  }

  function toggleBadge() {
    const visible = Boolean(badge && badge.isConnected);
    writeBadgePref(!visible);
    if (visible) {
      removeBadge();
      log('badge hidden by shortcut');
    } else {
      ensureBadge();
      updateBadgeStats();
      updateCopyButton();
      updateGoButton();
      log('badge shown by shortcut');
    }
  }

  function installBadgeShortcut() {
    document.addEventListener(
      'keydown',
      (event) => {
        const key = String(event.key || '').toLowerCase();
        if (key === 'escape' && badgePanel && !badgePanel.hidden) {
          toggleSettingsPanel(false);
          return;
        }
        if (!event.altKey || !event.shiftKey) return;
        if (key === 'b') {
          event.preventDefault();
          toggleBadge();
          return;
        }
        if (key === 'g' && state.target) {
          event.preventDefault();
          goNow();
        }
      },
      true
    );

    document.addEventListener(
      'click',
      (event) => {
        if (!badgePanel || badgePanel.hidden) return;
        const path = typeof event.composedPath === 'function' ? event.composedPath() : [];
        if (badge && path.includes(badge)) return;
        toggleSettingsPanel(false);
      },
      true
    );
  }

  function getCopyTarget() {
    if (state.target) return state.target;
    try {
      const decoded = resolveDestination(location.href);
      if (decoded && decoded !== location.href) return decoded;
    } catch (err) {}
    return '';
  }

  function updateCopyButton() {
    if (!badgeCopy) return;
    const target = getCopyTarget();
    badgeCopy.disabled = !target;
    badgeCopy.title = target ? 'Copy link: ' + target : 'Copy destination link (not ready yet)';
  }

  async function copyText(text) {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        await navigator.clipboard.writeText(text);
        return true;
      }
    } catch (err) {
      recordError('clipboard', err);
      log('clipboard API failed', err);
    }
    try {
      const area = document.createElement('textarea');
      area.value = text;
      area.setAttribute('readonly', '');
      area.style.cssText = 'position:fixed;left:-9999px;top:0;opacity:0;';
      (document.body || document.documentElement).appendChild(area);
      area.select();
      const ok = document.execCommand('copy');
      area.remove();
      return Boolean(ok);
    } catch (err) {
      recordError('copy fallback', err);
      log('copy fallback failed', err);
      return false;
    }
  }

  async function onCopyClick(event) {
    if (event) event.stopPropagation();
    const target = getCopyTarget();
    if (!target || !badgeCopy) return;
    const ok = await copyText(target);
    log(ok ? 'copied destination' : 'copy failed', target);
    if (!badgeCopy) return;
    badgeCopy.textContent = ok ? 'Copied!' : 'Copy failed';
    badgeCopy.classList.toggle('copied', ok);
    setTimeout(() => {
      if (!badgeCopy) return;
      badgeCopy.textContent = 'Copy';
      badgeCopy.classList.remove('copied');
    }, 1600);
  }

  function addSkipped(kind) {
    if (kind === 'socials') state.stats.socials += 1;
    else if (kind === 'monetizations') state.stats.monetizations += 1;
    updateBadgeStats();
  }

  function whenDomReady(fn) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', fn, { once: true });
    } else {
      fn();
    }
  }

  /* ------------------------------------------------------------------ *
   *  WebSocket protocol
   *
   *  work.ink talks to its server over a WebSocket with JSON packets:
   *    c_announce            -> client says which link it wants
   *    s_link_info           <- socials + monetization script
   *    s_start_recaptcha_check -> client solves the captcha
   *    s_recaptcha_okay      <- captcha passed
   *    c_social_started      -> client says a social step is done
   *    c_monetization        -> client says an ad step is done
   *    s_monetization        <- server sends a token (browser extension)
   *    s_link_destination    <- final URL (may carry a duf param)
   * ------------------------------------------------------------------ */
  function wsSend(ws, type, payload) {
    try {
      ws.send(JSON.stringify({ type: type, payload: payload }));
      log('->', type, payload);
      return true;
    } catch (err) {
      recordError('websocket send', err);
      log('send failed', type, err);
      return false;
    }
  }

  function onLinkInfo(payload) {
    if (!payload || typeof payload !== 'object') return;
    state.socials = Array.isArray(payload.socials) ? payload.socials : [];
    state.monetizations = detectMonetizations(payload);
    log(
      'link info: ' + state.socials.length + ' social(s), ' +
        (state.monetizations.join(', ') || 'no monetization')
    );
    setStatus('Link loaded', 'busy');
  }

  function runMonetization(ws, type) {
    const known = Object.prototype.hasOwnProperty.call(MONETIZATION_SEQUENCES, type);
    const events = buildMonetizationEvents(type);
    log(
      known ? 'monetization ' + type : 'unknown monetization ' + type + ' (full offer sequence)',
      events.map((step) => step.event + '@' + step.delay + 'ms').join(', ')
    );

    let sent = false;
    events.forEach((step) => {
      const fire = () => {
        if (wsSend(ws, 'c_monetization', { type: type, payload: { event: step.event } })) sent = true;
      };
      if (step.delay > 0) setTimeout(fire, step.delay);
      else fire();
    });

    if (type === 'operaGX') {
      fetch('/_api/v2/affiliate/operaGX', { method: 'GET', mode: 'no-cors' }).catch(() => {});
      setTimeout(() => {
        fetch('https://work.ink/_api/v2/callback/operaGX', {
          method: 'POST',
          mode: 'no-cors',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ noteligible: true }),
        }).catch(() => {});
      }, 5000);
    }

    return sent;
  }

  function onCaptchaPassed(ws) {
    if (state.bypassed) return;
    state.bypassed = true;
    setStatus('Skipping steps…', 'busy');

    const steps = buildStepList({
      config: CONFIG,
      socials: state.socials,
      monetizations: state.monetizations,
    });

    log('plan: ' + steps.length + ' step(s)');
    steps.forEach((step) => {
      log('  +' + step.delay + 'ms', step.kind, step.url || step.type);
    });

    steps.forEach((step) => {
      setTimeout(() => {
        if (step.kind === 'social') {
          if (wsSend(ws, 'c_social_started', { url: step.url })) addSkipped('socials');
          return;
        }
        if (step.kind === 'monetization') {
          if (runMonetization(ws, step.type)) addSkipped('monetizations');
        }
      }, step.delay);
    });

    if (!steps.length) {
      log('nothing to skip: no socials or monetizations');
      setStatus('Waiting for destination…', 'busy');
    }
  }

  function onMonetization(ws, payload) {
    const confirm = buildTokenConfirm(payload);
    if (!confirm) return;
    log('confirming token for', confirm.type);
    wsSend(ws, 'c_monetization', {
      type: confirm.type,
      payload: { event: 'confirm', token: confirm.token },
    });
  }

  /* ------------------------------------------------------------------ *
   *  Destination navigation (with retries)
   * ------------------------------------------------------------------ */
  function isVisible(el) {
    if (!el) return false;
    if (el.offsetParent !== null) return true;
    try {
      const style = getComputedStyle(el);
      return style.display !== 'none' && style.visibility !== 'hidden';
    } catch (err) {
      return false;
    }
  }

  function findFinalButton() {
    if (typeof document === 'undefined') return null;
    const offers = document.querySelector('#access-offers');
    if (offers && isVisible(offers)) return offers;

    const access = document.querySelector('.button.large.accessBtn');
    if (!access || !isVisible(access)) return null;

    const modal = document.querySelector('.main-modal');
    if (modal && isVisible(modal)) return null;

    const text = (access.innerText || access.textContent || '').trim().toLowerCase();
    if (text.includes('destination') || text.includes('proceed') || text.includes('continue')) return access;
    return null;
  }

  function retryDelay() {
    return Math.max(50, Number(CONFIG.destinationRetryDelay) || 800);
  }

  function navigateDirectly(target) {
    if (!target) return false;
    try {
      const link = document.createElement('a');
      link.referrerPolicy = 'no-referrer';
      link.rel = 'noreferrer';
      link.href = target;
      (document.body || document.documentElement).appendChild(link);
      link.click();
      link.remove();
      return true;
    } catch (err) {
      recordError('anchor navigation', err);
      log('anchor navigation failed', err);
      return false;
    }
  }

  function navigateDirect() {
    const target = state.target;
    if (!target) return;
    const delay = Math.max(200, retryDelay());
    let tries = 0;

    const tryOnce = () => {
      tries += 1;
      log('direct navigation attempt ' + tries, target);
      try {
        if (tries === 1) {
          location.href = target;
        } else if (tries === 2) {
          location.assign(target);
        } else {
          navigateDirectly(target);
        }
      } catch (err) {
        recordError('direct navigation', err);
        log('direct navigation failed', err);
      }

      if (tries < 3) {
        setTimeout(tryOnce, delay);
      } else {
        setTimeout(() => {
          setStatus('Could not leave page — use Copy', 'err');
        }, delay);
      }
    };

    tryOnce();
  }

  function attemptDestination() {
    if (!state.target) return;
    const maxRetries = Math.max(0, Math.floor(Number(CONFIG.destinationRetries) || 0));
    const delay = retryDelay();
    const attempt = state.navAttempts || 0;

    const ready = document.readyState !== 'loading' && Boolean(document.body);
    if (!ready) {
      if (attempt < maxRetries) {
        state.navAttempts = attempt + 1;
        log('page not ready, retry ' + state.navAttempts + '/' + maxRetries);
        setStatus('Waiting for page…', 'busy');
        setTimeout(attemptDestination, delay);
        return;
      }
      log('page still not ready, going direct');
      navigateDirect();
      return;
    }

    const button = findFinalButton();
    if (button) {
      log('clicking final button', button.id || button.className || button.tagName);
      forceClick(button);
      setTimeout(() => {
        if (attempt < maxRetries) {
          state.navAttempts = attempt + 1;
          log('final button did not leave page, retry ' + state.navAttempts + '/' + maxRetries);
          attemptDestination();
        } else {
          log('final button failed after retries, going direct');
          navigateDirect();
        }
      }, delay);
      return;
    }

    if (attempt < maxRetries) {
      state.navAttempts = attempt + 1;
      log('final button missing, retry ' + state.navAttempts + '/' + maxRetries);
      setStatus('Looking for final button…', 'busy');
      setTimeout(attemptDestination, delay);
      return;
    }

    log('final button missing after retries, going direct');
    navigateDirect();
  }

  function clearDestinationWait() {
    if (state.waitTimer) {
      clearTimeout(state.waitTimer);
      state.waitTimer = null;
    }
  }

  function updateGoButton() {
    if (!badgeGo) return;
    const target = state.target;
    badgeGo.disabled = !target;
    badgeGo.title = target ? 'Go to destination now (Alt+Shift+G)' : 'Go to destination (not ready yet)';
  }

  function showDestinationWait() {
    clearDestinationWait();
    const startedAt = state.destinationAt || Date.now();
    let finished = false;
    const finish = () => {
      if (finished) return;
      finished = true;
      clearDestinationWait();
      setStatus('Done — going to destination', 'ok');
      attemptDestination();
    };
    const tick = () => {
      if (finished) return;
      const delay = getDestinationWaitMs(CONFIG);
      const remaining = computeRemainingWait(startedAt, Date.now(), delay);
      if (remaining <= 0) {
        finish();
        return;
      }
      setStatus('Ready — going in ' + formatCountdown(remaining), 'ok');
      state.waitTimer = setTimeout(tick, Math.min(remaining, 500));
    };
    tick();
  }

  function goNow() {
    if (!state.target) return;
    clearDestinationWait();
    setStatus('Done — going to destination', 'ok');
    attemptDestination();
  }

  function startDestination(target) {
    state.navAttempts = 0;
    state.destinationAt = Date.now();
    updateGoButton();
    showDestinationWait();
  }

  function onDestination(payload) {
    const raw = getDestinationUrl(payload);
    if (!raw) return;

    const target = resolveDestination(raw);
    if (state.navigating && state.target === target) {
      log('duplicate destination, already going there', target);
      return;
    }

    state.destination = raw;
    state.target = target;
    state.navigating = true;
    state.destinationAt = Date.now();
    log('destination raw:', raw);
    log('destination decoded:', target);

    const lifetime = bumpLifetimeCount();
    if (badgeLifetime) badgeLifetime.textContent = 'Links bypassed: ' + lifetime;

    updateCopyButton();
    updateGoButton();
    updateBadgeStats();
    startDestination(target);
  }

  function onServerMessage(ws, raw) {
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch (err) {
      return;
    }
    if (!msg || typeof msg !== 'object') return;

    const type = msg.type;
    const payload = msg.payload;
    log('<-', type, payload);

    switch (type) {
      case 's_link_info':
        onLinkInfo(payload);
        break;
      case 's_start_recaptcha_check':
        setStatus('Solve the captcha', 'busy');
        break;
      case 's_recaptcha_okay':
        onCaptchaPassed(ws);
        break;
      case 's_monetization':
        onMonetization(ws, payload);
        break;
      case 's_link_destination':
        onDestination(payload);
        break;
      default:
        break;
    }
  }

  function patchMessageEvent(event) {
    try {
      if (event && typeof event.data === 'string') {
        const cleaned = sanitizeServerMessage(event.data, CONFIG.blockDetections);
        if (cleaned !== event.data) {
          Object.defineProperty(event, 'data', {
            value: cleaned,
            configurable: true,
            enumerable: true,
          });
        }
      }
    } catch (err) {}
    return event;
  }

  function installWebSocketHook() {
    const NativeWebSocket = window.WebSocket;
    if (!NativeWebSocket || NativeWebSocket.__wiHooked) return;

    function BypassWebSocket(url, protocols) {
      log('websocket connect', typeof url === 'string' ? url : '');
      const ws =
        protocols === undefined
          ? new NativeWebSocket(url)
          : new NativeWebSocket(url, protocols);

      try {
        const nativeSend = ws.send.bind(ws);
        ws.send = function (data) {
          const filtered = filterClientPacket(data, CONFIG.blockDetections);
          if (filtered === null) {
            const packet = parsePacket(data);
            log('blocked outgoing packet', packet && packet.type);
            return;
          }
          return nativeSend(filtered);
        };
      } catch (err) {
        recordError('websocket send hook', err);
        log('websocket send hook failed', err);
      }

      try {
        const nativeAdd = ws.addEventListener.bind(ws);
        const nativeRemove = ws.removeEventListener.bind(ws);
        const wrappedListeners = new WeakMap();
        const wrapListener = (listener) => {
          if (typeof listener !== 'function') return listener;
          if (wrappedListeners.has(listener)) return wrappedListeners.get(listener);
          const wrapped = function (event) {
            return listener.call(this, patchMessageEvent(event));
          };
          wrappedListeners.set(listener, wrapped);
          return wrapped;
        };

        ws.addEventListener = function (type, listener, options) {
          if (type === 'message') return nativeAdd(type, wrapListener(listener), options);
          return nativeAdd(type, listener, options);
        };
        ws.removeEventListener = function (type, listener, options) {
          if (type === 'message' && wrappedListeners.has(listener)) {
            return nativeRemove(type, wrappedListeners.get(listener), options);
          }
          return nativeRemove(type, listener, options);
        };

        let onmessageValue = null;
        let onmessageWrapped = null;
        try {
          Object.defineProperty(ws, 'onmessage', {
            configurable: true,
            enumerable: true,
            get() {
              return onmessageValue;
            },
            set(handler) {
              if (onmessageWrapped) {
                nativeRemove('message', onmessageWrapped);
                onmessageWrapped = null;
              }
              onmessageValue = typeof handler === 'function' ? handler : null;
              if (onmessageValue) {
                onmessageWrapped = function (event) {
                  return onmessageValue.call(ws, patchMessageEvent(event));
                };
                nativeAdd('message', onmessageWrapped);
              }
            },
          });
        } catch (err) {
          recordError('onmessage hook', err);
          log('onmessage hook failed', err);
        }

        nativeAdd('message', (event) => {
          readFrameText(event.data)
            .then((text) => {
              if (text) onServerMessage(ws, text);
            })
            .catch((err) => {
              recordError('message read', err);
              log('message read failed', err);
            });
        });
      } catch (err) {
        recordError('websocket hook', err);
        log('websocket hook failed', err);
      }

      return ws;
    }

    BypassWebSocket.prototype = NativeWebSocket.prototype;
    ['CONNECTING', 'OPEN', 'CLOSING', 'CLOSED'].forEach((key) => {
      try {
        BypassWebSocket[key] = NativeWebSocket[key];
      } catch (err) {}
    });
    BypassWebSocket.__wiHooked = true;

    window.WebSocket = BypassWebSocket;
  }

  /* ------------------------------------------------------------------ *
   *  Browser extension check mock
   * ------------------------------------------------------------------ */
  function installBrowserExtensionMock() {
    try {
      if (!window.chrome) window.chrome = {};
      if (!window.chrome.runtime) window.chrome.runtime = {};
      const nativeSendMessage = window.chrome.runtime.sendMessage;

      window.chrome.runtime.sendMessage = function (first, second, third) {
        let message = second;
        let callback = third;
        if (typeof second === 'function') {
          message = first;
          callback = second;
        }

        const text = typeof message === 'string' ? message : (message && message.message) || '';
        if (text === 'wk_installed') {
          log('answered wk_installed check');
          if (typeof callback === 'function') callback({ installed: true });
          else return Promise.resolve({ installed: true });
          return;
        }

        if (typeof nativeSendMessage === 'function') {
          return nativeSendMessage.apply(this, arguments);
        }
      };
    } catch (err) {
      recordError('extension mock', err);
      log('browser extension mock failed', err);
    }
  }

  /* ------------------------------------------------------------------ *
   *  Detection guard
   * ------------------------------------------------------------------ */
  function installDetectionGuard() {
    const nativeFetch = window.fetch;
    if (typeof nativeFetch !== 'function' || nativeFetch.__wiGuarded) return;

    function guardedFetch(input, init) {
      if (CONFIG.blockDetections) {
        try {
          const url = typeof input === 'string' ? input : (input && (input.url || input.href)) || '';
          const method = String((init && init.method) || (input && input.method) || 'GET').toUpperCase();
          const clean = url.split('?')[0].replace(/\/$/, '');
          if (clean === 'https://js.stripe.com/v3' && method === 'HEAD') {
            log('blocked adblock check', url);
            if (typeof Response === 'function') return Promise.resolve(new Response('', { status: 200 }));
          }
        } catch (err) {}
      }
      return nativeFetch.apply(this, arguments);
    }

    guardedFetch.__wiGuarded = true;
    try {
      window.fetch = guardedFetch;
    } catch (err) {
      recordError('fetch guard', err);
      log('fetch guard failed', err);
    }
  }

  /* ------------------------------------------------------------------ *
   *  Popup blocker
   * ------------------------------------------------------------------ */
  function installPopupBlocker() {
    const nativeOpen = window.open;
    window.open = function (url, target, features) {
      if (CONFIG.blockPopups) {
        const href = String(url || '');
        const parsed = parseUrlSafe(href, location.href);
        if (!href || href === 'about:blank' || (parsed && isAdPopupHost(parsed.hostname))) {
          log('blocked popup', href);
          return null;
        }
      }
      return nativeOpen.call(window, url, target, features);
    };

    document.addEventListener(
      'click',
      (event) => {
        if (!CONFIG.blockPopups) return;
        const link = event.target && event.target.closest ? event.target.closest('a') : null;
        if (!link) return;

        const href = link.href || '';
        const blocked = shouldBlockPopupLink(href, {
          target: link.target,
          destination: state.target,
          base: location.href,
        });
        if (!blocked) return;

        log('blocked popup link', href);
        event.preventDefault();
        event.stopPropagation();
      },
      true
    );
  }

  /* ------------------------------------------------------------------ *
   *  Paywall hider
   * ------------------------------------------------------------------ */
  function installPaywallHider() {
    const css = `
      .main-modal { display: none !important; pointer-events: none !important; }
      [id^="bsa-zone_"],
      .adsbygoogle,
      .adsense-wrapper,
      .inline-ad,
      .gpt-billboard-container,
      #billboard-1,
      #billboard-2,
      #billboard-3,
      #sidebar-ad-1,
      #skyscraper-ad-1 { display: none !important; }
    `;

    const style = document.createElement('style');
    style.id = 'wi-bypass-style';
    style.textContent = css;
    style.disabled = !CONFIG.hidePaywall;

    const attach = () => {
      if (style.isConnected) return;
      (document.head || document.documentElement).appendChild(style);
    };

    attach();
    whenDomReady(attach);

    setInterval(() => {
      attach();
      style.disabled = !CONFIG.hidePaywall;
      if (!CONFIG.hidePaywall) return;
      document.querySelectorAll('.main-modal').forEach((el) => {
        el.style.setProperty('display', 'none', 'important');
        el.style.setProperty('pointer-events', 'none', 'important');
      });
    }, 250);
  }

  /* ------------------------------------------------------------------ *
   *  Auto clicker
   * ------------------------------------------------------------------ */
  function forceClick(btn) {
    btn.click();
    btn.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, cancelable: true }));
    btn.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, cancelable: true }));
    btn.dispatchEvent(new MouseEvent('click', { bubbles: true, cancelable: true }));
    btn.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
    btn.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    if (btn.tagName === 'A' && btn.href) location.href = btn.href;
  }

  function installAutoClicker() {
    let destinationClicked = false;
    let offersSeenAt = 0;
    const clickedCtas = new WeakSet();

    setInterval(() => {
      if (!CONFIG.autoClick) return;
      if (destinationClicked || state.navigating) return;

      // 1. article "Learn more" button — fire a click the page can hear
      const article = document.querySelector('.cta-btn');
      if (article && isVisible(article) && !clickedCtas.has(article)) {
        clickedCtas.add(article);
        const evt = new MouseEvent('click', { bubbles: true, cancelable: false });
        evt._fromBypass = true;
        article.dispatchEvent(evt);
        return;
      }

      // 2. final "Proceed to destination" button
      const offers = document.querySelector('#access-offers');
      if (offers && isVisible(offers)) {
        if (!offersSeenAt) {
          offersSeenAt = Date.now();
          return;
        }
        if (Date.now() - offersSeenAt < getDestinationWaitMs(CONFIG)) return;
        destinationClicked = true;
        log('auto-clicking #access-offers');
        offers.click();
        return;
      }
      offersSeenAt = 0;

      // 3. access button (verifying / destination)
      const access = document.querySelector('.button.large.accessBtn');
      if (access && isVisible(access)) {
        const modal = document.querySelector('.main-modal');
        const signInVisible =
          modal && modal.offsetParent !== null && getComputedStyle(modal).display !== 'none';
        if (signInVisible) return;

        const text = (access.innerText || '').trim().toLowerCase();
        if (text.includes('destination') || text.includes('proceed') || text.includes('continue')) {
          log('auto-clicking access button');
          forceClick(access);
        }
      }
    }, 500);
  }

  /* ------------------------------------------------------------------ *
   *  Special pages
   * ------------------------------------------------------------------ */
  function hidePage() {
    try {
      if (document.documentElement) {
        document.documentElement.style.setProperty('display', 'none', 'important');
      }
    } catch (err) {}
  }

  function handlePassPage() {
    // article tracking tab — we don't need it
    hidePage();
    try {
      window.close();
    } catch (err) {}
    setTimeout(() => {
      try {
        window.close();
      } catch (err) {}
    }, 300);
  }

  async function handleClickPage() {
    // external popup page — close it and ask the redirect API for the real destination
    hidePage();
    try {
      window.close();
    } catch (err) {}

    const clearBody = () => {
      try {
        if (document.body) document.body.innerHTML = '';
      } catch (err) {}
    };
    whenDomReady(clearBody);
    setTimeout(clearBody, 500);

    let uuid = '';
    try {
      uuid = new URLSearchParams(location.search).get('t') || '';
    } catch (err) {}
    if (!uuid) return;

    try {
      fetch(`https://redirect-api.work.ink/externalPopups/${uuid}/pageOpened`).catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 11000));
      const res = await fetch(`https://redirect-api.work.ink/externalPopups/${uuid}/destination`);
      const data = await res.json();
      if (data && data.destination) {
        location.replace(resolveDestination(data.destination));
      }
    } catch (err) {
      recordError('click page', err);
      log('click page failed', err);
    }
  }

  function handleDirectPage() {
    // any page that still carries a duf param or an outgoing.work.ink link
    const startHref = location.href;
    const target = resolveDestination(startHref);
    if (!target || target === startHref) return;
    log('direct page destination', target);
    state.target = target;
    navigateDirectly(target);
    whenDomReady(() => {
      if (location.href === startHref) navigateDirectly(target);
    });
  }

  /* ------------------------------------------------------------------ *
   *  Boot
   * ------------------------------------------------------------------ */
  if (IS_LINK_PAGE) {
    log('boot on link page', CONFIG);
    installWebSocketHook();
    installBrowserExtensionMock();
    installDetectionGuard();
    installPopupBlocker();
    installPaywallHider();
    installAutoClicker();
    installBadgeShortcut();
    whenDomReady(() => {
      runLocalAgent();
      updateAgentLine();
      setStatus('Waiting for link…', 'busy');
      updateBadgeStats();
      updateCopyButton();
      updateGoButton();
    });
  } else if (IS_PASS_PAGE) {
    handlePassPage();
  } else if (IS_CLICK_PAGE) {
    handleClickPage();
  } else {
    handleDirectPage();
  }
})();
