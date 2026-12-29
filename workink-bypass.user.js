// ==UserScript==
// @name         Work.ink Bypass
// @namespace    https://github.com/ezurinho/workink-bypass
// @version      1.1.0
// @description  Skips the work.ink ad steps and sends you straight to the destination.
// @author       ezurinho
// @match        *://work.ink/*
// @match        *://*.work.ink/*
// @match        https://workink.click/*
// @match        *://*/direct/?*
// @run-at       document-start
// @grant        none
// @license      MIT
// @downloadURL  https://raw.githubusercontent.com/ezurinho/workink-bypass/main/workink-bypass.user.js
// @updateURL    https://raw.githubusercontent.com/ezurinho/workink-bypass/main/workink-bypass.user.js
// ==/UserScript==

(function () {
  'use strict';

  /* ------------------------------------------------------------------ *
   *  Settings
   * ------------------------------------------------------------------ */
  const DEFAULT_CONFIG = {
    skipSocials: true,          // auto-complete the "follow / join" steps
    skipMonetization: true,     // auto-complete the ad / task steps
    blockPopups: true,          // block workink.click and pass.work.ink tabs
    hidePaywall: true,          // hide the work.ink paywall modal
    autoClick: true,            // click the final "Proceed to destination" button
    showBadge: true,            // show the status pill by default
    showStats: true,            // show the skipped step count in the badge
    socialDelay: 1200,          // ms between social steps
    monetizationDelay: 400,     // ms between monetization steps
    destinationDelay: 20000,    // ms to wait before clicking "Proceed to destination"
    destinationRetries: 4,      // retries when the page is not ready or the final button is missing
    destinationRetryDelay: 800, // ms between destination retries
    debug: false,               // log WebSocket packets and steps to the console
  };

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
        out[key] = typeof value === 'string'
          ? !(value === '' || value === '0' || value.toLowerCase() === 'false')
          : Boolean(value);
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
    let b64 = String(text || '').replace(/-/g, '+').replace(/_/g, '/');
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
      log('duf decode failed', err);
    }
    return url;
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
   *  Node test hook: stop before any browser-only code runs.
   * ------------------------------------------------------------------ */
  if (typeof module !== 'undefined' && module.exports && typeof window === 'undefined') {
    module.exports = {
      DEFAULT_CONFIG,
      MONETIZATION_TYPES,
      MONETIZATION_SEQUENCES,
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
    };
    return;
  }

  /* ------------------------------------------------------------------ *
   *  Page info
   * ------------------------------------------------------------------ */
  const HOST = location.hostname;
  const IS_LINK_PAGE = HOST === 'work.ink';
  const IS_PASS_PAGE = HOST === 'pass.work.ink';
  const IS_CLICK_PAGE = HOST === 'workink.click';

  /* ------------------------------------------------------------------ *
   *  State
   * ------------------------------------------------------------------ */
  const state = {
    socials: [],
    monetizations: [],
    bypassed: false,
    destination: null,
    target: null,
    navigating: false,
    navAttempts: 0,
    stats: { socials: 0, monetizations: 0 },
  };

  /* ------------------------------------------------------------------ *
   *  Status badge (shadow DOM so page CSS can't touch it)
   * ------------------------------------------------------------------ */
  const BADGE_HIDDEN_KEY = 'wi-bypass-badge-hidden';

  let badge = null;
  let badgeDot = null;
  let badgeText = null;
  let badgeStats = null;
  let badgeCopy = null;
  let lastStatus = { text: 'starting…', tone: '' };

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
        }
        .btn:hover { background: rgba(255, 255, 255, 0.16); }
        .btn:disabled { opacity: 0.38; cursor: default; }
        .btn.copied { background: rgba(52, 211, 153, 0.2); border-color: rgba(52, 211, 153, 0.45); color: #a7f3d0; }
        .btn.hide { padding: 3px 8px; font-size: 13px; }
      </style>
      <div class="pill">
        <span class="dot"></span>
        <span class="label">Work.ink Bypass</span>
        <span class="text">starting…</span>
        <span class="stats" title="Skipped steps: Social: 0 · Ads: 0">0 skipped</span>
        <button class="btn copy" type="button" title="Copy destination link" disabled>Copy</button>
        <button class="btn hide" type="button" title="Hide badge (Alt+Shift+B to show)">×</button>
      </div>
    `;

    badgeDot = root.querySelector('.dot');
    badgeText = root.querySelector('.text');
    badgeStats = root.querySelector('.stats');
    badgeCopy = root.querySelector('.copy');
    const hideBtn = root.querySelector('.hide');

    badgeCopy.addEventListener('click', onCopyClick);
    hideBtn.addEventListener('click', () => {
      log('badge hidden by button');
      writeBadgePref(false);
      removeBadge();
    });

    (document.body || document.documentElement).appendChild(badge);
    applyStatus();
    updateBadgeStats();
    updateCopyButton();
  }

  function removeBadge() {
    if (badge) badge.remove();
    badge = null;
    badgeDot = null;
    badgeText = null;
    badgeStats = null;
    badgeCopy = null;
  }

  function applyStatus() {
    if (!badgeText) return;
    badgeText.textContent = lastStatus.text;
    badgeDot.className = 'dot' + (lastStatus.tone ? ' ' + lastStatus.tone : '');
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
    badgeStats.title = 'Skipped steps: ' + info.detail;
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
      log('badge shown by shortcut');
    }
  }

  function installBadgeShortcut() {
    document.addEventListener(
      'keydown',
      (event) => {
        if (!event.altKey || !event.shiftKey) return;
        if (String(event.key || '').toLowerCase() !== 'b') return;
        event.preventDefault();
        toggleBadge();
      },
      true
    );
  }

  function getCopyTarget() {
    if (state.target) return state.target;
    try {
      const decoded = decodeDuf(location.href);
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
    if (!payload || typeof payload !== 'object') return;
    const data = payload.payload || {};
    if (!data.token) return;
    const type = payload.type || 'browserExtension';
    log('confirming token for', type);
    wsSend(ws, 'c_monetization', {
      type: type,
      payload: { event: 'confirm', token: data.token },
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
          const link = document.createElement('a');
          link.referrerPolicy = 'no-referrer';
          link.rel = 'noreferrer';
          link.href = target;
          (document.body || document.documentElement).appendChild(link);
          link.click();
          link.remove();
        }
      } catch (err) {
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

  function startDestination(target) {
    state.navAttempts = 0;
    setStatus('Done — going to destination', 'ok');
    attemptDestination();
  }

  function onDestination(payload) {
    const raw = getDestinationUrl(payload);
    if (!raw) return;

    const target = decodeDuf(raw);
    if (state.navigating && state.target === target) {
      log('duplicate destination, already going there', target);
      return;
    }

    state.destination = raw;
    state.target = target;
    state.navigating = true;
    log('destination raw:', raw);
    log('destination decoded:', target);

    try {
      const count = (parseInt(localStorage.getItem('wi-bypass-count') || '0', 10) || 0) + 1;
      localStorage.setItem('wi-bypass-count', String(count));
    } catch (err) {}

    updateCopyButton();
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
        ws.addEventListener('message', (event) => {
          if (typeof event.data === 'string') onServerMessage(ws, event.data);
        });
      } catch (err) {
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
      log('browser extension mock failed', err);
    }
  }

  /* ------------------------------------------------------------------ *
   *  Popup blocker
   * ------------------------------------------------------------------ */
  function installPopupBlocker() {
    if (!CONFIG.blockPopups) return;

    const nativeOpen = window.open;
    window.open = function (url, target, features) {
      const href = String(url || '');
      if (href.includes('workink.click') || href.includes('pass.work.ink')) {
        log('blocked popup', href);
        return null;
      }
      return nativeOpen.call(window, url, target, features);
    };

    document.addEventListener(
      'click',
      (event) => {
        const link = event.target && event.target.closest ? event.target.closest('a') : null;
        if (!link) return;

        const href = link.href || '';
        const isAdTab =
          link.target === '_blank' ||
          href.includes('pass.work.ink') ||
          href.includes('workink.click');

        if (!isAdTab) return;
        if (href.includes('ko-fi.com') || href.includes('greasyfork.org') || href.includes('github.com')) return;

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
    if (!CONFIG.hidePaywall) return;

    const css = `
      .main-modal { display: none !important; pointer-events: none !important; }
      [id^="bsa-zone_"] { display: none !important; }
    `;

    const addStyle = () => {
      const style = document.createElement('style');
      style.textContent = css;
      (document.head || document.documentElement).appendChild(style);
    };

    whenDomReady(addStyle);

    setInterval(() => {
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
    if (!CONFIG.autoClick) return;

    let destinationClicked = false;
    let offersSeenAt = 0;

    setInterval(() => {
      if (destinationClicked || state.navigating) return;

      // 1. article "Learn more" button — fire a click the page can hear
      const article = document.querySelector('.cta-btn');
      if (article) {
        const evt = new MouseEvent('click', { bubbles: true, cancelable: false });
        evt._fromBypass = true;
        article.dispatchEvent(evt);
        return;
      }

      // 2. final "Proceed to destination" button
      const offers = document.querySelector('#access-offers');
      if (offers) {
        if (!offersSeenAt) {
          offersSeenAt = Date.now();
          return;
        }
        if (Date.now() - offersSeenAt < CONFIG.destinationDelay) return;
        destinationClicked = true;
        log('auto-clicking #access-offers');
        offers.click();
        return;
      }
      offersSeenAt = 0;

      // 3. access button (verifying / destination)
      const access = document.querySelector('.button.large.accessBtn');
      if (access) {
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
  function handlePassPage() {
    // article tracking tab — we don't need it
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
    try {
      window.close();
    } catch (err) {}
    document.body && (document.body.innerHTML = '');

    const uuid = new URLSearchParams(location.search).get('t');
    if (!uuid) return;

    try {
      fetch(`https://redirect-api.work.ink/externalPopups/${uuid}/pageOpened`).catch(() => {});
      await new Promise((resolve) => setTimeout(resolve, 11000));
      const res = await fetch(`https://redirect-api.work.ink/externalPopups/${uuid}/destination`);
      const data = await res.json();
      if (data && data.destination) {
        location.href = decodeDuf(data.destination);
      }
    } catch (err) {
      log('click page failed', err);
    }
  }

  function handleDirectPage() {
    // any page that still carries a duf param
    const target = decodeDuf(location.href);
    if (target === location.href) return;
    log('direct page destination', target);

    const link = document.createElement('a');
    link.referrerPolicy = 'no-referrer';
    link.rel = 'noreferrer';
    link.href = target;
    link.click();
  }

  /* ------------------------------------------------------------------ *
   *  Boot
   * ------------------------------------------------------------------ */
  if (IS_LINK_PAGE) {
    log('boot on link page', CONFIG);
    installWebSocketHook();
    installBrowserExtensionMock();
    installPopupBlocker();
    installPaywallHider();
    installAutoClicker();
    installBadgeShortcut();
    whenDomReady(() => {
      setStatus('Waiting for link…', 'busy');
      updateBadgeStats();
      updateCopyButton();
    });
  } else if (IS_PASS_PAGE) {
    handlePassPage();
  } else if (IS_CLICK_PAGE) {
    handleClickPage();
  } else {
    whenDomReady(handleDirectPage);
  }
})();
