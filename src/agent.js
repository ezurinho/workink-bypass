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
