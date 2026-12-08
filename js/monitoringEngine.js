(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./tideEngine'));
  } else {
    root.MonitoringEngine = factory(root.TideEngine);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (TE) {
  'use strict';

  var PERIODICITIES = [
    { id: 'semanal', label: 'Semanal (7 dias)', days: 7 },
    { id: 'quinzenal', label: 'Quinzenal (15 dias)', days: 15 },
    { id: 'mensal', label: 'Mensal (30 dias)', days: 30 },
    { id: 'bimestral', label: 'Bimestral (60 dias)', days: 60 },
    { id: 'trimestral', label: 'Trimestral (90 dias)', days: 90 },
    { id: 'semestral', label: 'Semestral (180 dias)', days: 180 },
    { id: 'custom', label: 'Personalizada (N dias)', days: 30 }
  ];

  function getPeriodicityDays(periodicityId, customDays) {
    if (periodicityId === 'custom') {
      var n = parseInt(customDays, 10);
      return (!isNaN(n) && n >= 1) ? n : 30;
    }
    for (var i = 0; i < PERIODICITIES.length; i++) {
      if (PERIODICITIES[i].id === periodicityId) return PERIODICITIES[i].days;
    }
    return 30;
  }

  function getPeriodicityLabel(periodicityId, customDays) {
    if (periodicityId === 'custom') {
      return 'A cada ' + getPeriodicityDays('custom', customDays) + ' dias';
    }
    for (var i = 0; i < PERIODICITIES.length; i++) {
      if (PERIODICITIES[i].id === periodicityId) return PERIODICITIES[i].label;
    }
    return 'Mensal (30 dias)';
  }

  function computeNextDueDate(plan, minDate, maxDate) {
    var interval = getPeriodicityDays(plan.periodicity, plan.customDays);
    if (plan.lastExecutionDate) {
      return TE.addDays(plan.lastExecutionDate, interval, minDate, maxDate);
    }
    return plan.startDate || minDate || '2026-01-01';
  }

  function evaluatePlanStatus(plan, refDate, minDate, maxDate) {
    var nextDueDate = computeNextDueDate(plan, minDate, maxDate);
    var refIdx = TE.dateToDayIndex(refDate);
    var dueIdx = TE.dateToDayIndex(nextDueDate);
    var daysUntilDue = dueIdx - refIdx;

    var status = 'em_dia';
    var statusLabel = 'Em dia';
    if (daysUntilDue < 0) {
      status = 'atrasado';
      statusLabel = 'Atrasado (' + Math.abs(daysUntilDue) + 'd)';
    } else if (daysUntilDue <= 7) {
      status = 'vence_em_breve';
      statusLabel = daysUntilDue === 0 ? 'Vence hoje' : ('Vence em ' + daysUntilDue + 'd');
    }

    return {
      nextDueDate: nextDueDate,
      daysUntilDue: daysUntilDue,
      intervalDays: getPeriodicityDays(plan.periodicity, plan.customDays),
      status: status,
      statusLabel: statusLabel
    };
  }

  function findSuggestedWindowForPlan(plan, beach, portIndex, refDate, minDate, maxDate) {
    if (!portIndex || !beach) return null;
    var evalSt = evaluatePlanStatus(plan, refDate, minDate, maxDate);
    var preset = TE.getPresetById(plan.presetId || 'topografia_praia');
    var criteria = preset ? preset.defaultCriteria : { condition: 'below', maxHeight: 0.7, daylightOnly: true };
    var durationMin = parseInt(plan.durationMin, 10) || (preset ? preset.defaultDurationMin : 120);

    // Search window: if overdue, search from refDate..refDate+14; else search around nextDueDate (-5..+12)
    var searchStart = evalSt.daysUntilDue < 0
      ? refDate
      : TE.addDays(evalSt.nextDueDate, -5, refDate, maxDate);
    if (searchStart < refDate) searchStart = refDate;
    var searchEnd = TE.addDays(searchStart, 18, minDate, maxDate);

    var winsRes = TE.findOperationalWindows(portIndex, searchStart, searchEnd, criteria, {
      minDurationMin: Math.min(durationMin, 90)
    });
    var wins = Array.isArray(winsRes) ? winsRes : (winsRes && Array.isArray(winsRes.windows) ? winsRes.windows : []);

    if (!wins || !wins.length) return null;

    var prefRegime = plan.regimePreference || 'any';
    var filtered = wins;
    if (prefRegime !== 'any') {
      var byRegime = wins.filter(function (w) { return w.regime === prefRegime; });
      if (byRegime.length) filtered = byRegime;
    }

    // Pick closest window to nextDueDate (or earliest if overdue) with good duration
    var dueIdx = TE.dateToDayIndex(evalSt.nextDueDate);
    filtered.sort(function (a, b) {
      var da = Math.abs(TE.dateToDayIndex(a.date) - dueIdx);
      var db = Math.abs(TE.dateToDayIndex(b.date) - dueIdx);
      if (da !== db) return da - db;
      return b.durationMin - a.durationMin;
    });

    var bestWin = filtered[0];
    var sub = TE.pickSubSlotInWindow(portIndex, bestWin, criteria, durationMin, 'best');
    return {
      date: bestWin.date,
      weekday: bestWin.weekday,
      startTime: sub.startTime,
      endTime: sub.endTime,
      regime: bestWin.regime,
      minHeight: bestWin.minHeight,
      maxHeight: bestWin.maxHeight,
      durationMin: durationMin
    };
  }

  function buildMonitoringSummary(beaches, plans, history, portIndices, refDate, minDate, maxDate) {
    var beachMap = {};
    for (var i = 0; i < beaches.length; i++) {
      beachMap[beaches[i].id] = beaches[i];
    }

    var schedule = [];
    var emDia = 0;
    var venceEmBreve = 0;
    var atrasado = 0;

    for (var j = 0; j < plans.length; j++) {
      var pl = plans[j];
      var beach = beachMap[pl.beachId];
      if (!beach) continue;
      var pIdx = portIndices[beach.portId];
      var st = evaluatePlanStatus(pl, refDate, minDate, maxDate);
      var suggested = findSuggestedWindowForPlan(pl, beach, pIdx, refDate, minDate, maxDate);
      var execCount = (history || []).filter(function (h) { return h.planId === pl.id; }).length;

      if (st.status === 'atrasado') atrasado++;
      else if (st.status === 'vence_em_breve') venceEmBreve++;
      else emDia++;

      schedule.push({
        plan: pl,
        beach: beach,
        status: st.status,
        statusLabel: st.statusLabel,
        nextDueDate: st.nextDueDate,
        daysUntilDue: st.daysUntilDue,
        intervalDays: st.intervalDays,
        suggestedWindow: suggested,
        execCount: execCount
      });
    }

    schedule.sort(function (a, b) {
      return a.daysUntilDue - b.daysUntilDue;
    });

    var byBeach = beaches.map(function (b) {
      var bPlans = schedule.filter(function (s) { return s.beach.id === b.id; });
      var bHistory = (history || []).filter(function (h) { return h.beachId === b.id; })
        .sort(function (a, c) { return c.date < a.date ? -1 : (c.date > a.date ? 1 : 0); });
      return {
        beach: b,
        plans: bPlans,
        history: bHistory
      };
    });

    return {
      kpis: {
        totalBeaches: beaches.length,
        totalPlans: schedule.length,
        emDia: emDia,
        venceEmBreve: venceEmBreve,
        atrasado: atrasado,
        totalCampaignsDone: (history || []).length
      },
      byBeach: byBeach,
      schedule: schedule,
      overdueOrSoonCount: atrasado + venceEmBreve
    };
  }

  return {
    PERIODICITIES: PERIODICITIES,
    getPeriodicityDays: getPeriodicityDays,
    getPeriodicityLabel: getPeriodicityLabel,
    computeNextDueDate: computeNextDueDate,
    evaluatePlanStatus: evaluatePlanStatus,
    findSuggestedWindowForPlan: findSuggestedWindowForPlan,
    buildMonitoringSummary: buildMonitoringSummary
  };
}));
