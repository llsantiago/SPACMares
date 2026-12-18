/* =========================================================================
   SPAC — ShareEngine (Database Share via Compressed URL Link & .spac.json)
   Zero-backend sharing for Activities (OS) & Coastal Monitoring (Beaches/Plans/History)
   ========================================================================= */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.ShareEngine = factory();
  }
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  var SHARE_HASH_PREFIX = '#import=';
  var SAFE_URL_MAX_LEN = 6000;

  function utf8ToBytes(str) {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(str);
    }
    var utf8 = unescape(encodeURIComponent(str));
    var out = new Uint8Array(utf8.length);
    for (var i = 0; i < utf8.length; i++) out[i] = utf8.charCodeAt(i);
    return out;
  }

  function bytesToUtf8(bytes) {
    if (typeof TextDecoder !== 'undefined') {
      return new TextDecoder('utf-8').decode(bytes);
    }
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return decodeURIComponent(escape(bin));
  }

  function bytesToBase64Url(bytes) {
    var b64;
    if (typeof Buffer !== 'undefined' && typeof btoa === 'undefined') {
      b64 = Buffer.from(bytes).toString('base64');
    } else {
      var bin = '';
      var chunk = 0x8000;
      for (var i = 0; i < bytes.length; i += chunk) {
        bin += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
      }
      b64 = btoa(bin);
    }
    return b64.replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }

  function base64UrlToBytes(b64url) {
    var b64 = String(b64url || '').replace(/-/g, '+').replace(/_/g, '/');
    while (b64.length % 4) b64 += '=';
    if (typeof Buffer !== 'undefined' && typeof atob === 'undefined') {
      return new Uint8Array(Buffer.from(b64, 'base64'));
    }
    var bin = atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function concatUint8(chunks) {
    var total = 0;
    for (var i = 0; i < chunks.length; i++) total += chunks[i].length;
    var out = new Uint8Array(total);
    var off = 0;
    for (var j = 0; j < chunks.length; j++) {
      out.set(chunks[j], off);
      off += chunks[j].length;
    }
    return out;
  }

  function readStreamAll(stream) {
    var reader = stream.getReader();
    var chunks = [];
    function pump() {
      return reader.read().then(function (res) {
        if (res.done) return concatUint8(chunks);
        chunks.push(res.value instanceof Uint8Array ? res.value : new Uint8Array(res.value));
        return pump();
      });
    }
    return pump();
  }

  function compressDeflateRaw(bytes) {
    if (typeof CompressionStream !== 'undefined') {
      try {
        var cs = new CompressionStream('deflate-raw');
        var writer = cs.writable.getWriter();
        writer.write(bytes);
        writer.close();
        return readStreamAll(cs.readable);
      } catch (e) {
        return Promise.resolve(null);
      }
    }
    if (typeof require === 'function') {
      try {
        var zlib = require('zlib');
        return Promise.resolve(new Uint8Array(zlib.deflateRawSync(Buffer.from(bytes))));
      } catch (e2) {
        return Promise.resolve(null);
      }
    }
    return Promise.resolve(null);
  }

  function decompressDeflateRaw(bytes) {
    if (typeof DecompressionStream !== 'undefined') {
      var ds = new DecompressionStream('deflate-raw');
      var writer = ds.writable.getWriter();
      writer.write(bytes);
      writer.close();
      return readStreamAll(ds.readable);
    }
    if (typeof require === 'function') {
      var zlib = require('zlib');
      return Promise.resolve(new Uint8Array(zlib.inflateRawSync(Buffer.from(bytes))));
    }
    return Promise.reject(new Error('Navegador sem suporte a descompressão deflate-raw.'));
  }

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function buildSharePayload(opts) {
    opts = opts || {};
    var payload = {
      v: 1,
      app: 'SPAC',
      exportedAt: opts.exportedAt || new Date().toISOString(),
      note: opts.note ? String(opts.note).trim() : ''
    };
    if (Array.isArray(opts.activities)) {
      payload.activities = deepClone(opts.activities);
    }
    if (opts.monitoring && typeof opts.monitoring === 'object') {
      payload.monitoring = {
        beaches: Array.isArray(opts.monitoring.beaches) ? deepClone(opts.monitoring.beaches) : [],
        plans: Array.isArray(opts.monitoring.plans) ? deepClone(opts.monitoring.plans) : [],
        history: Array.isArray(opts.monitoring.history) ? deepClone(opts.monitoring.history) : []
      };
    }
    return payload;
  }

  function normalizeIncomingJson(parsed) {
    if (!parsed || typeof parsed !== 'object') {
      throw new Error('Formato de dados inválido.');
    }
    // Legacy array of activities
    if (Array.isArray(parsed)) {
      return buildSharePayload({ activities: parsed, note: 'Backup de atividades (JSON)' });
    }
    var hasAct = Array.isArray(parsed.activities);
    var hasMon = Boolean(parsed.monitoring && typeof parsed.monitoring === 'object');
    if (!hasAct && !hasMon) {
      throw new Error('Pacote não contém atividades nem dados de monitoramento.');
    }
    return {
      v: parsed.v || 1,
      app: parsed.app || 'SPAC',
      exportedAt: parsed.exportedAt || '',
      note: parsed.note ? String(parsed.note).trim() : '',
      activities: hasAct ? deepClone(parsed.activities) : undefined,
      monitoring: hasMon ? {
        beaches: Array.isArray(parsed.monitoring.beaches) ? deepClone(parsed.monitoring.beaches) : [],
        plans: Array.isArray(parsed.monitoring.plans) ? deepClone(parsed.monitoring.plans) : [],
        history: Array.isArray(parsed.monitoring.history) ? deepClone(parsed.monitoring.history) : []
      } : undefined
    };
  }

  function encodePayloadToToken(payload) {
    var norm = normalizeIncomingJson(payload);
    var jsonStr = JSON.stringify(norm);
    var rawBytes = utf8ToBytes(jsonStr);
    return compressDeflateRaw(rawBytes).then(function (compressed) {
      if (compressed && compressed.length < rawBytes.length) {
        var zToken = 'z1.' + bytesToBase64Url(compressed);
        return {
          token: zToken,
          compressed: true,
          rawBytes: rawBytes.length,
          encodedBytes: compressed.length,
          tokenLen: zToken.length
        };
      }
      var uToken = 'u1.' + bytesToBase64Url(rawBytes);
      return {
        token: uToken,
        compressed: false,
        rawBytes: rawBytes.length,
        encodedBytes: rawBytes.length,
        tokenLen: uToken.length
      };
    });
  }

  function decodeTokenToPayload(token) {
    var clean = String(token || '').trim();
    if (!clean) return Promise.reject(new Error('Link de compartilhamento vazio.'));
    if (clean.indexOf(SHARE_HASH_PREFIX) === 0) {
      clean = clean.slice(SHARE_HASH_PREFIX.length);
    }
    if (clean.indexOf('z1.') === 0) {
      try {
        var zBytes = base64UrlToBytes(clean.slice(3));
        return decompressDeflateRaw(zBytes).then(function (raw) {
          var parsed = JSON.parse(bytesToUtf8(raw));
          return normalizeIncomingJson(parsed);
        });
      } catch (e) {
        return Promise.reject(new Error('Link corrompido ou incompleto.'));
      }
    }
    if (clean.indexOf('u1.') === 0) {
      try {
        var uBytes = base64UrlToBytes(clean.slice(3));
        var parsedU = JSON.parse(bytesToUtf8(uBytes));
        return Promise.resolve(normalizeIncomingJson(parsedU));
      } catch (e2) {
        return Promise.reject(new Error('Link corrompido ou incompleto.'));
      }
    }
    return Promise.reject(new Error('Versão de link de compartilhamento não reconhecida.'));
  }

  function buildShareUrl(baseHref, token) {
    var base = String(baseHref || '').split('#')[0];
    return base + SHARE_HASH_PREFIX + token;
  }

  function extractImportTokenFromHash(hashStr) {
    var h = String(hashStr || '');
    if (h.indexOf(SHARE_HASH_PREFIX) === 0) {
      return h.slice(SHARE_HASH_PREFIX.length).trim() || null;
    }
    return null;
  }

  function summarizePayload(payload) {
    var p = normalizeIncomingJson(payload);
    var acts = Array.isArray(p.activities) ? p.activities : [];
    var mon = p.monitoring || null;
    var beaches = mon && Array.isArray(mon.beaches) ? mon.beaches : [];
    var plans = mon && Array.isArray(mon.plans) ? mon.plans : [];
    var history = mon && Array.isArray(mon.history) ? mon.history : [];

    var previewActivities = acts.slice(0, 6).map(function (a) {
      return (a.date || '') + ' • ' + (a.title || 'Sem título');
    });
    var previewBeaches = beaches.slice(0, 6).map(function (b) {
      return b.name || 'Praia sem nome';
    });

    return {
      note: p.note || '',
      exportedAt: p.exportedAt || '',
      hasActivities: Array.isArray(p.activities),
      hasMonitoring: Boolean(mon),
      activitiesCount: acts.length,
      beachesCount: beaches.length,
      plansCount: plans.length,
      historyCount: history.length,
      totalItems: acts.length + beaches.length + plans.length + history.length,
      previewActivities: previewActivities,
      previewBeaches: previewBeaches
    };
  }

  function mergeById(existingList, incomingList) {
    var out = deepClone(Array.isArray(existingList) ? existingList : []);
    var idxById = {};
    for (var i = 0; i < out.length; i++) {
      if (out[i] && out[i].id) idxById[out[i].id] = i;
    }
    var added = 0;
    var updated = 0;
    var inc = Array.isArray(incomingList) ? incomingList : [];
    for (var j = 0; j < inc.length; j++) {
      var item = deepClone(inc[j]);
      if (!item || typeof item !== 'object') continue;
      if (item.id && idxById[item.id] !== undefined) {
        out[idxById[item.id]] = item;
        updated++;
      } else {
        if (!item.id) item.id = 'imp_' + Date.now() + '_' + j;
        idxById[item.id] = out.length;
        out.push(item);
        added++;
      }
    }
    return { list: out, added: added, updated: updated };
  }

  function recomputePlanLastExecutions(plans, history) {
    var maxByPlan = {};
    for (var i = 0; i < history.length; i++) {
      var h = history[i];
      if (!h || !h.planId || !h.date) continue;
      if (!maxByPlan[h.planId] || h.date > maxByPlan[h.planId]) {
        maxByPlan[h.planId] = h.date;
      }
    }
    for (var j = 0; j < plans.length; j++) {
      var pl = plans[j];
      if (maxByPlan[pl.id] && (!pl.lastExecutionDate || maxByPlan[pl.id] > pl.lastExecutionDate)) {
        pl.lastExecutionDate = maxByPlan[pl.id];
      }
    }
  }

  function applyImportData(currentState, incomingPayload, mode) {
    var imp = normalizeIncomingJson(incomingPayload);
    var strategy = mode === 'replace' ? 'replace' : 'merge';
    var curActs = Array.isArray(currentState && currentState.activities) ? currentState.activities : [];
    var curMon = (currentState && currentState.monitoring) ? currentState.monitoring : { beaches: [], plans: [], history: [] };

    var nextActs = deepClone(curActs);
    var nextMon = {
      beaches: deepClone(Array.isArray(curMon.beaches) ? curMon.beaches : []),
      plans: deepClone(Array.isArray(curMon.plans) ? curMon.plans : []),
      history: deepClone(Array.isArray(curMon.history) ? curMon.history : [])
    };
    var stats = {
      mode: strategy,
      activitiesAdded: 0,
      activitiesUpdated: 0,
      beachesAdded: 0,
      beachesUpdated: 0,
      plansAdded: 0,
      plansUpdated: 0,
      historyAdded: 0,
      historyUpdated: 0
    };

    if (Array.isArray(imp.activities)) {
      if (strategy === 'replace') {
        nextActs = deepClone(imp.activities);
        stats.activitiesAdded = nextActs.length;
      } else {
        var mAct = mergeById(curActs, imp.activities);
        nextActs = mAct.list;
        stats.activitiesAdded = mAct.added;
        stats.activitiesUpdated = mAct.updated;
      }
    }

    if (imp.monitoring) {
      if (strategy === 'replace') {
        nextMon = {
          beaches: deepClone(imp.monitoring.beaches || []),
          plans: deepClone(imp.monitoring.plans || []),
          history: deepClone(imp.monitoring.history || [])
        };
        stats.beachesAdded = nextMon.beaches.length;
        stats.plansAdded = nextMon.plans.length;
        stats.historyAdded = nextMon.history.length;
      } else {
        var mB = mergeById(curMon.beaches, imp.monitoring.beaches);
        var mP = mergeById(curMon.plans, imp.monitoring.plans);
        var mH = mergeById(curMon.history, imp.monitoring.history);
        nextMon = { beaches: mB.list, plans: mP.list, history: mH.list };
        stats.beachesAdded = mB.added;
        stats.beachesUpdated = mB.updated;
        stats.plansAdded = mP.added;
        stats.plansUpdated = mP.updated;
        stats.historyAdded = mH.added;
        stats.historyUpdated = mH.updated;
      }
      recomputePlanLastExecutions(nextMon.plans, nextMon.history);
    }

    return {
      activities: nextActs,
      monitoring: nextMon,
      stats: stats
    };
  }

  return {
    SHARE_HASH_PREFIX: SHARE_HASH_PREFIX,
    SAFE_URL_MAX_LEN: SAFE_URL_MAX_LEN,
    buildSharePayload: buildSharePayload,
    normalizeIncomingJson: normalizeIncomingJson,
    encodePayloadToToken: encodePayloadToToken,
    decodeTokenToPayload: decodeTokenToPayload,
    buildShareUrl: buildShareUrl,
    extractImportTokenFromHash: extractImportTokenFromHash,
    summarizePayload: summarizePayload,
    applyImportData: applyImportData
  };
});
