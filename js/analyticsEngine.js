(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./tideEngine.js'));
  } else {
    root.AnalyticsEngine = factory(root.TideEngine);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (TideEngine) {
  'use strict';

  var COMPASS_16 = [
    'N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE',
    'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'
  ];

  var WAVE_BINS = [
    { label: '< 1,0 m', min: 0, max: 1.0, color: '#38bdf8' },
    { label: '1,0 – 1,5 m', min: 1.0, max: 1.5, color: '#0284c7' },
    { label: '1,5 – 2,0 m', min: 1.5, max: 2.0, color: '#f59e0b' },
    { label: '2,0 – 2,5 m', min: 2.0, max: 2.5, color: '#ea580c' },
    { label: '> 2,5 m', min: 2.5, max: Infinity, color: '#dc2626' }
  ];

  var WIND_BINS = [
    { label: '< 15 km/h', min: 0, max: 15, color: '#34d399' },
    { label: '15 – 25 km/h', min: 15, max: 25, color: '#10b981' },
    { label: '25 – 35 km/h', min: 25, max: 35, color: '#f59e0b' },
    { label: '35 – 45 km/h', min: 35, max: 45, color: '#ea580c' },
    { label: '> 45 km/h', min: 45, max: Infinity, color: '#dc2626' }
  ];

  var HS_MATRIX_BINS = [
    { label: '0,0 – 0,5 m', min: 0, max: 0.5 },
    { label: '0,5 – 1,0 m', min: 0.5, max: 1.0 },
    { label: '1,0 – 1,5 m', min: 1.0, max: 1.5 },
    { label: '1,5 – 2,0 m', min: 1.5, max: 2.0 },
    { label: '2,0 – 2,5 m', min: 2.0, max: 2.5 },
    { label: '2,5 – 3,0 m', min: 2.5, max: 3.0 },
    { label: '> 3,0 m', min: 3.0, max: Infinity }
  ];

  var TP_MATRIX_BINS = [
    { label: '< 6s', min: 0, max: 6 },
    { label: '6–8s', min: 6, max: 8 },
    { label: '8–10s', min: 8, max: 10 },
    { label: '10–12s', min: 10, max: 12 },
    { label: '12–14s', min: 12, max: 14 },
    { label: '14–16s', min: 14, max: 16 },
    { label: '> 16s', min: 16, max: Infinity }
  ];

  var OPERABILITY_PRESETS = [
    {
      id: 'batimetria',
      name: 'Batimetria / Sondagem',
      maxHs: 1.5,
      maxWind: 30,
      tideCond: 'above',
      tideLimit: 1.8,
      daylightOnly: true
    },
    {
      id: 'drone_rtk',
      name: 'Drone / Levantamento RTK',
      maxHs: 2.0,
      maxWind: 28,
      tideCond: 'below',
      tideLimit: 0.8,
      daylightOnly: true
    },
    {
      id: 'mergulho',
      name: 'Mergulho Técnico',
      maxHs: 1.2,
      maxWind: 25,
      tideCond: 'any',
      tideLimit: null,
      daylightOnly: true
    },
    {
      id: 'embarcacao',
      name: 'Trânsito de Embarcação / Balsa',
      maxHs: 2.0,
      maxWind: 38,
      tideCond: 'above',
      tideLimit: 2.0,
      daylightOnly: false
    },
    {
      id: 'livre',
      name: 'Personalizado (Livre)',
      maxHs: 1.8,
      maxWind: 32,
      tideCond: 'any',
      tideLimit: null,
      daylightOnly: true
    }
  ];

  function percentile(sortedArr, p) {
    if (!sortedArr || !sortedArr.length) return null;
    if (sortedArr.length === 1) return sortedArr[0];
    var pos = (sortedArr.length - 1) * (p / 100);
    var lo = Math.floor(pos);
    var hi = Math.min(lo + 1, sortedArr.length - 1);
    return sortedArr[lo] + (sortedArr[hi] - sortedArr[lo]) * (pos - lo);
  }

  function calcStats(values) {
    var clean = values.filter(function (v) { return typeof v === 'number' && !isNaN(v); });
    if (!clean.length) {
      return { count: 0, min: null, mean: null, p50: null, p90: null, p95: null, max: null };
    }
    var sorted = clean.slice().sort(function (a, b) { return a - b; });
    var sum = 0;
    for (var i = 0; i < sorted.length; i++) sum += sorted[i];
    return {
      count: sorted.length,
      min: sorted[0],
      mean: sum / sorted.length,
      p50: percentile(sorted, 50),
      p90: percentile(sorted, 90),
      p95: percentile(sorted, 95),
      max: sorted[sorted.length - 1]
    };
  }

  function filterPeriodDays(portTideIndex, portMeteo, opts) {
    var o = opts || {};
    var startDate = o.startDate || '2026-01-01';
    var endDate = o.endDate || '2026-12-31';
    var sourceFilter = o.sourceFilter || 'all';
    var meteoDays = (portMeteo && portMeteo.days) || {};
    var tideDays = (portTideIndex && portTideIndex.daysMap) || {};

    var dates = Object.keys(meteoDays).filter(function (d) {
      if (d < startDate || d > endDate) return false;
      if (sourceFilter === 'cptec_only') {
        var src = (meteoDays[d].waveSource || '');
        return src.indexOf('CPTEC/INPE') !== -1;
      }
      return true;
    }).sort();

    return dates.map(function (d) {
      return {
        date: d,
        monthKey: d.slice(0, 7),
        tideDay: tideDays[d] || null,
        meteoDay: meteoDays[d],
        slots: meteoDays[d].slots || []
      };
    });
  }

  function computeSummaryStats(records) {
    var hsAll = [];
    var tpAll = [];
    var windAll = [];
    var rangeAll = [];
    var rainSum = 0;
    var rainCount = 0;
    var byMonthMap = {};

    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      var md = r.meteoDay;
      var td = r.tideDay;
      var mk = r.monthKey;

      if (!byMonthMap[mk]) {
        byMonthMap[mk] = { monthKey: mk, days: 0, hs: [], tp: [], wind: [], range: [], rainSum: 0, rainCount: 0 };
      }
      var bm = byMonthMap[mk];
      bm.days++;

      if (td && typeof td.range === 'number') {
        rangeAll.push(td.range);
        bm.range.push(td.range);
      }
      if (md && typeof md.rainMm === 'number') {
        rainSum += md.rainMm;
        rainCount++;
        bm.rainSum += md.rainMm;
        bm.rainCount++;
      }

      for (var j = 0; j < r.slots.length; j++) {
        var s = r.slots[j];
        if (typeof s.hs === 'number') { hsAll.push(s.hs); bm.hs.push(s.hs); }
        if (typeof s.tp === 'number') { tpAll.push(s.tp); bm.tp.push(s.tp); }
        if (typeof s.wind === 'number') { windAll.push(s.wind); bm.wind.push(s.wind); }
      }
    }

    var byMonth = Object.keys(byMonthMap).sort().map(function (mk) {
      var bm = byMonthMap[mk];
      return {
        monthKey: mk,
        days: bm.days,
        hs: calcStats(bm.hs),
        tp: calcStats(bm.tp),
        wind: calcStats(bm.wind),
        tideRange: calcStats(bm.range),
        rainTotal: bm.rainCount > 0 ? Number(bm.rainSum.toFixed(1)) : null
      };
    });

    return {
      totalDays: records.length,
      hs: calcStats(hsAll),
      tp: calcStats(tpAll),
      wind: calcStats(windAll),
      tideRange: calcStats(rangeAll),
      rainTotal: rainCount > 0 ? Number(rainSum.toFixed(1)) : null,
      byMonth: byMonth
    };
  }

  function findBinIdx(val, bins) {
    for (var i = 0; i < bins.length; i++) {
      if (val >= bins[i].min && val < bins[i].max) return i;
    }
    return bins.length - 1;
  }

  function computeRoseData(records, type) {
    var isWave = type === 'wave';
    var binsMeta = isWave ? WAVE_BINS : WIND_BINS;
    var counts = {};
    for (var i = 0; i < COMPASS_16.length; i++) {
      counts[COMPASS_16[i]] = binsMeta.map(function () { return 0; });
    }

    var total = 0;
    for (var r = 0; r < records.length; r++) {
      var slots = records[r].slots;
      for (var s = 0; s < slots.length; s++) {
        var sl = slots[s];
        var val = isWave ? sl.hs : sl.wind;
        var dir = isWave ? sl.waveDir : sl.windDir;
        if (typeof val !== 'number' || !dir || !counts[dir]) continue;
        var bIdx = findBinIdx(val, binsMeta);
        counts[dir][bIdx]++;
        total++;
      }
    }

    var maxSectorPct = 0;
    var sectors = COMPASS_16.map(function (dir) {
      var arr = counts[dir];
      var secCount = 0;
      for (var b = 0; b < arr.length; b++) secCount += arr[b];
      var totalPct = total > 0 ? (secCount / total) * 100 : 0;
      if (totalPct > maxSectorPct) maxSectorPct = totalPct;
      return {
        dir: dir,
        count: secCount,
        totalPct: totalPct,
        binsPct: arr.map(function (c) { return total > 0 ? (c / total) * 100 : 0; })
      };
    });

    return {
      type: type,
      totalSamples: total,
      maxSectorPct: maxSectorPct,
      binsMeta: binsMeta,
      sectors: sectors
    };
  }

  function computeHsTpMatrix(records) {
    var counts = HS_MATRIX_BINS.map(function () {
      return TP_MATRIX_BINS.map(function () { return 0; });
    });
    var total = 0;

    for (var i = 0; i < records.length; i++) {
      var slots = records[i].slots;
      for (var j = 0; j < slots.length; j++) {
        var s = slots[j];
        if (typeof s.hs !== 'number' || typeof s.tp !== 'number') continue;
        var rIdx = findBinIdx(s.hs, HS_MATRIX_BINS);
        var cIdx = findBinIdx(s.tp, TP_MATRIX_BINS);
        counts[rIdx][cIdx]++;
        total++;
      }
    }

    var maxPct = 0;
    var pcts = counts.map(function (row) {
      return row.map(function (c) {
        var pct = total > 0 ? (c / total) * 100 : 0;
        if (pct > maxPct) maxPct = pct;
        return pct;
      });
    });

    return {
      totalSamples: total,
      hsBins: HS_MATRIX_BINS,
      tpBins: TP_MATRIX_BINS,
      counts: counts,
      pcts: pcts,
      maxPct: maxPct
    };
  }

  function detectExtremeEvents(records, thresholds) {
    var th = thresholds || {};
    var hsMin = typeof th.hsMin === 'number' && !isNaN(th.hsMin) ? th.hsMin : 2.0;
    var tideMode = th.tideMode || 'sizigia'; // 'sizigia' | 'above_p75' | 'any'

    var events = [];
    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      var md = r.meteoDay;
      var td = r.tideDay;
      if (!md || typeof md.hsMax !== 'number' || md.hsMax < hsMin) continue;

      var isSizigia = td && td.regime === 'sizigia';
      if (tideMode === 'sizigia' && !isSizigia) continue;

      var riskLevel = 'moderado';
      if (md.hsMax >= hsMin + 0.5 && isSizigia) riskLevel = 'critico';
      else if (md.hsMax >= hsMin + 0.3 || isSizigia) riskLevel = 'alto';

      events.push({
        date: r.date,
        weekday: td ? td.weekday : '',
        hsMax: md.hsMax,
        tpMean: md.tpMean,
        waveDirDom: md.waveDirDom || '-',
        windMax: md.windMax,
        tideMax: td ? td.max : null,
        tideRange: td ? td.range : null,
        regime: td ? td.regime : '-',
        waveSource: md.waveSource || '',
        riskLevel: riskLevel
      });
    }

    events.sort(function (a, b) {
      if (b.hsMax !== a.hsMax) return b.hsMax - a.hsMax;
      return (b.tideMax || 0) - (a.tideMax || 0);
    });
    return events;
  }

  function computeOperability(records, portTideIndex, limits) {
    var TE = TideEngine || globalThis.TideEngine;
    var lim = limits || {};
    var maxHs = typeof lim.maxHs === 'number' && !isNaN(lim.maxHs) ? lim.maxHs : 1.5;
    var maxWind = typeof lim.maxWind === 'number' && !isNaN(lim.maxWind) ? lim.maxWind : 30;
    var tideCond = lim.tideCond || 'any';
    var tideLimit = typeof lim.tideLimit === 'number' && !isNaN(lim.tideLimit) ? lim.tideLimit : null;
    var daylightOnly = Boolean(lim.daylightOnly);

    var totalSlots = 0;
    var okSlots = 0;
    var failWave = 0;
    var failWind = 0;
    var failTide = 0;
    var byMonthMap = {};

    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      var mk = r.monthKey;
      if (!byMonthMap[mk]) {
        byMonthMap[mk] = { monthKey: mk, total: 0, ok: 0, failWave: 0, failWind: 0, failTide: 0 };
      }
      var bm = byMonthMap[mk];
      var baseAbs = portTideIndex ? TE.dateToDayIndex(r.date) * 1440 : 0;

      for (var j = 0; j < r.slots.length; j++) {
        var s = r.slots[j];
        var minOfDay = TE.timeToMinutes(s.time);
        if (daylightOnly && (minOfDay < TE.DAYLIGHT_START_MIN || minOfDay > TE.DAYLIGHT_END_MIN)) {
          continue;
        }
        if (typeof s.hs !== 'number' && typeof s.wind !== 'number') continue;

        totalSlots++;
        bm.total++;

        var wFail = typeof s.hs === 'number' && s.hs > maxHs;
        var vFail = typeof s.wind === 'number' && s.wind > maxWind;
        var tFail = false;
        if (portTideIndex && tideCond !== 'any' && tideLimit !== null) {
          var tH = TE.interpolateAt(portTideIndex, baseAbs + minOfDay).height;
          if (tideCond === 'below' && tH > tideLimit) tFail = true;
          if (tideCond === 'above' && tH < tideLimit) tFail = true;
        }

        if (wFail) { failWave++; bm.failWave++; }
        if (vFail) { failWind++; bm.failWind++; }
        if (tFail) { failTide++; bm.failTide++; }

        if (!wFail && !vFail && !tFail) {
          okSlots++;
          bm.ok++;
        }
      }
    }

    var byMonth = Object.keys(byMonthMap).sort().map(function (mk) {
      var bm = byMonthMap[mk];
      var opPct = bm.total > 0 ? (bm.ok / bm.total) * 100 : 0;
      return {
        monthKey: mk,
        totalSlots: bm.total,
        okSlots: bm.ok,
        operabilityPct: opPct,
        downtimePct: 100 - opPct,
        failWavePct: bm.total > 0 ? (bm.failWave / bm.total) * 100 : 0,
        failWindPct: bm.total > 0 ? (bm.failWind / bm.total) * 100 : 0,
        failTidePct: bm.total > 0 ? (bm.failTide / bm.total) * 100 : 0
      };
    });

    var overallOp = totalSlots > 0 ? (okSlots / totalSlots) * 100 : 0;
    return {
      totalSlots: totalSlots,
      okSlots: okSlots,
      operabilityPct: overallOp,
      downtimePct: 100 - overallOp,
      failWavePct: totalSlots > 0 ? (failWave / totalSlots) * 100 : 0,
      failWindPct: totalSlots > 0 ? (failWind / totalSlots) * 100 : 0,
      failTidePct: totalSlots > 0 ? (failTide / totalSlots) * 100 : 0,
      byMonth: byMonth
    };
  }

  function computePortsQuickComparison(portIndices, meteoByPort, opts, extremeThresholds) {
    var ids = Object.keys(portIndices);
    return ids.map(function (pid) {
      var pIdx = portIndices[pid];
      var mPort = meteoByPort[pid];
      var recs = filterPeriodDays(pIdx, mPort, opts);
      var stats = computeSummaryStats(recs);
      var ext = detectExtremeEvents(recs, extremeThresholds);
      return {
        portId: pid,
        shortName: pIdx.port.shortName,
        state: pIdx.port.state,
        days: stats.totalDays,
        hsMean: stats.hs.mean,
        hsP90: stats.hs.p90,
        hsMax: stats.hs.max,
        tpMean: stats.tp.mean,
        windMax: stats.wind.max,
        tideRangeMax: stats.tideRange.max,
        extremeCount: ext.length
      };
    });
  }

  var EXTREME_TYPES = [
    { id: 'ressaca', label: 'Ressaca / Agitação', shortLabel: 'Ressaca', color: '#dc2626' },
    { id: 'swell', label: 'Swell (Longo Período)', shortLabel: 'Swell', color: '#7c3aed' },
    { id: 'vento', label: 'Ventos Fortes / Rajadas', shortLabel: 'Vento', color: '#d97706' },
    { id: 'chuva', label: 'Chuva Intensa', shortLabel: 'Chuva', color: '#0284c7' },
    { id: 'mare', label: 'Maré Extrema (PM)', shortLabel: 'Maré', color: '#0d9488' }
  ];

  var DEFAULT_EXTREME_TIDE_BY_PORT = {
    areia_branca: 3.60,
    natal: 2.55,
    recife: 2.53
  };

  var DEFAULT_EXTREME_THRESHOLDS_BY_PORT = {
    areia_branca: { hsMin: 2.15, tpMin: 13.5, windMin: 46, gustMin: 61, rainMin: 25, tideMin: 3.60 },
    natal: { hsMin: 2.15, tpMin: 13.5, windMin: 30, gustMin: 62, rainMin: 30, tideMin: 2.55 },
    recife: { hsMin: 2.40, tpMin: 14.5, windMin: 23, gustMin: 54, rainMin: 30, tideMin: 2.53 }
  };

  function dateDiffDays(d1, d2) {
    var a = d1.split('-');
    var b = d2.split('-');
    var t1 = Date.UTC(parseInt(a[0], 10), parseInt(a[1], 10) - 1, parseInt(a[2], 10));
    var t2 = Date.UTC(parseInt(b[0], 10), parseInt(b[1], 10) - 1, parseInt(b[2], 10));
    return Math.round((t2 - t1) / 86400000);
  }

  function analyzeMultiHazardExtremes(records, opts) {
    var o = opts || {};
    var hsMin = typeof o.hsMin === 'number' && !isNaN(o.hsMin) ? o.hsMin : 2.0;
    var tpMin = typeof o.tpMin === 'number' && !isNaN(o.tpMin) ? o.tpMin : 12.0;
    var windMin = typeof o.windMin === 'number' && !isNaN(o.windMin) ? o.windMin : 35;
    var gustMin = typeof o.gustMin === 'number' && !isNaN(o.gustMin) ? o.gustMin : 50;
    var rainMin = typeof o.rainMin === 'number' && !isNaN(o.rainMin) ? o.rainMin : 25;
    var tideMin = typeof o.tideMin === 'number' && !isNaN(o.tideMin) ? o.tideMin : 2.4;
    var typeFilter = o.typeFilter || 'all';
    var severityFilter = o.severityFilter || 'all';
    var refDate = o.refDate || null;

    var sevRank = { moderado: 1, alto: 2, critico: 3 };
    var days = [];
    var monthMap = {};
    var countsByType = { ressaca: 0, swell: 0, vento: 0, chuva: 0, mare: 0 };

    for (var i = 0; i < records.length; i++) {
      var r = records[i];
      var mKey = r.date.slice(0, 7);
      if (!monthMap[mKey]) {
        monthMap[mKey] = {
          monthKey: mKey,
          totalDays: 0,
          critico: 0,
          alto: 0,
          moderado: 0,
          byType: { ressaca: 0, swell: 0, vento: 0, chuva: 0, mare: 0 }
        };
      }

      var md = r.meteoDay;
      var td = r.tideDay;
      var hsMax = md && typeof md.hsMax === 'number' ? md.hsMax : null;
      var tpMean = md && typeof md.tpMean === 'number' ? md.tpMean : null;
      var windMax = md && typeof md.windMax === 'number' ? md.windMax : null;
      var gustMax = md && typeof md.gustMax === 'number' ? md.gustMax : null;
      var rainMm = md && typeof md.rainMm === 'number' ? md.rainMm : null;
      var tideMax = td && typeof td.max === 'number' ? td.max : null;
      var isSizigia = Boolean(td && td.regime === 'sizigia');

      var hazards = [];
      if (hsMax !== null && hsMax >= hsMin) hazards.push('ressaca');
      if (tpMean !== null && tpMean >= tpMin) hazards.push('swell');
      if ((windMax !== null && windMax >= windMin) || (gustMax !== null && gustMax >= gustMin)) hazards.push('vento');
      if (rainMm !== null && rainMm >= rainMin) hazards.push('chuva');
      if (tideMax !== null && tideMax >= tideMin) hazards.push('mare');

      if (!hazards.length) continue;

      var severity = 'moderado';
      if (
        (hazards.indexOf('ressaca') !== -1 && (hsMax >= hsMin + 0.35 || hazards.indexOf('mare') !== -1)) ||
        hazards.length >= 3 ||
        (rainMm !== null && rainMm >= 60)
      ) {
        severity = 'critico';
      } else if (
        hazards.length >= 2 ||
        (hazards.indexOf('ressaca') !== -1 && isSizigia) ||
        (rainMm !== null && rainMm >= 40) ||
        (gustMax !== null && gustMax >= gustMin + 5)
      ) {
        severity = 'alto';
      }

      if (typeFilter !== 'all' && hazards.indexOf(typeFilter) === -1) continue;
      if (severityFilter !== 'all' && severity !== severityFilter) continue;

      var item = {
        date: r.date,
        weekday: td ? td.weekday : '',
        hazards: hazards,
        severity: severity,
        hsMax: hsMax,
        tpMean: tpMean,
        waveDirDom: md && md.waveDirDom ? md.waveDirDom : '-',
        windMax: windMax,
        gustMax: gustMax,
        rainMm: rainMm,
        tideMax: tideMax,
        tideRange: td ? td.range : null,
        regime: td ? td.regime : '-',
        waveSource: md && md.waveSource ? md.waveSource : ''
      };
      days.push(item);

      monthMap[mKey].totalDays += 1;
      monthMap[mKey][severity] += 1;
      for (var h = 0; h < hazards.length; h++) {
        countsByType[hazards[h]] += 1;
        monthMap[mKey].byType[hazards[h]] += 1;
      }
    }

    // Group consecutive extreme days into episodes
    days.sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); });
    var episodes = [];
    var cur = null;
    for (var d = 0; d < days.length; d++) {
      var ev = days[d];
      if (!cur || dateDiffDays(cur.endDate, ev.date) > 1) {
        cur = {
          id: episodes.length + 1,
          startDate: ev.date,
          endDate: ev.date,
          durationDays: 1,
          peakDate: ev.date,
          maxSeverity: ev.severity,
          hazardsMap: {},
          hazards: [],
          hsPeak: ev.hsMax,
          tpPeak: ev.tpMean,
          windPeak: ev.windMax,
          gustPeak: ev.gustMax,
          rainTotal: ev.rainMm || 0,
          tidePeak: ev.tideMax,
          days: [ev]
        };
        for (var k = 0; k < ev.hazards.length; k++) cur.hazardsMap[ev.hazards[k]] = true;
        episodes.push(cur);
      } else {
        cur.endDate = ev.date;
        cur.durationDays += 1;
        cur.days.push(ev);
        if (sevRank[ev.severity] > sevRank[cur.maxSeverity]) {
          cur.maxSeverity = ev.severity;
          cur.peakDate = ev.date;
        }
        if (ev.hsMax !== null && (cur.hsPeak === null || ev.hsMax > cur.hsPeak)) {
          cur.hsPeak = ev.hsMax;
          if (sevRank[ev.severity] >= sevRank[cur.maxSeverity]) cur.peakDate = ev.date;
        }
        if (ev.tpMean !== null && (cur.tpPeak === null || ev.tpMean > cur.tpPeak)) cur.tpPeak = ev.tpMean;
        if (ev.windMax !== null && (cur.windPeak === null || ev.windMax > cur.windPeak)) cur.windPeak = ev.windMax;
        if (ev.gustMax !== null && (cur.gustPeak === null || ev.gustMax > cur.gustPeak)) cur.gustPeak = ev.gustMax;
        cur.rainTotal += (ev.rainMm || 0);
        if (ev.tideMax !== null && (cur.tidePeak === null || ev.tideMax > cur.tidePeak)) cur.tidePeak = ev.tideMax;
        for (var k2 = 0; k2 < ev.hazards.length; k2++) cur.hazardsMap[ev.hazards[k2]] = true;
      }
    }
    for (var epIdx = 0; epIdx < episodes.length; epIdx++) {
      var ep = episodes[epIdx];
      ep.hazards = EXTREME_TYPES.map(function (t) { return t.id; }).filter(function (id) { return ep.hazardsMap[id]; });
      delete ep.hazardsMap;
    }

    // Sort episodes by severity desc, then duration desc, then most recent
    var episodesSorted = episodes.slice().sort(function (a, b) {
      if (sevRank[b.maxSeverity] !== sevRank[a.maxSeverity]) return sevRank[b.maxSeverity] - sevRank[a.maxSeverity];
      if (b.durationDays !== a.durationDays) return b.durationDays - a.durationDays;
      return b.startDate < a.startDate ? -1 : 1;
    });

    // Upcoming 6-day alerts from refDate
    var upcomingAlerts = [];
    if (refDate) {
      for (var u = 0; u < days.length; u++) {
        var diff = dateDiffDays(refDate, days[u].date);
        if (diff >= 0 && diff <= 6) {
          upcomingAlerts.push(days[u]);
        }
      }
    }

    // Sort days for table: severity desc, then date desc
    var daysRanked = days.slice().sort(function (a, b) {
      if (sevRank[b.severity] !== sevRank[a.severity]) return sevRank[b.severity] - sevRank[a.severity];
      return b.date < a.date ? -1 : (b.date > a.date ? 1 : 0);
    });

    var byMonth = Object.keys(monthMap).sort().map(function (k) { return monthMap[k]; });
    var criticoDays = 0;
    var altoDays = 0;
    var moderadoDays = 0;
    var peakHs = null;
    var peakWind = null;
    var peakTide = null;
    for (var s = 0; s < days.length; s++) {
      if (days[s].severity === 'critico') criticoDays++;
      else if (days[s].severity === 'alto') altoDays++;
      else moderadoDays++;
      if (days[s].hsMax !== null && (peakHs === null || days[s].hsMax > peakHs)) peakHs = days[s].hsMax;
      if (days[s].windMax !== null && (peakWind === null || days[s].windMax > peakWind)) peakWind = days[s].windMax;
      if (days[s].tideMax !== null && (peakTide === null || days[s].tideMax > peakTide)) peakTide = days[s].tideMax;
    }
    var maxEpisodeDuration = episodes.reduce(function (m, e) { return e.durationDays > m ? e.durationDays : m; }, 0);

    return {
      days: daysRanked,
      episodes: episodesSorted,
      byMonth: byMonth,
      upcomingAlerts: upcomingAlerts,
      summary: {
        totalDays: days.length,
        totalEpisodes: episodes.length,
        criticoDays: criticoDays,
        altoDays: altoDays,
        moderadoDays: moderadoDays,
        countsByType: countsByType,
        peakHs: peakHs,
        peakWind: peakWind,
        peakTide: peakTide,
        maxEpisodeDuration: maxEpisodeDuration
      }
    };
  }

  return {
    COMPASS_16: COMPASS_16,
    WAVE_BINS: WAVE_BINS,
    WIND_BINS: WIND_BINS,
    HS_MATRIX_BINS: HS_MATRIX_BINS,
    TP_MATRIX_BINS: TP_MATRIX_BINS,
    OPERABILITY_PRESETS: OPERABILITY_PRESETS,
    EXTREME_TYPES: EXTREME_TYPES,
    DEFAULT_EXTREME_TIDE_BY_PORT: DEFAULT_EXTREME_TIDE_BY_PORT,
    DEFAULT_EXTREME_THRESHOLDS_BY_PORT: DEFAULT_EXTREME_THRESHOLDS_BY_PORT,
    calcStats: calcStats,
    filterPeriodDays: filterPeriodDays,
    computeSummaryStats: computeSummaryStats,
    computeRoseData: computeRoseData,
    computeHsTpMatrix: computeHsTpMatrix,
    detectExtremeEvents: detectExtremeEvents,
    analyzeMultiHazardExtremes: analyzeMultiHazardExtremes,
    computeOperability: computeOperability,
    computePortsQuickComparison: computePortsQuickComparison
  };
}));
