// ==UserScript==
// @name         Work.ink Bypass
// @namespace    https://github.com/ezurinho/workink-bypass
// @version      1.0.0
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
  const CONFIG = {
    skipSocials: true,        // auto-complete the "follow / join" steps
    skipMonetization: true,   // auto-complete the ad / task steps
    blockPopups: true,        // block workink.click and pass.work.ink tabs
    hidePaywall: true,        // hide the work.ink paywall modal
    autoClick: true,          // click the final "Proceed to destination" button
    showBadge: true,          // small status pill in the corner
    socialDelay: 1200,        // ms between social steps
    monetizationDelay: 400,   // ms between monetization steps
    destinationDelay: 20000,  // ms to wait before clicking "Proceed to destination"
    debug: false,
  };

  /* ------------------------------------------------------------------ *
   *  Page info
   * ------------------------------------------------------------------ */
  const HOST = location.hostname;
  const IS_LINK_PAGE = HOST === 'work.ink';
  const IS_PASS_PAGE = HOST === 'pass.work.ink';
  const IS_CLICK_PAGE = HOST === 'workink.click';

  /* ------------------------------------------------------------------ *
   *  Logging
   * ------------------------------------------------------------------ */
  const log = (...args) => {
    if (CONFIG.debug) console.log('%c[wi-bypass]', 'color:#7c5cff;font-weight:700', ...args);
  };

  /* ------------------------------------------------------------------ *
   *  Status badge (shadow DOM so page CSS can't touch it)
   * ------------------------------------------------------------------ */
  let badge = null;
  let badgeDot = null;
  let badgeText = null;

  function ensureBadge() {
    if (!CONFIG.showBadge || badge || !document.documentElement) return;
    if (!IS_LINK_PAGE && !IS_PASS_PAGE && !IS_CLICK_PAGE) return;

    badge = document.createElement('div');
    badge.id = 'wi-bypass-badge';
    badge.style.cssText =
      'position:fixed;right:16px;bottom:16px;z-index:2147483647;pointer-events:auto;';

    const root = badge.attachShadow({ mode: 'open' });
    root.innerHTML = `
      <style>
        .pill {
          display: flex; align-items: center; gap: 8px;
          padding: 8px 12px; border-radius: 999px;
          background: rgba(14, 14, 20, 0.92);
          border: 1px solid rgba(255, 255, 255, 0.14);
          box-shadow: 0 10px 30px rgba(0, 0, 0, 0.35);
          color: #f4f4f6;
          font: 500 12px/1.2 ui-sans-serif, system-ui, -apple-system, "Segoe UI", sans-serif;
          letter-spacing: 0.01em;
          cursor: pointer;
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
      </style>
      <div class="pill" title="Click to hide">
        <span class="dot"></span>
        <span class="label">Work.ink Bypass</span>
        <span class="text">starting…</span>
      </div>
    `;

    badgeDot = root.querySelector('.dot');
    badgeText = root.querySelector('.text');
    root.querySelector('.pill').addEventListener('click', () => badge.remove());

    (document.body || document.documentElement).appendChild(badge);
  }

  function setStatus(text, tone) {
    ensureBadge();
    if (!badgeText) return;
    badgeText.textContent = text;
    badgeDot.className = 'dot' + (tone ? ' ' + tone : '');
  }

  function whenDomReady(fn) {
    if (document.readyState === 'loading') {
      document.addEventListener('DOMContentLoaded', fn, { once: true });
    } else {
      fn();
    }
  }

  /* ------------------------------------------------------------------ *
   *  duf decoder
   *  work.ink hides the real destination in a "duf" query param:
   *  base64 of the URL, reversed.
   * ------------------------------------------------------------------ */
  function decodeDuf(url) {
    try {
      const parsed = new URL(url, location.href);
      const duf = parsed.searchParams.get('duf');
      if (!duf) return url;

      let b64 = duf.split('').reverse().join('').replace(/-/g, '+').replace(/_/g, '/');
      while (b64.length % 4) b64 += '=';
      const decoded = atob(b64);
      if (/^https?:\/\//i.test(decoded)) return decoded;
    } catch (err) {
      log('duf decode failed', err);
    }
    return url;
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
  const state = {
    socials: [],
    monetizations: [],
    bypassed: false,
    destination: null,
  };

  const MONETIZATION_TYPES = [
    'readArticles',
    'readArticles2',
    'browserExtension',
    'operaGX',
    'norton',
    'externalArticles',
    'pdfeditor',
    'betterdeals',
  ];

  function detectMonetizations(payload) {
    const script = String((payload && payload.monetizationScript) || '');
    const found = MONETIZATION_TYPES.filter((type) => script.includes(type));
    // "readArticles2" contains "readArticles" — keep only the specific one
    if (found.includes('readArticles2')) {
      const i = found.indexOf('readArticles');
      if (i !== -1) found.splice(i, 1);
    }
    return found;
  }

  function wsSend(ws, type, payload) {
    try {
      ws.send(JSON.stringify({ type, payload }));
      log('->', type, payload);
    } catch (err) {
      log('send failed', type, err);
    }
  }

  function onLinkInfo(payload) {
    if (!payload || typeof payload !== 'object') return;
    state.socials = Array.isArray(payload.socials) ? payload.socials : [];
    state.monetizations = detectMonetizations(payload);
    log('link info', state.socials.length, 'socials,', state.monetizations.join(', ') || 'no monetization');
    setStatus('Link loaded', 'busy');
  }

  function onCaptchaPassed(ws) {
    if (state.bypassed) return;
    state.bypassed = true;
    setStatus('Skipping steps…', 'busy');

    let delay = 0;

    if (CONFIG.skipSocials) {
      state.socials.forEach((social) => {
        const url = social && social.url;
        if (!url) return;
        setTimeout(() => wsSend(ws, 'c_social_started', { url }), delay);
        delay += CONFIG.socialDelay;
      });
    }

    if (CONFIG.skipMonetization) {
      delay += CONFIG.monetizationDelay;
      state.monetizations.forEach((type) => {
        setTimeout(() => runMonetization(ws, type), delay);
        delay += CONFIG.monetizationDelay;
      });
    }
  }

  function runMonetization(ws, type) {
    const send = (payload) => wsSend(ws, 'c_monetization', { type, payload });

    switch (type) {
      case 'readArticles':
        send({ event: 'start' });
        setTimeout(() => send({ event: 'closeClicked' }), 600);
        break;

      case 'readArticles2':
        send({ event: 'read' });
        break;

      case 'browserExtension':
        send({ event: 'start' });
        break;

      case 'operaGX':
        send({ event: 'start' });
        send({ event: 'installClicked' });
        fetch('/_api/v2/affiliate/operaGX', { method: 'GET', mode: 'no-cors' }).catch(() => {});
        setTimeout(() => {
          fetch('https://work.ink/_api/v2/callback/operaGX', {
            method: 'POST',
            mode: 'no-cors',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ noteligible: true }),
          }).catch(() => {});
        }, 5000);
        break;

      case 'norton':
      case 'externalArticles':
        send({ event: 'start' });
        send({ event: 'installClicked' });
        break;

      case 'pdfeditor':
      case 'betterdeals':
        send({ event: 'installed' });
        break;

      default:
        send({ event: 'start' });
        break;
    }
  }

  function onMonetization(ws, payload) {
    if (!payload || typeof payload !== 'object') return;
    const data = payload.payload || {};
    if (payload.type === 'browserExtension' && data.token) {
      wsSend(ws, 'c_monetization', {
        type: 'browserExtension',
        payload: { event: 'confirm', token: data.token },
      });
    }
  }

  function onDestination(payload) {
    const raw = payload && payload.url;
    if (!raw) return;

    state.destination = raw;
    const target = decodeDuf(raw);
    log('destination', target);

    try {
      const count = (parseInt(localStorage.getItem('wi-bypass-count') || '0', 10) || 0) + 1;
      localStorage.setItem('wi-bypass-count', String(count));
    } catch (err) {}

    setStatus('Done — going to destination', 'ok');
    try {
      location.href = target;
    } catch (err) {
      location.assign(target);
    }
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
      if (destinationClicked) return;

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
    installWebSocketHook();
    installPopupBlocker();
    installPaywallHider();
    installAutoClicker();
    whenDomReady(() => setStatus('Waiting for link…', 'busy'));
  } else if (IS_PASS_PAGE) {
    handlePassPage();
  } else if (IS_CLICK_PAGE) {
    handleClickPage();
  } else {
    whenDomReady(handleDirectPage);
  }
})();
