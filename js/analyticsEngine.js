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

  return {
    COMPASS_16: COMPASS_16,
    WAVE_BINS: WAVE_BINS,
    WIND_BINS: WIND_BINS,
    HS_MATRIX_BINS: HS_MATRIX_BINS,
    TP_MATRIX_BINS: TP_MATRIX_BINS,
    OPERABILITY_PRESETS: OPERABILITY_PRESETS,
    calcStats: calcStats,
    filterPeriodDays: filterPeriodDays,
    computeSummaryStats: computeSummaryStats,
    computeRoseData: computeRoseData,
    computeHsTpMatrix: computeHsTpMatrix,
    detectExtremeEvents: detectExtremeEvents,
    computeOperability: computeOperability,
    computePortsQuickComparison: computePortsQuickComparison
  };
}));
