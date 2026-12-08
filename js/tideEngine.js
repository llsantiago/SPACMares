(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory();
  } else {
    root.TideEngine = factory();
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  var MONTH_DAYS = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
  var MONTH_NAMES_PT = [
    'Janeiro', 'Fevereiro', 'Março', 'Abril', 'Maio', 'Junho',
    'Julho', 'Agosto', 'Setembro', 'Outubro', 'Novembro', 'Dezembro'
  ];
  var WEEKDAYS_PT = ['DOM', 'SEG', 'TER', 'QUA', 'QUI', 'SEX', 'SÁB'];

  var DAYLIGHT_START_MIN = 5 * 60 + 30; // 05:30
  var DAYLIGHT_END_MIN = 17 * 60 + 30;  // 17:30

  function isLeapYear(year) {
    return (year % 4 === 0 && year % 100 !== 0) || (year % 400 === 0);
  }

  function daysInMonth(year, month1Based) {
    if (month1Based === 2 && isLeapYear(year)) return 29;
    return MONTH_DAYS[month1Based - 1];
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function parseDateParts(dateStr) {
    var parts = String(dateStr).split('-');
    return {
      year: parseInt(parts[0], 10),
      month: parseInt(parts[1], 10),
      day: parseInt(parts[2], 10)
    };
  }

  function dateToDayIndex(dateStr) {
    var p = parseDateParts(dateStr);
    var idx = 0;
    for (var y = 2000; y < p.year; y++) {
      idx += isLeapYear(y) ? 366 : 365;
    }
    for (var m = 1; m < p.month; m++) {
      idx += daysInMonth(p.year, m);
    }
    return idx + (p.day - 1);
  }

  function dayIndexToDate(dayIndex) {
    var rem = dayIndex;
    var y = 2000;
    while (true) {
      var diy = isLeapYear(y) ? 366 : 365;
      if (rem < diy) break;
      rem -= diy;
      y++;
    }
    for (var m = 1; m <= 12; m++) {
      var dim = daysInMonth(y, m);
      if (rem < dim) {
        return y + '-' + pad2(m) + '-' + pad2(rem + 1);
      }
      rem -= dim;
    }
    return y + '-12-31';
  }

  function addDays(dateStr, delta, minDate, maxDate) {
    var idx = dateToDayIndex(dateStr) + delta;
    if (minDate) {
      var minIdx = dateToDayIndex(minDate);
      if (idx < minIdx) idx = minIdx;
    }
    if (maxDate) {
      var maxIdx = dateToDayIndex(maxDate);
      if (idx > maxIdx) idx = maxIdx;
    }
    return dayIndexToDate(idx);
  }

  function formatDateBr(dateStr) {
    var p = parseDateParts(dateStr);
    return pad2(p.day) + '/' + pad2(p.month) + '/' + p.year;
  }

  function getWeekdayPt(dateStr) {
    var p = parseDateParts(dateStr);
    // Zeller / Sakamoto algorithm (no Date timezone pitfalls)
    var y = p.year;
    var m = p.month;
    var d = p.day;
    var t = [0, 3, 2, 5, 0, 3, 5, 1, 4, 6, 2, 4];
    if (m < 3) y -= 1;
    var dow = (y + Math.floor(y / 4) - Math.floor(y / 100) + Math.floor(y / 400) + t[m - 1] + d) % 7;
    return WEEKDAYS_PT[dow];
  }

  function timeToMinutes(timeStr) {
    if (!timeStr) return 0;
    var parts = String(timeStr).split(':');
    var h = parseInt(parts[0], 10) || 0;
    var m = parseInt(parts[1], 10) || 0;
    return h * 60 + m;
  }

  function minutesToTime(min) {
    var clamped = Math.max(0, Math.min(1440, Math.round(min)));
    if (clamped === 1440) return '24:00';
    var h = Math.floor(clamped / 60);
    var m = clamped % 60;
    return pad2(h) + ':' + pad2(m);
  }

  function formatDuration(min) {
    var total = Math.max(0, Math.round(min));
    var h = Math.floor(total / 60);
    var m = total % 60;
    if (h === 0) return m + ' min';
    if (m === 0) return h + 'h';
    return h + 'h' + pad2(m);
  }

  var ACTIVITY_PRESETS = [
    {
      id: 'topografia_praia',
      name: 'Levantamento Topográfico de Praia / Intertidal',
      category: 'Topografia',
      color: '#0284c7',
      defaultDurationMin: 180,
      description: 'Exige maré baixa exposta para caminhamento GNSS/RTK na faixa entre-marés.',
      defaultCriteria: {
        condition: 'below',
        maxHeight: 0.60,
        minHeight: null,
        slackWindowMin: 45,
        trend: 'any',
        daylightOnly: true,
        safetyMargin: 0.15
      },
      defaultChecklist: [
        'Conferir carga e calibração do receptor GNSS/RTK e base fixa',
        'Validar RN (Referência de Nível) local na cota DHN',
        'Verificar previsão de vento e agitação marítima',
        'Confirmar EPIs e colete para equipe em zona intertidal'
      ]
    },
    {
      id: 'batimetria',
      name: 'Batimetria / Sondagem em Águas Rasas',
      category: 'Hidrografia',
      color: '#2563eb',
      defaultDurationMin: 240,
      description: 'Exige lâmina d’água mínima segura para navegação da embarcação e operação do ecobatímetro.',
      defaultCriteria: {
        condition: 'above',
        maxHeight: null,
        minHeight: 1.80,
        slackWindowMin: 45,
        trend: 'any',
        daylightOnly: true,
        safetyMargin: 0.15
      },
      defaultChecklist: [
        'Calibrar ecobatímetro (Bar Check) antes de iniciar linhas',
        'Sincronizar estação marégrafa ou referência DHN para redução',
        'Conferir calado da embarcação e profundidade mínima da área',
        'Checar rádio VHF, coletes e plano de navegação'
      ]
    },
    {
      id: 'inspecao_estrutural',
      name: 'Inspeção de Píer / Enrocamento / Cais',
      category: 'Estruturas',
      color: '#d97706',
      defaultDurationMin: 150,
      description: 'Janela de baixamar para inspeção visual de estacas, blocos de coroamento e talude de enrocamento.',
      defaultCriteria: {
        condition: 'below',
        maxHeight: 0.80,
        minHeight: null,
        slackWindowMin: 45,
        trend: 'any',
        daylightOnly: true,
        safetyMargin: 0.15
      },
      defaultChecklist: [
        'Preparar câmera/drone e trena laser para registro de patologias',
        'Inspecionar zona de variação de maré e armadura exposta',
        'Verificar calçado antiderrapante para acesso sobre rochas/concreto',
        'Registrar cota instantânea da maré no início e fim'
      ]
    },
    {
      id: 'mergulho_tecnico',
      name: 'Mergulho Técnico / Inspeção Subaquática',
      category: 'Subaquática',
      color: '#7c3aed',
      defaultDurationMin: 90,
      description: 'Requer proximidade ao estofo de maré (PM ou BM) para minimizar correntes de maré.',
      defaultCriteria: {
        condition: 'slack',
        maxHeight: null,
        minHeight: null,
        slackWindowMin: 45,
        trend: 'slack',
        daylightOnly: true,
        safetyMargin: 0.15
      },
      defaultChecklist: [
        'Briefing de segurança, tempo de fundo e rota de emergência',
        'Confirmar bandeira Alfa içada e vigia de superfície ativo',
        'Checar correnteza superficial antes da entrada dos mergulhadores',
        'Testar comunicação subaquática e cilindros reservas'
      ]
    },
    {
      id: 'acesso_embarcacao',
      name: 'Trânsito / Atracação de Embarcação ou Balsa',
      category: 'Operações Marítimas',
      color: '#0d9488',
      defaultDurationMin: 120,
      description: 'Necessita profundidade mínima de canal e berço de atracação, operando 24h.',
      defaultCriteria: {
        condition: 'above',
        maxHeight: null,
        minHeight: 2.00,
        slackWindowMin: 45,
        trend: 'any',
        daylightOnly: false,
        safetyMargin: 0.15
      },
      defaultChecklist: [
        'Confirmar calado carregado + UKC (folga abaixo da quilha)',
        'Alinhar prático, rebocadores e equipe de amarração no cais',
        'Verificar balizamento noturno caso operação ultrapasse 17:30',
        'Monitorar boletim de maré e vento em tempo real'
      ]
    },
    {
      id: 'concretagem_mare',
      name: 'Concretagem / Manutenção em Zona de Maré',
      category: 'Obras Costeiras',
      color: '#dc2626',
      defaultDurationMin: 240,
      description: 'Frente de obra em cota baixa exigindo janela seca contínua durante lançamento e pega inicial.',
      defaultCriteria: {
        condition: 'below',
        maxHeight: 0.70,
        minHeight: null,
        slackWindowMin: 45,
        trend: 'any',
        daylightOnly: true,
        safetyMargin: 0.15
      },
      defaultChecklist: [
        'Conferir fôrmas, escoramento e armadura limpos antes da baixamar',
        'Garantir aditivo acelerador/anti-washout pronto no traço',
        'Planejar retirada de ferramentas antes do reponto da enchente',
        'Proteger concreto recém-lançado contra ação de ondas'
      ]
    },
    {
      id: 'coleta_ambiental',
      name: 'Coleta Ambiental / Sedimentos / Bentos',
      category: 'Meio Ambiente',
      color: '#16a34a',
      defaultDurationMin: 120,
      description: 'Amostragem em planície de maré ou banco arenoso exposto em baixamar acentuada.',
      defaultCriteria: {
        condition: 'below',
        maxHeight: 0.50,
        minHeight: null,
        slackWindowMin: 45,
        trend: 'any',
        daylightOnly: true,
        safetyMargin: 0.15
      },
      defaultChecklist: [
        'Etiquetar frascos, testemunhadores e caixas térmicas previamente',
        'Georreferenciar cada ponto de coleta com hora UTC-03',
        'Conferir autorização ambiental e protocolo de cadeia de custódia',
        'Verificar retorno seguro antes da elevação da maré'
      ]
    },
    {
      id: 'personalizada',
      name: 'Atividade Personalizada',
      category: 'Personalizada',
      color: '#475569',
      defaultDurationMin: 120,
      description: 'Defina manualmente faixa de altura, tendência da maré, estofo e restrição solar.',
      defaultCriteria: {
        condition: 'between',
        maxHeight: 1.50,
        minHeight: 0.40,
        slackWindowMin: 45,
        trend: 'any',
        daylightOnly: true,
        safetyMargin: 0.15
      },
      defaultChecklist: [
        'Confirmar critérios de maré com o responsável técnico'
      ]
    }
  ];

  function getPresetById(presetId) {
    for (var i = 0; i < ACTIVITY_PRESETS.length; i++) {
      if (ACTIVITY_PRESETS[i].id === presetId) return ACTIVITY_PRESETS[i];
    }
    return ACTIVITY_PRESETS[ACTIVITY_PRESETS.length - 1];
  }

  function buildPortIndex(port) {
    var events = [];
    var dates = Object.keys(port.days).sort();
    for (var i = 0; i < dates.length; i++) {
      var d = dates[i];
      var dayObj = port.days[d];
      var dayIdx = dateToDayIndex(d);
      for (var j = 0; j < dayObj.events.length; j++) {
        var ev = dayObj.events[j];
        events.push({
          date: d,
          dayIndex: dayIdx,
          time: ev.time,
          minutes: ev.minutes,
          absMin: dayIdx * 1440 + ev.minutes,
          height: ev.height,
          type: ev.type
        });
      }
    }
    events.sort(function (a, b) {
      return a.absMin - b.absMin;
    });
    return {
      port: port,
      daysMap: port.days,
      events: events,
      firstAbsMin: events.length ? events[0].absMin : 0,
      lastAbsMin: events.length ? events[events.length - 1].absMin : 0
    };
  }

  function buildAllPortIndices(tideData) {
    var map = {};
    var ports = (tideData && tideData.ports) || [];
    for (var i = 0; i < ports.length; i++) {
      map[ports[i].id] = buildPortIndex(ports[i]);
    }
    return map;
  }

  function interpolateAt(portIndex, absMin) {
    var events = portIndex.events;
    if (!events || events.length === 0) {
      return { height: 0, rateMph: 0, phase: 'Indefinida', nearestExtremum: null, distToExtremumMin: 999 };
    }
    if (absMin <= events[0].absMin) {
      return {
        height: events[0].height,
        rateMph: 0,
        phase: 'Estofo ' + events[0].type,
        nearestExtremum: events[0],
        distToExtremumMin: Math.abs(events[0].absMin - absMin)
      };
    }
    var last = events[events.length - 1];
    if (absMin >= last.absMin) {
      return {
        height: last.height,
        rateMph: 0,
        phase: 'Estofo ' + last.type,
        nearestExtremum: last,
        distToExtremumMin: Math.abs(absMin - last.absMin)
      };
    }

    // Binary search for largest i with events[i].absMin <= absMin
    var lo = 0;
    var hi = events.length - 1;
    while (lo + 1 < hi) {
      var mid = (lo + hi) >> 1;
      if (events[mid].absMin <= absMin) {
        lo = mid;
      } else {
        hi = mid;
      }
    }

    var e0 = events[lo];
    var e1 = events[lo + 1];
    var dtMin = e1.absMin - e0.absMin;
    var u = dtMin > 0 ? (absMin - e0.absMin) / dtMin : 0;
    var h0 = e0.height;
    var h1 = e1.height;

    var height = (h0 + h1) / 2 + ((h0 - h1) / 2) * Math.cos(Math.PI * u);
    var dtHours = dtMin / 60;
    var rateMph = dtHours > 0 ? -(Math.PI * (h0 - h1)) / (2 * dtHours) * Math.sin(Math.PI * u) : 0;

    var d0 = absMin - e0.absMin;
    var d1 = e1.absMin - absMin;
    var nearest = d0 <= d1 ? e0 : e1;
    var distMin = Math.min(d0, d1);

    var phase;
    if (distMin <= 30) {
      phase = 'Estofo ' + nearest.type;
    } else if (rateMph >= 0) {
      phase = 'Enchente';
    } else {
      phase = 'Vazante';
    }

    return {
      height: height,
      rateMph: rateMph,
      phase: phase,
      nearestExtremum: nearest,
      distToExtremumMin: distMin
    };
  }

  function getDayCurve(portIndex, dateStr, stepMin) {
    var step = stepMin || 10;
    var dayIdx = dateToDayIndex(dateStr);
    var baseAbs = dayIdx * 1440;
    var pts = [];
    for (var m = 0; m <= 1440; m += step) {
      var res = interpolateAt(portIndex, baseAbs + m);
      pts.push({
        min: m,
        time: minutesToTime(m),
        height: res.height,
        rateMph: res.rateMph,
        phase: res.phase,
        distToExtremumMin: res.distToExtremumMin
      });
    }
    return pts;
  }

  function normalizeCriteria(raw) {
    var c = raw || {};
    var margin = typeof c.safetyMargin === 'number' && !isNaN(c.safetyMargin) ? Math.max(0, c.safetyMargin) : 0.15;
    return {
      condition: c.condition || 'any',
      maxHeight: c.maxHeight !== null && c.maxHeight !== undefined && c.maxHeight !== '' ? Number(c.maxHeight) : null,
      minHeight: c.minHeight !== null && c.minHeight !== undefined && c.minHeight !== '' ? Number(c.minHeight) : null,
      slackWindowMin: c.slackWindowMin !== null && c.slackWindowMin !== undefined && c.slackWindowMin !== '' ? Number(c.slackWindowMin) : 45,
      trend: c.trend || 'any',
      daylightOnly: Boolean(c.daylightOnly),
      safetyMargin: margin
    };
  }

  function checkSample(sample, criteria, dayMin, useSafetyMargin) {
    var margin = useSafetyMargin ? criteria.safetyMargin : 0;
    var slackMargin = useSafetyMargin ? Math.min(15, Math.round(margin * 60 + 1)) : 0;
    if (useSafetyMargin && criteria.safetyMargin === 0) slackMargin = 0;
    // Padrao de margem no estofo: 10 min quando safetyMargin > 0
    if (useSafetyMargin && criteria.safetyMargin > 0) {
      slackMargin = 10;
    }

    var daylightOk = !criteria.daylightOnly || (dayMin >= DAYLIGHT_START_MIN && dayMin <= DAYLIGHT_END_MIN);

    var trendOk = true;
    var trendLabel = '';
    if (criteria.trend === 'rising') {
      trendOk = sample.rateMph > 0.02;
      if (!trendOk) trendLabel = 'maré fora da enchente';
    } else if (criteria.trend === 'falling') {
      trendOk = sample.rateMph < -0.02;
      if (!trendOk) trendLabel = 'maré fora da vazante';
    } else if (criteria.trend === 'slack') {
      var limSlackTrend = Math.max(5, criteria.slackWindowMin - slackMargin);
      trendOk = sample.distToExtremumMin <= limSlackTrend;
      if (!trendOk) trendLabel = 'fora do estofo (±' + criteria.slackWindowMin + ' min)';
    }

    var heightOk = true;
    var heightMargin = 99; // folga em metros (ou normalizada)
    var heightReason = '';

    var cond = criteria.condition;
    if (cond === 'below' && criteria.maxHeight !== null) {
      var effMax = criteria.maxHeight - margin;
      heightMargin = criteria.maxHeight - sample.height;
      heightOk = sample.height <= effMax + 1e-9;
      if (!heightOk) {
        heightReason = 'altura ' + sample.height.toFixed(2) + ' m > ' + criteria.maxHeight.toFixed(2) + ' m';
      }
    } else if (cond === 'above' && criteria.minHeight !== null) {
      var effMin = criteria.minHeight + margin;
      heightMargin = sample.height - criteria.minHeight;
      heightOk = sample.height >= effMin - 1e-9;
      if (!heightOk) {
        heightReason = 'altura ' + sample.height.toFixed(2) + ' m < ' + criteria.minHeight.toFixed(2) + ' m';
      }
    } else if (cond === 'between') {
      var okLo = true;
      var okHi = true;
      var mLo = 99;
      var mHi = 99;
      if (criteria.minHeight !== null) {
        mLo = sample.height - criteria.minHeight;
        okLo = sample.height >= (criteria.minHeight + margin) - 1e-9;
      }
      if (criteria.maxHeight !== null) {
        mHi = criteria.maxHeight - sample.height;
        okHi = sample.height <= (criteria.maxHeight - margin) + 1e-9;
      }
      heightMargin = Math.min(mLo, mHi);
      heightOk = okLo && okHi;
      if (!heightOk) {
        heightReason = 'altura ' + sample.height.toFixed(2) + ' m fora de [' +
          (criteria.minHeight !== null ? criteria.minHeight.toFixed(2) : '-∞') + ', ' +
          (criteria.maxHeight !== null ? criteria.maxHeight.toFixed(2) : '+∞') + '] m';
      }
    } else if (cond === 'slack') {
      var effSlack = Math.max(5, criteria.slackWindowMin - slackMargin);
      heightOk = sample.distToExtremumMin <= effSlack;
      // Para estofo, folga normalizada em minutos (convertida visualmente ou em min)
      heightMargin = (criteria.slackWindowMin - sample.distToExtremumMin);
      if (!heightOk) {
        heightReason = 'distância ao estofo ' + Math.round(sample.distToExtremumMin) + ' min > ' + criteria.slackWindowMin + ' min';
      }
      // Se tambem houver limite de altura opcional junto ao estofo
      if (heightOk && criteria.maxHeight !== null && sample.height > (criteria.maxHeight - margin) + 1e-9) {
        heightOk = false;
        heightReason = 'altura no estofo ' + sample.height.toFixed(2) + ' m > ' + criteria.maxHeight.toFixed(2) + ' m';
      }
      if (heightOk && criteria.minHeight !== null && sample.height < (criteria.minHeight + margin) - 1e-9) {
        heightOk = false;
        heightReason = 'altura no estofo ' + sample.height.toFixed(2) + ' m < ' + criteria.minHeight.toFixed(2) + ' m';
      }
    }

    return {
      ok: daylightOk && trendOk && heightOk,
      daylightOk: daylightOk,
      trendOk: trendOk,
      heightOk: heightOk,
      heightMargin: heightMargin,
      reason: !daylightOk ? 'período noturno (fora de 05:30–17:30)' : (!heightOk ? heightReason : trendLabel)
    };
  }

  function evaluateActivity(activity, portIndex) {
    var criteria = normalizeCriteria(activity.criteria);
    var dayIdx = dateToDayIndex(activity.date);
    var baseAbs = dayIdx * 1440;
    var startMin = timeToMinutes(activity.startTime);
    var endMin = timeToMinutes(activity.endTime);
    if (endMin <= startMin) endMin = Math.min(1440, startMin + 30);

    var step = 5;
    var minH = Infinity;
    var maxH = -Infinity;
    var sumH = 0;
    var count = 0;
    var minMargin = Infinity;
    var strictFailCount = 0;
    var safeFailCount = 0;
    var firstViolationTime = null;
    var reasonSet = {};
    var reasons = [];

    for (var m = startMin; m <= endMin; m += step) {
      var sample = interpolateAt(portIndex, baseAbs + m);
      if (sample.height < minH) minH = sample.height;
      if (sample.height > maxH) maxH = sample.height;
      sumH += sample.height;
      count++;

      var strictCheck = checkSample(sample, criteria, m, false);
      var safeCheck = checkSample(sample, criteria, m, true);

      if (strictCheck.heightMargin < minMargin) {
        minMargin = strictCheck.heightMargin;
      }
      if (!strictCheck.ok) {
        strictFailCount++;
        if (!firstViolationTime) firstViolationTime = minutesToTime(m);
        if (strictCheck.reason && !reasonSet[strictCheck.reason]) {
          reasonSet[strictCheck.reason] = true;
          reasons.push(strictCheck.reason);
        }
      }
      if (!safeCheck.ok) {
        safeFailCount++;
      }
    }

    var status;
    var statusLabel;
    if (strictFailCount > 0) {
      status = 'conflict';
      statusLabel = 'Conflito';
    } else if (safeFailCount > 0) {
      status = 'warning';
      statusLabel = 'Atenção';
    } else {
      status = 'viable';
      statusLabel = 'Viável';
    }

    var violationMinutes = strictFailCount * step;
    if (violationMinutes > (endMin - startMin)) {
      violationMinutes = endMin - startMin;
    }

    var avgH = count > 0 ? sumH / count : 0;
    var summary = '';
    if (status === 'viable') {
      if (criteria.condition === 'slack') {
        summary = 'Janela centrada no estofo (maré ' + minH.toFixed(2) + '–' + maxH.toFixed(2) + ' m, folga de tempo >= 10 min).';
      } else if (minMargin < 90) {
        summary = 'Maré ' + minH.toFixed(2) + '–' + maxH.toFixed(2) + ' m atende ao critério com folga mínima de ' + minMargin.toFixed(2) + ' m.';
      } else {
        summary = 'Janela operacional integralmente atendida (' + minH.toFixed(2) + '–' + maxH.toFixed(2) + ' m).';
      }
    } else if (status === 'warning') {
      if (criteria.condition === 'slack') {
        summary = 'Dentro do estofo, porém próximo ao limite de ±' + criteria.slackWindowMin + ' min (margem < 10 min).';
      } else {
        summary = 'Atende ao limite, mas entra na margem de segurança de ' + criteria.safetyMargin.toFixed(2) + ' m (folga mín. ' + minMargin.toFixed(2) + ' m).';
      }
    } else {
      summary = 'Inviável às ' + firstViolationTime + ': ' + (reasons[0] || 'critério não atendido') + '.';
    }

    return {
      status: status,
      statusLabel: statusLabel,
      minHeight: count > 0 ? minH : 0,
      maxHeight: count > 0 ? maxH : 0,
      avgHeight: avgH,
      minMargin: minMargin === Infinity ? 0 : minMargin,
      violationMinutes: violationMinutes,
      firstViolationTime: firstViolationTime,
      reasons: reasons,
      summary: summary
    };
  }

  function findOperationalWindows(portIndex, startDate, endDate, rawCriteria, options) {
    var criteria = normalizeCriteria(rawCriteria);
    var opts = options || {};
    var minDurationMin = Math.max(15, Number(opts.minDurationMin) || 60);
    var step = 5;

    var startIdx = dateToDayIndex(startDate);
    var endIdx = dateToDayIndex(endDate);
    if (endIdx < startIdx) return [];

    var windows = [];

    for (var dIdx = startIdx; dIdx <= endIdx; dIdx++) {
      var dateStr = dayIndexToDate(dIdx);
      var dayInfo = portIndex.daysMap[dateStr];
      if (!dayInfo) continue;

      var baseAbs = dIdx * 1440;
      var inWin = false;
      var winStartMin = 0;
      var winMinH = Infinity;
      var winMaxH = -Infinity;
      var winMinMargin = Infinity;
      var winSafeAll = true;

      for (var m = 0; m <= 1445; m += step) {
        var isEndSentinel = (m > 1440);
        var strictOk = false;
        var safeOk = false;
        var sample = null;
        var strictCheck = null;

        if (!isEndSentinel) {
          sample = interpolateAt(portIndex, baseAbs + m);
          strictCheck = checkSample(sample, criteria, m, false);
          var safeCheck = checkSample(sample, criteria, m, true);
          strictOk = strictCheck.ok;
          safeOk = safeCheck.ok;
        }

        if (strictOk && !inWin) {
          inWin = true;
          winStartMin = m;
          winMinH = sample.height;
          winMaxH = sample.height;
          winMinMargin = strictCheck.heightMargin;
          winSafeAll = safeOk;
        } else if (strictOk && inWin) {
          if (sample.height < winMinH) winMinH = sample.height;
          if (sample.height > winMaxH) winMaxH = sample.height;
          if (strictCheck.heightMargin < winMinMargin) winMinMargin = strictCheck.heightMargin;
          if (!safeOk) winSafeAll = false;
        } else if (!strictOk && inWin) {
          var winEndMin = m - step;
          var dur = winEndMin - winStartMin;
          if (dur >= minDurationMin) {
            windows.push({
              date: dateStr,
              weekday: dayInfo.weekday,
              regime: dayInfo.regime,
              dayRange: dayInfo.range,
              startMin: winStartMin,
              endMin: winEndMin,
              startTime: minutesToTime(winStartMin),
              endTime: minutesToTime(winEndMin),
              durationMin: dur,
              minHeight: winMinH,
              maxHeight: winMaxH,
              minMargin: winMinMargin === Infinity ? 0 : winMinMargin,
              quality: winSafeAll ? 'ideal' : 'apertada'
            });
          }
          inWin = false;
        }
      }
    }

    return windows;
  }

  function suggestBestSlotForDay(portIndex, dateStr, rawCriteria, durationMin) {
    var dur = Math.max(15, Math.round(durationMin || 120));
    var criteria = normalizeCriteria(rawCriteria);
    var windows = findOperationalWindows(portIndex, dateStr, dateStr, criteria, { minDurationMin: dur });

    if (windows.length > 0) {
      // Escolhe a sub-janela de exatamente `dur` minutos com maior margem minima
      var dayIdx = dateToDayIndex(dateStr);
      var baseAbs = dayIdx * 1440;
      var bestSlot = null;

      for (var w = 0; w < windows.length; w++) {
        var win = windows[w];
        for (var s = win.startMin; s + dur <= win.endMin; s += 5) {
          var localMinMargin = Infinity;
          var localSafeAll = true;
          for (var t = s; t <= s + dur; t += 5) {
            var smp = interpolateAt(portIndex, baseAbs + t);
            var chkS = checkSample(smp, criteria, t, false);
            var chkM = checkSample(smp, criteria, t, true);
            if (chkS.heightMargin < localMinMargin) localMinMargin = chkS.heightMargin;
            if (!chkM.ok) localSafeAll = false;
          }
          if (!bestSlot || (localSafeAll && !bestSlot.safeAll) || (localSafeAll === bestSlot.safeAll && localMinMargin > bestSlot.minMargin)) {
            bestSlot = {
              startMin: s,
              endMin: s + dur,
              startTime: minutesToTime(s),
              endTime: minutesToTime(s + dur),
              minMargin: localMinMargin,
              safeAll: localSafeAll,
              exactMatch: true
            };
          }
        }
      }
      if (bestSlot) return bestSlot;
    }

    // Fallback: procura o slot de `dur` minutos no dia com menor quantidade de violacoes
    var dIdx = dateToDayIndex(dateStr);
    var base = dIdx * 1440;
    var minStart = criteria.daylightOnly ? DAYLIGHT_START_MIN : 0;
    var maxEnd = criteria.daylightOnly ? DAYLIGHT_END_MIN : 1440;
    if (maxEnd - minStart < dur) {
      minStart = 0;
      maxEnd = 1440;
    }

    var fallback = null;
    for (var st = minStart; st + dur <= maxEnd; st += 15) {
      var fails = 0;
      var marginSum = 0;
      for (var k = st; k <= st + dur; k += 5) {
        var sample = interpolateAt(portIndex, base + k);
        var chk = checkSample(sample, criteria, k, false);
        if (!chk.ok) fails++;
        marginSum += chk.heightMargin;
      }
      if (!fallback || fails < fallback.fails || (fails === fallback.fails && marginSum > fallback.marginSum)) {
        fallback = {
          startMin: st,
          endMin: st + dur,
          startTime: minutesToTime(st),
          endTime: minutesToTime(st + dur),
          fails: fails,
          marginSum: marginSum,
          exactMatch: false
        };
      }
    }
    return fallback;
  }

  function pickSubSlotInWindow(portIndex, win, rawCriteria, durationMin, mode) {
    var dur = Math.max(15, Math.round(durationMin || win.durationMin));
    var chosenMode = mode || 'best';
    if (chosenMode === 'full' || win.durationMin <= dur) {
      return {
        startMin: win.startMin,
        endMin: win.endMin,
        startTime: win.startTime,
        endTime: win.endTime
      };
    }
    if (chosenMode === 'start') {
      var sEnd = Math.min(win.endMin, win.startMin + dur);
      return {
        startMin: win.startMin,
        endMin: sEnd,
        startTime: minutesToTime(win.startMin),
        endTime: minutesToTime(sEnd)
      };
    }

    var criteria = normalizeCriteria(rawCriteria);
    var dayIdx = dateToDayIndex(win.date);
    var baseAbs = dayIdx * 1440;
    var winCenter = (win.startMin + win.endMin) / 2;
    var best = null;

    for (var s = win.startMin; s + dur <= win.endMin; s += 5) {
      var localMinMargin = Infinity;
      var localSafeAll = true;
      for (var t = s; t <= s + dur; t += 5) {
        var smp = interpolateAt(portIndex, baseAbs + t);
        var chkS = checkSample(smp, criteria, t, false);
        var chkM = checkSample(smp, criteria, t, true);
        if (chkS.heightMargin < localMinMargin) localMinMargin = chkS.heightMargin;
        if (!chkM.ok) localSafeAll = false;
      }
      var slotCenter = s + dur / 2;
      var centerDist = Math.abs(slotCenter - winCenter);
      var better = !best ||
        (localSafeAll && !best.safeAll) ||
        (localSafeAll === best.safeAll && localMinMargin > best.minMargin + 1e-9) ||
        (localSafeAll === best.safeAll && Math.abs(localMinMargin - best.minMargin) <= 1e-9 && centerDist < best.centerDist);
      if (better) {
        best = {
          startMin: s,
          endMin: s + dur,
          startTime: minutesToTime(s),
          endTime: minutesToTime(s + dur),
          minMargin: localMinMargin,
          safeAll: localSafeAll,
          centerDist: centerDist
        };
      }
    }

    return best || {
      startMin: win.startMin,
      endMin: Math.min(win.endMin, win.startMin + dur),
      startTime: win.startTime,
      endTime: minutesToTime(Math.min(win.endMin, win.startMin + dur))
    };
  }

  /* =====================================================================
     ASTRONOMIA REAL POR PORTO (SOL + LUA) & SEMAFORO COMBINADO METEO
     ===================================================================== */
  var PORT_COORDS = {
    areia_branca: { lat: -4.825, lon: -37.040 },
    natal: { lat: -5.767, lon: -35.202 },
    recife: { lat: -8.057, lon: -34.867 }
  };

  function computeSunTimes(dateStr, portIdOrCoords) {
    var coords = (typeof portIdOrCoords === 'string') ? PORT_COORDS[portIdOrCoords] : portIdOrCoords;
    var lat = (coords && typeof coords.lat === 'number') ? coords.lat : -5.767;
    var lon = (coords && typeof coords.lon === 'number') ? coords.lon : -35.202;

    var p = parseDateParts(dateStr);
    var dayOfYear = Math.floor((Date.UTC(p.year, p.month - 1, p.day) - Date.UTC(p.year, 0, 0)) / 86400000);
    var rad = Math.PI / 180;

    // NOAA simplified solar declination & equation of time
    var gamma = (2 * Math.PI / 365) * (dayOfYear - 1);
    var eqTime = 229.18 * (
      0.000075 +
      0.001868 * Math.cos(gamma) - 0.032077 * Math.sin(gamma) -
      0.014615 * Math.cos(2 * gamma) - 0.040849 * Math.sin(2 * gamma)
    );
    var decl = 0.006918 - 0.399912 * Math.cos(gamma) + 0.070257 * Math.sin(gamma) -
      0.006758 * Math.cos(2 * gamma) + 0.000907 * Math.sin(2 * gamma) -
      0.002697 * Math.cos(3 * gamma) + 0.00148 * Math.sin(3 * gamma);

    var zenith = 90.833 * rad;
    var cosH = (Math.cos(zenith) / (Math.cos(lat * rad) * Math.cos(decl))) - Math.tan(lat * rad) * Math.tan(decl);
    cosH = Math.max(-1, Math.min(1, cosH));
    var haDeg = Math.acos(cosH) / rad;

    var tzOffsetMin = -180; // UTC-03 (Brasilia / RN / PE)
    var solarNoonMin = 720 - 4 * lon - eqTime + tzOffsetMin;
    var sunriseMin = Math.round(solarNoonMin - haDeg * 4);
    var sunsetMin = Math.round(solarNoonMin + haDeg * 4);

    return {
      sunriseMin: sunriseMin,
      sunsetMin: sunsetMin,
      sunriseStr: minutesToTime(sunriseMin),
      sunsetStr: minutesToTime(sunsetMin),
      dayLengthMin: sunsetMin - sunriseMin
    };
  }

  function computeMoonPhase(dateStr) {
    var p = parseDateParts(dateStr);
    // Midday UTC-03 = 15:00 UTC
    var ms = Date.UTC(p.year, p.month - 1, p.day, 15, 0, 0);
    var epochNewMoon = Date.UTC(2000, 0, 6, 18, 14, 0);
    var synodic = 29.53058867;
    var diffDays = (ms - epochNewMoon) / 86400000;
    var age = ((diffDays % synodic) + synodic) % synodic;
    var phase = age / synodic; // 0..1
    var illum = Math.round(((1 - Math.cos(phase * 2 * Math.PI)) / 2) * 100);

    var name = 'Nova';
    var icon = '🌑';
    if (phase < 0.03 || phase >= 0.97) { name = 'Lua Nova'; icon = '🌑'; }
    else if (phase < 0.22) { name = 'Crescente Côncava'; icon = '🌒'; }
    else if (phase < 0.28) { name = 'Quarto Crescente'; icon = '🌓'; }
    else if (phase < 0.47) { name = 'Crescente Gibosa'; icon = '🌔'; }
    else if (phase < 0.53) { name = 'Lua Cheia'; icon = '🌕'; }
    else if (phase < 0.72) { name = 'Minguante Gibosa'; icon = '🌖'; }
    else if (phase < 0.78) { name = 'Quarto Minguante'; icon = '🌗'; }
    else { name = 'Minguante Côncava'; icon = '🌘'; }

    var majorPhase = null;
    if (age < 0.55 || age > synodic - 0.55) majorPhase = 'nova';
    else if (Math.abs(age - synodic * 0.25) < 0.55) majorPhase = 'crescente';
    else if (Math.abs(age - synodic * 0.50) < 0.55) majorPhase = 'cheia';
    else if (Math.abs(age - synodic * 0.75) < 0.55) majorPhase = 'minguante';

    return {
      phase: phase,
      ageDays: Number(age.toFixed(1)),
      illuminationPct: illum,
      name: name,
      icon: icon,
      majorPhase: majorPhase
    };
  }

  function evaluateActivityWithMeteo(activity, portIndex, meteoDay) {
    var base = evaluateActivity(activity, portIndex);
    var c = activity && activity.criteria ? activity.criteria : {};
    var maxHs = (c.maxHs !== '' && c.maxHs != null && !isNaN(Number(c.maxHs))) ? Number(c.maxHs) : null;
    var maxWind = (c.maxWind !== '' && c.maxWind != null && !isNaN(Number(c.maxWind))) ? Number(c.maxWind) : null;

    if (maxHs === null && maxWind === null) {
      base.meteoCheck = { checked: false, available: Boolean(meteoDay), ok: true, note: '' };
      return base;
    }

    if (!meteoDay) {
      base.meteoCheck = { checked: true, available: false, ok: true, note: 'Onda/vento sem previsão para esta data' };
      base.summary = base.summary + ' • Onda/vento sem previsão para esta data';
      return base;
    }

    var startMin = timeToMinutes(activity.startTime || '08:00');
    var endMin = timeToMinutes(activity.endTime || '11:00');
    var peakHs = null;
    var peakWind = null;
    var slots = meteoDay.slots || [];
    for (var i = 0; i < slots.length; i++) {
      var sMin = timeToMinutes(slots[i].time);
      if (sMin + 180 >= startMin && sMin <= endMin) {
        if (slots[i].hs != null && (peakHs === null || slots[i].hs > peakHs)) peakHs = slots[i].hs;
        if (slots[i].wind != null && (peakWind === null || slots[i].wind > peakWind)) peakWind = slots[i].wind;
      }
    }
    if (peakHs === null && meteoDay.hsMax != null) peakHs = meteoDay.hsMax;
    if (peakWind === null && meteoDay.windMax != null) peakWind = meteoDay.windMax;

    var fails = [];
    if (maxHs !== null && peakHs !== null && peakHs > maxHs) {
      fails.push('Hs ' + peakHs.toFixed(2) + ' m > ' + maxHs.toFixed(2) + ' m');
    }
    if (maxWind !== null && peakWind !== null && peakWind > maxWind) {
      fails.push('Vento ' + peakWind.toFixed(0) + ' km/h > ' + maxWind.toFixed(0) + ' km/h');
    }

    if (fails.length) {
      base.status = 'conflict';
      base.statusLabel = 'Conflito';
      base.summary = 'Restrição meteo-oceanográfica: ' + fails.join(' • ') + ' | ' + base.summary;
      base.meteoCheck = { checked: true, available: true, ok: false, hsMax: peakHs, windMax: peakWind, note: fails.join(' • ') };
    } else {
      base.meteoCheck = { checked: true, available: true, ok: true, hsMax: peakHs, windMax: peakWind, note: 'Onda/vento dentro dos limites' };
    }
    return base;
  }

  return {
    MONTH_NAMES_PT: MONTH_NAMES_PT,
    WEEKDAYS_PT: WEEKDAYS_PT,
    DAYLIGHT_START_MIN: DAYLIGHT_START_MIN,
    DAYLIGHT_END_MIN: DAYLIGHT_END_MIN,
    PORT_COORDS: PORT_COORDS,
    ACTIVITY_PRESETS: ACTIVITY_PRESETS,
    isLeapYear: isLeapYear,
    daysInMonth: daysInMonth,
    dateToDayIndex: dateToDayIndex,
    dayIndexToDate: dayIndexToDate,
    addDays: addDays,
    formatDateBr: formatDateBr,
    getWeekdayPt: getWeekdayPt,
    timeToMinutes: timeToMinutes,
    minutesToTime: minutesToTime,
    formatDuration: formatDuration,
    getPresetById: getPresetById,
    buildPortIndex: buildPortIndex,
    buildAllPortIndices: buildAllPortIndices,
    interpolateAt: interpolateAt,
    getDayCurve: getDayCurve,
    normalizeCriteria: normalizeCriteria,
    checkSample: checkSample,
    evaluateActivity: evaluateActivity,
    evaluateActivityWithMeteo: evaluateActivityWithMeteo,
    computeSunTimes: computeSunTimes,
    computeMoonPhase: computeMoonPhase,
    findOperationalWindows: findOperationalWindows,
    suggestBestSlotForDay: suggestBestSlotForDay,
    pickSubSlotInWindow: pickSubSlotInWindow
  };
}));
