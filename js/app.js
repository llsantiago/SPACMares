(function () {
  'use strict';

  var TE = window.TideEngine;
  var CR = window.ChartRenderer;
  var STORAGE_KEY = 'coastal_mares_activities_v1';

  if (!window.TIDE_DATA || !TE || !CR) {
    document.body.innerHTML = '<div style="padding:24px;font-family:sans-serif">Erro ao carregar dados de maré (data/mares.js).</div>';
    return;
  }

  var TIDE_DATA = window.TIDE_DATA;
  var PORT_INDICES = TE.buildAllPortIndices(TIDE_DATA);
  var PORTS = TIDE_DATA.ports || [];
  var YEARS = TIDE_DATA.years && TIDE_DATA.years.length ? TIDE_DATA.years : [2026, 2027];
  var MIN_DATE = TIDE_DATA.minDate || (YEARS[0] + '-01-01');
  var MAX_DATE = TIDE_DATA.maxDate || (YEARS[YEARS.length - 1] + '-12-31');

  function getDefaultDate() {
    var now = new Date();
    var y = now.getFullYear();
    var m = now.getMonth() + 1;
    var d = now.getDate();
    var todayStr = y + '-' + (m < 10 ? '0' + m : m) + '-' + (d < 10 ? '0' + d : d);
    if (todayStr >= MIN_DATE && todayStr <= MAX_DATE) {
      return todayStr;
    }
    return '2026-11-26' >= MIN_DATE && '2026-11-26' <= MAX_DATE ? '2026-11-26' : MIN_DATE;
  }

  function getCurrentTimeMinIfToday(selectedDate) {
    var now = new Date();
    var todayStr = getDefaultDate();
    if (selectedDate !== todayStr) return null;
    return now.getHours() * 60 + now.getMinutes();
  }

  function escapeHtml(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function clone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function createDefaultActivities() {
    var pTop = TE.getPresetById('topografia_praia');
    var pDive = TE.getPresetById('mergulho_tecnico');
    var pBat = TE.getPresetById('batimetria');
    var pInsp = TE.getPresetById('inspecao_estrutural');
    var pEnv = TE.getPresetById('coleta_ambiental');
    var pNav = TE.getPresetById('acesso_embarcacao');

    function mkChecklist(preset, doneCount) {
      return preset.defaultChecklist.map(function (txt, idx) {
        return { text: txt, done: idx < doneCount };
      });
    }

    return [
      {
        id: 'act_demo_1',
        presetId: pTop.id,
        category: pTop.category,
        title: 'Levantamento RTK Praia de Upanema',
        portId: 'areia_branca',
        date: '2026-11-26',
        startTime: '10:15',
        endTime: '12:30',
        team: 'Equipe Topografia A • Eng. Lucas',
        status: 'em_andamento',
        criteria: { condition: 'below', maxHeight: 0.85, minHeight: null, slackWindowMin: 45, trend: 'any', daylightOnly: true, safetyMargin: 0.15 },
        checklist: mkChecklist(pTop, 3),
        notes: 'Perfis transversais P01 a P12 aproveitando baixamar de sizígia (0.41 m às 11:27).'
      },
      {
        id: 'act_demo_2',
        presetId: pDive.id,
        category: pDive.category,
        title: 'Inspeção Subaquática Estacas Terminal Salineiro',
        portId: 'areia_branca',
        date: '2026-11-26',
        startTime: '10:55',
        endTime: '12:00',
        team: 'Equipe Mergulho Comercial • M. Rocha',
        status: 'planejada',
        criteria: clone(pDive.defaultCriteria),
        checklist: mkChecklist(pDive, 2),
        notes: 'Entrada na água centrada no estofo da BM (11:27).'
      },
      {
        id: 'act_demo_3',
        presetId: pBat.id,
        category: pBat.category,
        title: 'Batimetria Canal de Acesso (Desalinhada)',
        portId: 'areia_branca',
        date: '2026-11-26',
        startTime: '09:00',
        endTime: '12:00',
        team: 'Lancha Hidrográfica 02',
        status: 'planejada',
        criteria: clone(pBat.defaultCriteria),
        checklist: mkChecklist(pBat, 1),
        notes: 'Exemplo de conflito: horário pega a baixamar de 0.41 m, abaixo do mínimo de 1.80 m. Reagendar para tarde.'
      },
      {
        id: 'act_demo_4',
        presetId: pInsp.id,
        category: pInsp.category,
        title: 'Vistoria Enrocamento e Cais COM3DN',
        portId: 'natal',
        date: '2026-11-26',
        startTime: '09:30',
        endTime: '12:30',
        team: 'Eng. Estruturas • Marina S.',
        status: 'planejada',
        criteria: clone(pInsp.defaultCriteria),
        checklist: mkChecklist(pInsp, 2),
        notes: 'Cota máxima 0.80 m; trecho final próximo à margem de segurança de 0.15 m.'
      },
      {
        id: 'act_demo_5',
        presetId: pEnv.id,
        category: pEnv.category,
        title: 'Coleta de Sedimentos Estuário Capibaribe',
        portId: 'recife',
        date: '2026-11-27',
        startTime: '11:15',
        endTime: '12:20',
        team: 'Equipe Meio Ambiente • Dra. Camila',
        status: 'planejada',
        criteria: clone(pEnv.defaultCriteria),
        checklist: mkChecklist(pEnv, 1),
        notes: 'Baixamar de 0.40 m às 11:47 entra na faixa de atenção (limite 0.50 m com margem 0.15 m).'
      },
      {
        id: 'act_demo_6',
        presetId: pNav.id,
        category: pNav.category,
        title: 'Trânsito Balsa de Apoio / Mobilização',
        portId: 'areia_branca',
        date: '2026-11-28',
        startTime: '05:45',
        endTime: '08:45',
        team: 'Comandante Ferreira • Rebocador',
        status: 'planejada',
        criteria: clone(pNav.defaultCriteria),
        checklist: mkChecklist(pNav, 4),
        notes: 'Aproveita PM matinal de 3.20 m às 07:14 para passagem segura no canal.'
      }
    ];
  }

  function loadActivities() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch (err) {
      console.warn('Falha ao ler localStorage:', err);
    }
    var defaults = createDefaultActivities();
    saveActivities(defaults);
    return defaults;
  }

  function saveActivities(list) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    } catch (err) {
      console.warn('Falha ao gravar localStorage:', err);
    }
  }

  var state = {
    view: 'dashboard',
    portId: PORTS[0] ? PORTS[0].id : 'areia_branca',
    date: getDefaultDate(),
    calYear: 2026,
    calMonth: 11,
    tableYear: 2026,
    tableMonth: 11,
    chartPreviewPresetId: '',
    activities: loadActivities(),
    modalChecklist: [],
    filters: {
      search: '',
      port: 'all',
      status: 'all',
      viability: 'all',
      category: 'all'
    },
    lastWindowResults: []
  };

  // Sync calendar & table year/months with initial date
  state.calYear = parseInt(state.date.split('-')[0], 10);
  state.calMonth = parseInt(state.date.split('-')[1], 10);
  state.tableYear = state.calYear;
  state.tableMonth = state.calMonth;

  // Helpers
  function showToast(msg) {
    var box = document.getElementById('toastContainer');
    var t = document.createElement('div');
    t.className = 'toast';
    t.textContent = msg;
    box.appendChild(t);
    setTimeout(function () {
      if (t.parentNode) t.parentNode.removeChild(t);
    }, 3400);
  }

  function getPortName(portId) {
    var idx = PORT_INDICES[portId];
    return idx ? idx.port.shortName : portId;
  }

  function evaluateAllActivities() {
    var conflicts = 0;
    for (var i = 0; i < state.activities.length; i++) {
      var act = state.activities[i];
      var pIdx = PORT_INDICES[act.portId] || PORT_INDICES[PORTS[0].id];
      act._eval = TE.evaluateActivity(act, pIdx);
      if (act._eval.status === 'conflict' && act.status !== 'cancelada' && act.status !== 'concluida') {
        conflicts++;
      }
    }
    var badge = document.getElementById('navConflictBadge');
    if (conflicts > 0) {
      badge.textContent = String(conflicts);
      badge.style.display = 'inline-block';
    } else {
      badge.style.display = 'none';
    }
  }

  function describeCriteria(raw) {
    var c = TE.normalizeCriteria(raw);
    var parts = [];
    if (c.condition === 'below' && c.maxHeight !== null) parts.push('H ≤ ' + c.maxHeight.toFixed(2) + ' m');
    else if (c.condition === 'above' && c.minHeight !== null) parts.push('H ≥ ' + c.minHeight.toFixed(2) + ' m');
    else if (c.condition === 'between') {
      parts.push((c.minHeight !== null ? c.minHeight.toFixed(2) : '-∞') + ' ≤ H ≤ ' + (c.maxHeight !== null ? c.maxHeight.toFixed(2) : '+∞') + ' m');
    } else if (c.condition === 'slack') {
      parts.push('Estofo ±' + c.slackWindowMin + ' min');
    } else {
      parts.push('Altura livre');
    }
    if (c.trend === 'rising') parts.push('Enchente');
    if (c.trend === 'falling') parts.push('Vazante');
    if (c.daylightOnly) parts.push('Diurno');
    return parts.join(' • ');
  }

  function formatStatusBadge(status) {
    var labels = {
      planejada: 'Planejada',
      em_andamento: 'Em andamento',
      concluida: 'Concluída',
      cancelada: 'Cancelada'
    };
    return '<span class="badge badge-status-' + escapeHtml(status) + '">' + escapeHtml(labels[status] || status) + '</span>';
  }

  function formatViabilityBadge(evalRes) {
    var icon = evalRes.status === 'viable' ? '🟢' : (evalRes.status === 'warning' ? '🟡' : '🔴');
    return '<span class="badge badge-' + evalRes.status + '">' + icon + ' ' + escapeHtml(evalRes.statusLabel) + '</span>';
  }

  function formatRegimeBadge(regime) {
    var labels = { sizigia: 'Sizígia', quadratura: 'Quadratura', intermediaria: 'Intermediária' };
    return '<span class="badge badge-regime-' + regime + '">' + (labels[regime] || regime) + '</span>';
  }

  function populateStaticSelectors() {
    var portOpts = PORTS.map(function (p) {
      return '<option value="' + escapeHtml(p.id) + '">' + escapeHtml(p.shortName) + ' (' + escapeHtml(p.state) + ')</option>';
    }).join('');

    document.getElementById('globalPortSelect').innerHTML = portOpts;
    document.getElementById('wfPort').innerHTML = portOpts;
    document.getElementById('actPort').innerHTML = portOpts;
    document.getElementById('filterPort').innerHTML = '<option value="all">Todos os portos</option>' + portOpts;

    var presetOpts = TE.ACTIVITY_PRESETS.map(function (pr) {
      return '<option value="' + escapeHtml(pr.id) + '">' + escapeHtml(pr.name) + '</option>';
    }).join('');
    document.getElementById('actPreset').innerHTML = presetOpts;
    document.getElementById('wfPreset').innerHTML = presetOpts;
    document.getElementById('chartPreviewSelect').innerHTML =
      '<option value="">Nenhum (somente curva e atividades)</option>' + presetOpts;

    var catSet = {};
    var catOpts = '<option value="all">Todas as categorias</option>';
    TE.ACTIVITY_PRESETS.forEach(function (pr) {
      if (!catSet[pr.category]) {
        catSet[pr.category] = true;
        catOpts += '<option value="' + escapeHtml(pr.category) + '">' + escapeHtml(pr.category) + '</option>';
      }
    });
    document.getElementById('filterCategory').innerHTML = catOpts;

    var monthOpts = TE.MONTH_NAMES_PT.map(function (name, idx) {
      return '<option value="' + (idx + 1) + '">' + name + '</option>';
    }).join('');
    document.getElementById('calMonthSelect').innerHTML = monthOpts;
    document.getElementById('tableMonthSelect').innerHTML = monthOpts;

    var yearOpts = YEARS.map(function (y) {
      return '<option value="' + y + '">' + y + '</option>';
    }).join('');
    document.getElementById('calYearSelect').innerHTML = yearOpts;
    document.getElementById('tableYearSelect').innerHTML = yearOpts;
  }

  function renderSidebarPorts() {
    var el = document.getElementById('sidebarPortsSummary');
    el.innerHTML = PORTS.map(function (p) {
      var active = p.id === state.portId ? ' active' : '';
      return (
        '<div class="sidebar-port-pill' + active + '" data-port-id="' + escapeHtml(p.id) + '">' +
          '<div class="sidebar-port-name">' + escapeHtml(p.shortName) + '</div>' +
          '<div class="sidebar-port-meta">NM ' + p.meanLevel.toFixed(2) + 'm • Carta ' + escapeHtml(p.chart) + '</div>' +
        '</div>'
      );
    }).join('');

    var pills = el.querySelectorAll('.sidebar-port-pill');
    for (var i = 0; i < pills.length; i++) {
      pills[i].addEventListener('click', function () {
        state.portId = this.getAttribute('data-port-id');
        document.getElementById('globalPortSelect').value = state.portId;
        renderAll();
      });
    }
  }

  // Navigation & View Switching
  var VIEW_TITLES = {
    dashboard: ['Painel Operacional', 'Monitoramento de marés e viabilidade das atividades do dia'],
    activities: ['Atividades & Ordens de Serviço', 'Planejamento, checklist técnico e controle semafórico de maré'],
    windows: ['Planejador de Janelas Operacionais', 'Identifique intervalos multi-dias que atendem aos limites de maré'],
    calendar: ['Calendário & Comparativo de Portos', 'Visão mensal de sizígia/quadratura e curvas simultâneas'],
    tables: ['Tábua Oficial de Marés DHN', 'Consulta integral dos registros oficiais extraídos dos PDFs (2026–2027)']
  };

  function setView(viewName) {
    state.view = viewName;
    var items = document.querySelectorAll('.nav-item');
    for (var i = 0; i < items.length; i++) {
      items[i].classList.toggle('active', items[i].getAttribute('data-view') === viewName);
    }
    var sections = document.querySelectorAll('.view-section');
    for (var j = 0; j < sections.length; j++) {
      sections[j].classList.toggle('active', sections[j].id === 'view-' + viewName);
    }
    var meta = VIEW_TITLES[viewName] || VIEW_TITLES.dashboard;
    document.getElementById('pageTitle').textContent = meta[0];
    document.getElementById('pageSubtitle').textContent = meta[1];
    document.getElementById('sidebar').classList.remove('open');
    renderCurrentView();
  }

  // VIEW 1: DASHBOARD
  function renderDashboard() {
    var pIdx = PORT_INDICES[state.portId];
    var port = pIdx.port;
    var dayInfo = pIdx.daysMap[state.date];
    var dayActs = state.activities.filter(function (a) {
      return a.portId === state.portId && a.date === state.date;
    });

    // Meta Strip
    document.getElementById('portMetaStrip').innerHTML =
      '<div class="port-meta-item"><strong>' + escapeHtml(port.name) + '</strong></div>' +
      '<div class="port-meta-item">Lat: <strong>' + escapeHtml(port.latitude) + '</strong> | Lon: <strong>' + escapeHtml(port.longitude) + '</strong></div>' +
      '<div class="port-meta-item">Carta: <strong>' + escapeHtml(port.chart) + '</strong></div>' +
      '<div class="port-meta-item">Nível Médio: <strong>' + port.meanLevel.toFixed(2) + ' m</strong></div>' +
      '<div class="port-meta-item">Fonte: <strong>' + escapeHtml(port.source) + ' (' + port.components + ' comp.)</strong></div>';

    // KPIs
    var pms = dayInfo.events.filter(function (e) { return e.type === 'PM'; });
    var bms = dayInfo.events.filter(function (e) { return e.type === 'BM'; });
    var maxPM = pms.reduce(function (best, cur) { return !best || cur.height > best.height ? cur : best; }, null);
    var minBM = bms.reduce(function (best, cur) { return !best || cur.height < best.height ? cur : best; }, null);

    var viableCount = dayActs.filter(function (a) { return a._eval.status === 'viable'; }).length;
    var warnCount = dayActs.filter(function (a) { return a._eval.status === 'warning'; }).length;
    var conflictCount = dayActs.filter(function (a) { return a._eval.status === 'conflict'; }).length;

    document.getElementById('dashboardKpis').innerHTML =
      '<div class="kpi-card">' +
        '<div class="kpi-label">Preamar Máxima (PM)</div>' +
        '<div class="kpi-value mono">' + (maxPM ? maxPM.height.toFixed(2) + ' m' : '—') + '</div>' +
        '<div class="kpi-sub">' + (maxPM ? 'Às ' + maxPM.time + ' (' + dayInfo.weekday + ', ' + TE.formatDateBr(state.date) + ')' : '') + '</div>' +
      '</div>' +
      '<div class="kpi-card">' +
        '<div class="kpi-label">Baixamar Mínima (BM)</div>' +
        '<div class="kpi-value mono">' + (minBM ? minBM.height.toFixed(2) + ' m' : '—') + '</div>' +
        '<div class="kpi-sub">' + (minBM ? 'Às ' + minBM.time + ' (cota mínima do dia)' : '') + '</div>' +
      '</div>' +
      '<div class="kpi-card">' +
        '<div class="kpi-label">Amplitude &amp; Regime</div>' +
        '<div class="kpi-value mono">' + dayInfo.range.toFixed(2) + ' m</div>' +
        '<div class="kpi-sub">' + formatRegimeBadge(dayInfo.regime) + ' • Média anual ' + port.stats.meanRange.toFixed(2) + ' m</div>' +
      '</div>' +
      '<div class="kpi-card">' +
        '<div class="kpi-label">Atividades Hoje</div>' +
        '<div class="kpi-value mono">' + dayActs.length + '</div>' +
        '<div class="kpi-sub">🟢 ' + viableCount + ' viáveis • 🟡 ' + warnCount + ' atenção • 🔴 ' + conflictCount + ' conflito</div>' +
      '</div>';

    // Chart
    document.getElementById('chartTitle').textContent =
      'Curva de Maré 24h — ' + port.shortName + ' (' + dayInfo.weekday + ', ' + TE.formatDateBr(state.date) + ')';

    var previewCrit = state.chartPreviewPresetId
      ? TE.getPresetById(state.chartPreviewPresetId).defaultCriteria
      : null;

    CR.renderDayTideChart(document.getElementById('dayTideChartContainer'), {
      portIndex: pIdx,
      dateStr: state.date,
      activities: dayActs,
      previewCriteria: previewCrit,
      currentTimeMin: getCurrentTimeMinIfToday(state.date),
      onSelectActivity: function (actId) {
        openActivityModal(actId);
      }
    });

    // Day Events Table
    document.getElementById('dayEventsSubtitle').textContent =
      dayInfo.events.length + ' eventos oficiais • Fuso ' + port.timezone;

    var evBody = document.querySelector('#dayEventsTable tbody');
    evBody.innerHTML = dayInfo.events.map(function (ev) {
      var rel = ev.height - port.meanLevel;
      var sign = rel >= 0 ? '+' : '';
      var badge = ev.type === 'PM'
        ? '<span class="badge badge-pm">▲ PM</span>'
        : '<span class="badge badge-bm">▼ BM</span>';
      return (
        '<tr>' +
          '<td>' + badge + '</td>' +
          '<td class="mono">' + ev.time + '</td>' +
          '<td class="mono"><strong>' + ev.height.toFixed(2) + ' m</strong></td>' +
          '<td class="mono text-muted">' + sign + rel.toFixed(2) + ' m</td>' +
        '</tr>'
      );
    }).join('');

    // Instant Tide Box (at current time if today, else at 08:30)
    var refMin = getCurrentTimeMinIfToday(state.date);
    var refLabel = 'Agora (' + TE.minutesToTime(refMin || 0) + ')';
    if (refMin === null) {
      refMin = 8 * 60 + 30;
      refLabel = 'Referência 08:30';
    }
    var instant = TE.interpolateAt(pIdx, TE.dateToDayIndex(state.date) * 1440 + refMin);
    var rSign = instant.rateMph >= 0 ? '+' : '';
    document.getElementById('instantTideBox').innerHTML =
      '<div><strong>' + refLabel + ':</strong> <span class="mono">' + instant.height.toFixed(2) + ' m</span></div>' +
      '<div>Fase: <strong>' + escapeHtml(instant.phase) + '</strong></div>' +
      '<div>Taxa: <span class="mono">' + rSign + instant.rateMph.toFixed(2) + ' m/h</span></div>';

    // Day Activities List
    document.getElementById('dayActivitiesSubtitle').textContent =
      dayActs.length + ' atividade(s) em ' + port.shortName;

    var listEl = document.getElementById('dayActivitiesList');
    if (dayActs.length === 0) {
      listEl.innerHTML = '<div class="empty-state">Nenhuma atividade programada para este porto nesta data.<br>Use <strong>+ Agendar neste Dia</strong> ou consulte o <strong>Planejador de Janelas</strong>.</div>';
    } else {
      dayActs.sort(function (a, b) { return TE.timeToMinutes(a.startTime) - TE.timeToMinutes(b.startTime); });
      listEl.innerHTML = dayActs.map(function (act) {
        var doneCount = (act.checklist || []).filter(function (c) { return c.done; }).length;
        var totalCk = (act.checklist || []).length;
        return (
          '<div class="day-activity-item status-' + act._eval.status + '">' +
            '<div class="day-act-top">' +
              '<div>' +
                '<div class="day-act-title">' + escapeHtml(act.title) + '</div>' +
                '<div class="day-act-meta"><span class="mono">' + act.startTime + '–' + act.endTime + '</span> • ' +
                  escapeHtml(act.category) + (act.team ? ' • ' + escapeHtml(act.team) : '') + '</div>' +
              '</div>' +
              '<div>' + formatViabilityBadge(act._eval) + ' ' + formatStatusBadge(act.status) + '</div>' +
            '</div>' +
            '<div class="day-act-eval">' +
              '<strong>Critério:</strong> ' + escapeHtml(describeCriteria(act.criteria)) + ' — ' + escapeHtml(act._eval.summary) +
            '</div>' +
            '<div class="day-act-actions">' +
              '<button class="btn btn-outline btn-xs" data-act-edit="' + escapeHtml(act.id) + '">✏️ Editar / Checklist (' + doneCount + '/' + totalCk + ')</button>' +
              '<button class="btn btn-outline btn-xs" data-act-toggle="' + escapeHtml(act.id) + '">' + (act.status === 'concluida' ? '↺ Reabrir' : '✓ Concluir') + '</button>' +
            '</div>' +
          '</div>'
        );
      }).join('');

      bindActivityQuickButtons(listEl);
    }
  }

  function bindActivityQuickButtons(container) {
    var editBtns = container.querySelectorAll('[data-act-edit]');
    for (var i = 0; i < editBtns.length; i++) {
      editBtns[i].addEventListener('click', function () {
        openActivityModal(this.getAttribute('data-act-edit'));
      });
    }
    var toggleBtns = container.querySelectorAll('[data-act-toggle]');
    for (var j = 0; j < toggleBtns.length; j++) {
      toggleBtns[j].addEventListener('click', function () {
        toggleActivityDone(this.getAttribute('data-act-toggle'));
      });
    }
  }

  // VIEW 2: ACTIVITIES & OS
  function renderActivitiesView() {
    var total = state.activities.length;
    var viable = state.activities.filter(function (a) { return a._eval.status === 'viable'; }).length;
    var warn = state.activities.filter(function (a) { return a._eval.status === 'warning'; }).length;
    var conflict = state.activities.filter(function (a) { return a._eval.status === 'conflict'; }).length;

    document.getElementById('activitiesKpis').innerHTML =
      '<div class="kpi-card"><div class="kpi-label">Total de Atividades / OS</div><div class="kpi-value mono">' + total + '</div><div class="kpi-sub">Distribuídas nos 3 portos</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">Janela Viável</div><div class="kpi-value mono" style="color:var(--viable)">' + viable + '</div><div class="kpi-sub">Com margem de segurança integral</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">Em Atenção</div><div class="kpi-value mono" style="color:var(--warning)">' + warn + '</div><div class="kpi-sub">Dentro da margem de segurança</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">Com Conflito de Maré</div><div class="kpi-value mono" style="color:var(--conflict)">' + conflict + '</div><div class="kpi-sub">Requer ajuste de horário ou dia</div></div>';

    var f = state.filters;
    var q = f.search.trim().toLowerCase();
    var filtered = state.activities.filter(function (a) {
      if (f.port !== 'all' && a.portId !== f.port) return false;
      if (f.status !== 'all' && a.status !== f.status) return false;
      if (f.viability !== 'all' && a._eval.status !== f.viability) return false;
      if (f.category !== 'all' && a.category !== f.category) return false;
      if (q) {
        var hay = (a.title + ' ' + a.team + ' ' + a.notes + ' ' + a.category).toLowerCase();
        if (hay.indexOf(q) === -1) return false;
      }
      return true;
    }).sort(function (a, b) {
      return (a.date + a.startTime).localeCompare(b.date + b.startTime);
    });

    var tbody = document.querySelector('#activitiesTable tbody');
    if (filtered.length === 0) {
      tbody.innerHTML = '<tr><td colspan="8"><div class="empty-state">Nenhuma atividade encontrada com os filtros atuais.</div></td></tr>';
      return;
    }

    tbody.innerHTML = filtered.map(function (a) {
      var ck = a.checklist || [];
      var done = ck.filter(function (x) { return x.done; }).length;
      var pct = ck.length ? Math.round((done / ck.length) * 100) : 0;
      return (
        '<tr>' +
          '<td>' + formatViabilityBadge(a._eval) + '<div class="text-sm text-muted" style="margin-top:3px">' + escapeHtml(a._eval.summary) + '</div></td>' +
          '<td class="mono" style="white-space:nowrap"><strong>' + TE.formatDateBr(a.date) + '</strong><br>' + a.startTime + '–' + a.endTime + '</td>' +
          '<td>' + escapeHtml(getPortName(a.portId)) + '</td>' +
          '<td><strong>' + escapeHtml(a.title) + '</strong><div class="text-sm text-muted">' + escapeHtml(a.category) + (a.team ? ' • ' + escapeHtml(a.team) : '') + '</div></td>' +
          '<td><div>' + escapeHtml(describeCriteria(a.criteria)) + '</div><div class="text-sm text-muted mono">Maré: ' + a._eval.minHeight.toFixed(2) + '–' + a._eval.maxHeight.toFixed(2) + ' m</div></td>' +
          '<td><div class="progress-wrap"><div class="progress-bar"><div class="progress-fill" style="width:' + pct + '%"></div></div><span class="mono text-sm">' + done + '/' + ck.length + '</span></div></td>' +
          '<td>' + formatStatusBadge(a.status) + '</td>' +
          '<td style="white-space:nowrap">' +
            '<button class="btn btn-outline btn-xs" data-goto-chart="' + escapeHtml(a.id) + '" title="Ver no gráfico">📈</button> ' +
            '<button class="btn btn-outline btn-xs" data-edit="' + escapeHtml(a.id) + '" title="Editar">✏️</button> ' +
            '<button class="btn btn-outline btn-xs" data-dup="' + escapeHtml(a.id) + '" title="Duplicar">❐</button> ' +
            '<button class="btn btn-danger-outline btn-xs" data-del="' + escapeHtml(a.id) + '" title="Excluir">🗑</button>' +
          '</td>' +
        '</tr>'
      );
    }).join('');

    var rows = tbody;
    rows.querySelectorAll('[data-edit]').forEach(function (btn) {
      btn.addEventListener('click', function () { openActivityModal(this.getAttribute('data-edit')); });
    });
    rows.querySelectorAll('[data-dup]').forEach(function (btn) {
      btn.addEventListener('click', function () { duplicateActivity(this.getAttribute('data-dup')); });
    });
    rows.querySelectorAll('[data-del]').forEach(function (btn) {
      btn.addEventListener('click', function () { deleteActivity(this.getAttribute('data-del')); });
    });
    rows.querySelectorAll('[data-goto-chart]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var act = state.activities.find(function (x) { return x.id === btn.getAttribute('data-goto-chart'); });
        if (act) {
          state.portId = act.portId;
          state.date = act.date;
          syncTopSelectors();
          setView('dashboard');
        }
      });
    });
  }

  // VIEW 3: WINDOW FINDER
  function syncWindowFinderFieldsVisibility() {
    var cond = document.getElementById('wfCondition').value;
    document.getElementById('wfMinHeightWrap').style.display = (cond === 'above' || cond === 'between') ? 'flex' : 'none';
    document.getElementById('wfMaxHeightWrap').style.display = (cond === 'below' || cond === 'between') ? 'flex' : 'none';
    document.getElementById('wfSlackWrap').style.display = (cond === 'slack') ? 'flex' : 'none';
  }

  function applyPresetToWindowFinder(presetId) {
    var pr = TE.getPresetById(presetId);
    var c = pr.defaultCriteria;
    document.getElementById('wfCondition').value = c.condition === 'any' ? 'below' : c.condition;
    document.getElementById('wfMinHeight').value = c.minHeight !== null ? c.minHeight : '';
    document.getElementById('wfMaxHeight').value = c.maxHeight !== null ? c.maxHeight : '';
    document.getElementById('wfSlackMin').value = c.slackWindowMin || 45;
    document.getElementById('wfMinDuration').value = pr.defaultDurationMin;
    document.getElementById('wfTrend').value = c.trend || 'any';
    document.getElementById('wfDaylightOnly').checked = Boolean(c.daylightOnly);
    document.getElementById('wfMargin').value = c.safetyMargin;
    syncWindowFinderFieldsVisibility();
  }

  function runWindowSearch(evt) {
    if (evt) evt.preventDefault();
    var portId = document.getElementById('wfPort').value;
    var startDate = document.getElementById('wfStartDate').value;
    var endDate = document.getElementById('wfEndDate').value;
    var minDur = parseInt(document.getElementById('wfMinDuration').value, 10) || 60;

    var criteria = {
      condition: document.getElementById('wfCondition').value,
      minHeight: document.getElementById('wfMinHeight').value !== '' ? parseFloat(document.getElementById('wfMinHeight').value) : null,
      maxHeight: document.getElementById('wfMaxHeight').value !== '' ? parseFloat(document.getElementById('wfMaxHeight').value) : null,
      slackWindowMin: parseInt(document.getElementById('wfSlackMin').value, 10) || 45,
      trend: document.getElementById('wfTrend').value,
      daylightOnly: document.getElementById('wfDaylightOnly').checked,
      safetyMargin: parseFloat(document.getElementById('wfMargin').value) || 0
    };

    var pIdx = PORT_INDICES[portId];
    var results = TE.findOperationalWindows(pIdx, startDate, endDate, criteria, { minDurationMin: minDur });
    state.lastWindowResults = results;

    var idealCount = results.filter(function (r) { return r.quality === 'ideal'; }).length;
    document.getElementById('wfResultsSummary').innerHTML =
      '<div class="live-eval-banner ' + (results.length > 0 ? 'viable' : 'warning') + '">' +
        '<strong>' + results.length + ' janela(s) encontrada(s)</strong> em ' + escapeHtml(pIdx.port.shortName) +
        ' entre ' + TE.formatDateBr(startDate) + ' e ' + TE.formatDateBr(endDate) +
        ' (' + idealCount + ' com folga integral acima da margem de segurança).' +
      '</div>';

    var container = document.getElementById('wfResultsContainer');
    if (results.length === 0) {
      container.innerHTML = '<div class="empty-state">Nenhuma janela atende simultaneamente a todos os critérios neste intervalo. Experimente reduzir a duração mínima ou ajustar o limite de altura.</div>';
      return;
    }

    var rowsHtml = results.map(function (w, idx) {
      var qBadge = w.quality === 'ideal'
        ? '<span class="badge badge-viable">🟢 Folga Segura</span>'
        : '<span class="badge badge-warning">🟡 Margem Justa</span>';
      return (
        '<tr>' +
          '<td class="mono"><strong>' + TE.formatDateBr(w.date) + '</strong> (' + w.weekday + ')</td>' +
          '<td class="mono">' + w.startTime + ' – ' + w.endTime + '</td>' +
          '<td class="mono">' + TE.formatDuration(w.durationMin) + '</td>' +
          '<td class="mono">' + w.minHeight.toFixed(2) + ' – ' + w.maxHeight.toFixed(2) + ' m</td>' +
          '<td>' + formatRegimeBadge(w.regime) + '</td>' +
          '<td>' + qBadge + '</td>' +
          '<td>' +
            '<button class="btn btn-primary btn-xs" data-wf-schedule="' + idx + '">+ Agendar nesta Janela</button> ' +
            '<button class="btn btn-outline btn-xs" data-wf-view="' + idx + '">📈 Ver Dia</button>' +
          '</td>' +
        '</tr>'
      );
    }).join('');

    container.innerHTML =
      '<table class="data-table">' +
        '<thead><tr><th>Data</th><th>Janela</th><th>Duração</th><th>Faixa de Maré</th><th>Regime</th><th>Qualidade</th><th>Ação</th></tr></thead>' +
        '<tbody>' + rowsHtml + '</tbody>' +
      '</table>';

    container.querySelectorAll('[data-wf-schedule]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var win = state.lastWindowResults[parseInt(this.getAttribute('data-wf-schedule'), 10)];
        var presetId = document.getElementById('wfPreset').value;
        var dur = parseInt(document.getElementById('wfMinDuration').value, 10) || win.durationMin;
        var endM = Math.min(win.endMin, win.startMin + dur);
        openActivityModal(null, {
          presetId: presetId,
          portId: portId,
          date: win.date,
          startTime: win.startTime,
          endTime: TE.minutesToTime(endM),
          criteria: criteria
        });
      });
    });

    container.querySelectorAll('[data-wf-view]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var win = state.lastWindowResults[parseInt(this.getAttribute('data-wf-view'), 10)];
        state.portId = portId;
        state.date = win.date;
        syncTopSelectors();
        setView('dashboard');
      });
    });
  }

  // VIEW 4: CALENDAR & COMPARISON
  function renderCalendarAndComparison() {
    var pIdx = PORT_INDICES[state.portId];
    var year = state.calYear;
    var month = state.calMonth;
    var dim = TE.daysInMonth(year, month);
    var firstDateStr = year + '-' + (month < 10 ? '0' + month : month) + '-01';
    var firstDowName = TE.getWeekdayPt(firstDateStr);
    var firstDowIdx = TE.WEEKDAYS_PT.indexOf(firstDowName); // 0=DOM .. 6=SAB

    var gridHtml = TE.WEEKDAYS_PT.map(function (wd) {
      return '<div class="cal-head">' + wd + '</div>';
    }).join('');

    for (var pad = 0; pad < firstDowIdx; pad++) {
      gridHtml += '<div class="cal-cell empty"></div>';
    }

    for (var d = 1; d <= dim; d++) {
      var dStr = year + '-' + (month < 10 ? '0' + month : month) + '-' + (d < 10 ? '0' + d : d);
      var dayInfo = pIdx.daysMap[dStr];
      var dayActs = state.activities.filter(function (a) { return a.portId === state.portId && a.date === dStr; });
      var selCls = dStr === state.date ? ' selected' : '';

      var pills = dayActs.slice(0, 2).map(function (a) {
        return '<div class="cal-act-pill ' + a._eval.status + '" title="' + escapeHtml(a.title) + '">' + escapeHtml(a.startTime + ' ' + a.title) + '</div>';
      }).join('');
      if (dayActs.length > 2) {
        pills += '<div class="cal-act-pill intermediaria">+' + (dayActs.length - 2) + ' mais</div>';
      }

      gridHtml +=
        '<div class="cal-cell' + selCls + '" data-cal-date="' + dStr + '">' +
          '<div class="cal-day-top">' +
            '<span class="cal-day-num">' + d + '</span>' +
            '<span class="badge-dot ' + dayInfo.regime + '" title="' + dayInfo.regime + ' (amp ' + dayInfo.range.toFixed(2) + ' m)"></span>' +
          '</div>' +
          '<div class="cal-tide-nums">▲' + dayInfo.max.toFixed(2) + ' ▼' + dayInfo.min.toFixed(2) + '</div>' +
          '<div class="cal-tide-nums">Δ ' + dayInfo.range.toFixed(2) + ' m</div>' +
          '<div class="cal-act-pills">' + pills + '</div>' +
        '</div>';
    }

    var gridEl = document.getElementById('monthlyCalendarGrid');
    gridEl.innerHTML = gridHtml;
    gridEl.querySelectorAll('[data-cal-date]').forEach(function (cell) {
      cell.addEventListener('click', function () {
        state.date = this.getAttribute('data-cal-date');
        syncTopSelectors();
        setView('dashboard');
      });
    });

    // Comparison chart & table for state.date
    document.getElementById('comparisonTitle').textContent =
      'Comparativo Simultâneo entre Portos — ' + TE.formatDateBr(state.date);

    CR.renderComparisonChart(document.getElementById('comparisonChartContainer'), PORT_INDICES, state.date);

    var compBody = document.querySelector('#comparisonTable tbody');
    compBody.innerHTML = PORTS.map(function (p) {
      var di = p.days[state.date];
      var pms = di.events.filter(function (e) { return e.type === 'PM'; })
        .map(function (e) { return e.time + ' (' + e.height.toFixed(2) + 'm)'; }).join(' • ');
      var bms = di.events.filter(function (e) { return e.type === 'BM'; })
        .map(function (e) { return e.time + ' (' + e.height.toFixed(2) + 'm)'; }).join(' • ');
      return (
        '<tr>' +
          '<td><strong>' + escapeHtml(p.shortName) + '</strong> (' + escapeHtml(p.state) + ')</td>' +
          '<td class="mono">' + p.meanLevel.toFixed(2) + ' m</td>' +
          '<td class="mono">' + di.range.toFixed(2) + ' m ' + formatRegimeBadge(di.regime) + '</td>' +
          '<td class="mono">' + pms + '</td>' +
          '<td class="mono">' + bms + '</td>' +
        '</tr>'
      );
    }).join('');
  }

  // VIEW 5: OFFICIAL TABLES
  function renderOfficialTable() {
    var pIdx = PORT_INDICES[state.portId];
    var port = pIdx.port;
    var year = state.tableYear;
    var month = state.tableMonth;
    var dim = TE.daysInMonth(year, month);

    document.getElementById('officialTableSubtitle').textContent =
      port.name + ' • Carta ' + port.chart + ' • ' + TE.MONTH_NAMES_PT[month - 1] + ' ' + year;

    var regFilter = document.getElementById('tableRegimeFilter').value;
    var maxLowStr = document.getElementById('tableMaxLowFilter').value;
    var minHighStr = document.getElementById('tableMinHighFilter').value;
    var maxLow = maxLowStr !== '' ? parseFloat(maxLowStr) : null;
    var minHigh = minHighStr !== '' ? parseFloat(minHighStr) : null;

    var rows = [];
    for (var d = 1; d <= dim; d++) {
      var dStr = year + '-' + (month < 10 ? '0' + month : month) + '-' + (d < 10 ? '0' + d : d);
      var di = pIdx.daysMap[dStr];
      if (!di) continue;
      if (regFilter !== 'all' && di.regime !== regFilter) continue;
      if (maxLow !== null && di.min > maxLow) continue;
      if (minHigh !== null && di.max < minHigh) continue;

      var evCells = [];
      for (var i = 0; i < 4; i++) {
        var ev = di.events[i];
        if (ev) {
          var cls = ev.type === 'PM' ? 'badge-pm' : 'badge-bm';
          evCells.push('<td class="mono"><span class="badge ' + cls + '">' + ev.type + '</span> ' + ev.time + ' <strong>' + ev.height.toFixed(2) + 'm</strong></td>');
        } else {
          evCells.push('<td class="text-muted">—</td>');
        }
      }

      rows.push(
        '<tr>' +
          '<td class="mono"><strong>' + (d < 10 ? '0' + d : d) + '</strong></td>' +
          '<td>' + di.weekday + '</td>' +
          evCells.join('') +
          '<td class="mono">' + di.min.toFixed(2) + ' / ' + di.max.toFixed(2) + ' m</td>' +
          '<td class="mono">' + di.range.toFixed(2) + ' m</td>' +
          '<td>' + formatRegimeBadge(di.regime) + '</td>' +
          '<td><button class="btn btn-outline btn-xs" data-tbl-date="' + dStr + '">Abrir Dia</button></td>' +
        '</tr>'
      );
    }

    var tbody = document.querySelector('#officialTideTable tbody');
    tbody.innerHTML = rows.length ? rows.join('') : '<tr><td colspan="10"><div class="empty-state">Nenhum dia atende aos filtros selecionados.</div></td></tr>';

    tbody.querySelectorAll('[data-tbl-date]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        state.date = this.getAttribute('data-tbl-date');
        syncTopSelectors();
        setView('dashboard');
      });
    });
  }

  // ACTIVITY MODAL
  function syncModalCriteriaVisibility() {
    var cond = document.getElementById('actCondition').value;
    document.getElementById('actMinHeightWrap').style.display = (cond === 'above' || cond === 'between') ? 'flex' : 'none';
    document.getElementById('actMaxHeightWrap').style.display = (cond === 'below' || cond === 'between') ? 'flex' : 'none';
    document.getElementById('actSlackWrap').style.display = (cond === 'slack') ? 'flex' : 'none';
  }

  function renderModalChecklist() {
    var box = document.getElementById('modalChecklistContainer');
    if (state.modalChecklist.length === 0) {
      box.innerHTML = '<div class="text-sm text-muted">Nenhum item no checklist. Adicione itens acima.</div>';
      return;
    }
    box.innerHTML = state.modalChecklist.map(function (item, idx) {
      return (
        '<div class="checklist-row' + (item.done ? ' done' : '') + '">' +
          '<label>' +
            '<input type="checkbox" data-ck-idx="' + idx + '"' + (item.done ? ' checked' : '') + '>' +
            '<span>' + escapeHtml(item.text) + '</span>' +
          '</label>' +
          '<button type="button" class="btn btn-danger-outline btn-xs" data-ck-del="' + idx + '">✕</button>' +
        '</div>'
      );
    }).join('');

    box.querySelectorAll('[data-ck-idx]').forEach(function (cb) {
      cb.addEventListener('change', function () {
        var i = parseInt(this.getAttribute('data-ck-idx'), 10);
        state.modalChecklist[i].done = this.checked;
        renderModalChecklist();
      });
    });
    box.querySelectorAll('[data-ck-del]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var i = parseInt(this.getAttribute('data-ck-del'), 10);
        state.modalChecklist.splice(i, 1);
        renderModalChecklist();
      });
    });
  }

  function readModalDraftActivity() {
    var presetId = document.getElementById('actPreset').value;
    var preset = TE.getPresetById(presetId);
    return {
      id: document.getElementById('actId').value || ('act_' + Date.now()),
      presetId: presetId,
      category: preset.category,
      title: document.getElementById('actTitle').value.trim() || preset.name,
      portId: document.getElementById('actPort').value,
      date: document.getElementById('actDate').value,
      startTime: document.getElementById('actStartTime').value,
      endTime: document.getElementById('actEndTime').value,
      team: document.getElementById('actTeam').value.trim(),
      status: document.getElementById('actStatus').value,
      criteria: {
        condition: document.getElementById('actCondition').value,
        minHeight: document.getElementById('actMinHeight').value !== '' ? parseFloat(document.getElementById('actMinHeight').value) : null,
        maxHeight: document.getElementById('actMaxHeight').value !== '' ? parseFloat(document.getElementById('actMaxHeight').value) : null,
        slackWindowMin: parseInt(document.getElementById('actSlackMin').value, 10) || 45,
        trend: document.getElementById('actTrend').value,
        daylightOnly: document.getElementById('actDaylightOnly').checked,
        safetyMargin: parseFloat(document.getElementById('actSafetyMargin').value) || 0
      },
      checklist: clone(state.modalChecklist),
      notes: document.getElementById('actNotes').value.trim()
    };
  }

  function updateModalLiveEval() {
    var draft = readModalDraftActivity();
    var pIdx = PORT_INDICES[draft.portId];
    var banner = document.getElementById('liveEvalBanner');
    if (!pIdx || !draft.date || !draft.startTime || !draft.endTime) {
      banner.className = 'live-eval-banner warning';
      banner.textContent = 'Informe porto, data, início e término para avaliar a maré.';
      return;
    }
    var ev = TE.evaluateActivity(draft, pIdx);
    var icon = ev.status === 'viable' ? '🟢' : (ev.status === 'warning' ? '🟡' : '🔴');
    banner.className = 'live-eval-banner ' + ev.status;
    banner.innerHTML =
      '<strong>' + icon + ' ' + ev.statusLabel.toUpperCase() + ':</strong> ' + escapeHtml(ev.summary) +
      ' <span class="mono">(Faixa prevista: ' + ev.minHeight.toFixed(2) + ' a ' + ev.maxHeight.toFixed(2) + ' m)</span>';
  }

  function applyPresetToModal(presetId, replaceChecklistAndTitle) {
    var pr = TE.getPresetById(presetId);
    var c = pr.defaultCriteria;
    document.getElementById('actCondition').value = c.condition;
    document.getElementById('actMinHeight').value = c.minHeight !== null ? c.minHeight : '';
    document.getElementById('actMaxHeight').value = c.maxHeight !== null ? c.maxHeight : '';
    document.getElementById('actSlackMin').value = c.slackWindowMin || 45;
    document.getElementById('actTrend').value = c.trend || 'any';
    document.getElementById('actDaylightOnly').checked = Boolean(c.daylightOnly);
    document.getElementById('actSafetyMargin').value = c.safetyMargin;

    if (replaceChecklistAndTitle) {
      if (!document.getElementById('actTitle').value.trim()) {
        document.getElementById('actTitle').value = pr.name;
      }
      state.modalChecklist = pr.defaultChecklist.map(function (t) { return { text: t, done: false }; });
      renderModalChecklist();
    }
    syncModalCriteriaVisibility();
    updateModalLiveEval();
  }

  function openActivityModal(activityId, prefill) {
    var modal = document.getElementById('activityModal');
    var existing = activityId ? state.activities.find(function (a) { return a.id === activityId; }) : null;

    if (existing) {
      document.getElementById('modalTitle').textContent = 'Editar Atividade / OS';
      document.getElementById('actId').value = existing.id;
      document.getElementById('actPreset').value = existing.presetId || 'personalizada';
      document.getElementById('actTitle').value = existing.title;
      document.getElementById('actPort').value = existing.portId;
      document.getElementById('actDate').value = existing.date;
      document.getElementById('actStartTime').value = existing.startTime;
      document.getElementById('actEndTime').value = existing.endTime;
      document.getElementById('actTeam').value = existing.team || '';
      document.getElementById('actStatus').value = existing.status || 'planejada';
      document.getElementById('actNotes').value = existing.notes || '';

      var c = TE.normalizeCriteria(existing.criteria);
      document.getElementById('actCondition').value = c.condition;
      document.getElementById('actMinHeight').value = c.minHeight !== null ? c.minHeight : '';
      document.getElementById('actMaxHeight').value = c.maxHeight !== null ? c.maxHeight : '';
      document.getElementById('actSlackMin').value = c.slackWindowMin;
      document.getElementById('actTrend').value = c.trend;
      document.getElementById('actDaylightOnly').checked = c.daylightOnly;
      document.getElementById('actSafetyMargin').value = c.safetyMargin;
      state.modalChecklist = clone(existing.checklist || []);
    } else {
      document.getElementById('modalTitle').textContent = 'Nova Atividade / Ordem de Serviço';
      document.getElementById('actId').value = '';
      var presetId = (prefill && prefill.presetId) || 'topografia_praia';
      var pr = TE.getPresetById(presetId);
      document.getElementById('actPreset').value = presetId;
      document.getElementById('actTitle').value = (prefill && prefill.title) || pr.name;
      document.getElementById('actPort').value = (prefill && prefill.portId) || state.portId;
      document.getElementById('actDate').value = (prefill && prefill.date) || state.date;
      document.getElementById('actStartTime').value = (prefill && prefill.startTime) || '08:00';
      document.getElementById('actEndTime').value = (prefill && prefill.endTime) || TE.minutesToTime(8 * 60 + pr.defaultDurationMin);
      document.getElementById('actTeam').value = '';
      document.getElementById('actStatus').value = 'planejada';
      document.getElementById('actNotes').value = '';

      if (prefill && prefill.criteria) {
        var cp = TE.normalizeCriteria(prefill.criteria);
        document.getElementById('actCondition').value = cp.condition;
        document.getElementById('actMinHeight').value = cp.minHeight !== null ? cp.minHeight : '';
        document.getElementById('actMaxHeight').value = cp.maxHeight !== null ? cp.maxHeight : '';
        document.getElementById('actSlackMin').value = cp.slackWindowMin;
        document.getElementById('actTrend').value = cp.trend;
        document.getElementById('actDaylightOnly').checked = cp.daylightOnly;
        document.getElementById('actSafetyMargin').value = cp.safetyMargin;
      } else {
        applyPresetToModal(presetId, false);
      }
      state.modalChecklist = pr.defaultChecklist.map(function (t) { return { text: t, done: false }; });

      // Se abriu sem prefill de horario, ja sugere o melhor horario do dia automaticamente
      if (!prefill || !prefill.startTime) {
        var draftForSug = readModalDraftActivity();
        var sug = TE.suggestBestSlotForDay(PORT_INDICES[draftForSug.portId], draftForSug.date, draftForSug.criteria, pr.defaultDurationMin);
        if (sug) {
          document.getElementById('actStartTime').value = sug.startTime;
          document.getElementById('actEndTime').value = sug.endTime;
        }
      }
    }

    syncModalCriteriaVisibility();
    renderModalChecklist();
    updateModalLiveEval();
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
  }

  function closeActivityModal() {
    var modal = document.getElementById('activityModal');
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
  }

  function toggleActivityDone(id) {
    var act = state.activities.find(function (a) { return a.id === id; });
    if (!act) return;
    act.status = act.status === 'concluida' ? 'planejada' : 'concluida';
    saveActivities(state.activities);
    renderAll();
    showToast('Status da atividade atualizado.');
  }

  function duplicateActivity(id) {
    var act = state.activities.find(function (a) { return a.id === id; });
    if (!act) return;
    var copy = clone(act);
    copy.id = 'act_' + Date.now();
    copy.title = act.title + ' (Cópia)';
    copy.status = 'planejada';
    state.activities.push(copy);
    saveActivities(state.activities);
    renderAll();
    showToast('Atividade duplicada.');
  }

  function deleteActivity(id) {
    if (!confirm('Deseja excluir esta atividade?')) return;
    state.activities = state.activities.filter(function (a) { return a.id !== id; });
    saveActivities(state.activities);
    renderAll();
    showToast('Atividade removida.');
  }

  // CSV & JSON Exports
  function downloadBlob(filename, content, mime) {
    var blob = new Blob([content], { type: mime });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function csvEscape(v) {
    var s = String(v == null ? '' : v);
    if (s.indexOf(';') !== -1 || s.indexOf('"') !== -1 || s.indexOf('\n') !== -1) {
      return '"' + s.replace(/"/g, '""') + '"';
    }
    return s;
  }

  function exportActivitiesCsv() {
    var header = ['Data', 'Inicio', 'Termino', 'Porto', 'Atividade', 'Categoria', 'Equipe', 'Status', 'Viabilidade', 'Mare_Min_m', 'Mare_Max_m', 'Criterio', 'Diagnostico'];
    var lines = [header.join(';')];
    state.activities.forEach(function (a) {
      lines.push([
        TE.formatDateBr(a.date),
        a.startTime,
        a.endTime,
        getPortName(a.portId),
        a.title,
        a.category,
        a.team || '',
        a.status,
        a._eval.statusLabel,
        a._eval.minHeight.toFixed(2),
        a._eval.maxHeight.toFixed(2),
        describeCriteria(a.criteria),
        a._eval.summary
      ].map(csvEscape).join(';'));
    });
    downloadBlob('cronograma_atividades_mare.csv', '\uFEFF' + lines.join('\r\n'), 'text/csv;charset=utf-8;');
    showToast('CSV de atividades exportado.');
  }

  function exportOfficialMonthCsv() {
    var pIdx = PORT_INDICES[state.portId];
    var port = pIdx.port;
    var year = state.tableYear;
    var month = state.tableMonth;
    var dim = TE.daysInMonth(year, month);
    var header = ['Data', 'DiaSemana', 'Extremo1', 'Extremo2', 'Extremo3', 'Extremo4', 'Min_m', 'Max_m', 'Amplitude_m', 'Regime'];
    var lines = [header.join(';')];
    for (var d = 1; d <= dim; d++) {
      var dStr = year + '-' + (month < 10 ? '0' + month : month) + '-' + (d < 10 ? '0' + d : d);
      var di = pIdx.daysMap[dStr];
      if (!di) continue;
      var evs = [];
      for (var i = 0; i < 4; i++) {
        evs.push(di.events[i] ? (di.events[i].type + ' ' + di.events[i].time + ' (' + di.events[i].height.toFixed(2) + 'm)') : '');
      }
      lines.push([
        TE.formatDateBr(dStr), di.weekday, evs[0], evs[1], evs[2], evs[3],
        di.min.toFixed(2), di.max.toFixed(2), di.range.toFixed(2), di.regime
      ].map(csvEscape).join(';'));
    }
    downloadBlob('tabua_' + port.id + '_' + year + '_' + (month < 10 ? '0' + month : month) + '.csv', '\uFEFF' + lines.join('\r\n'), 'text/csv;charset=utf-8;');
    showToast('Tábua mensal exportada em CSV.');
  }

  function syncTopSelectors() {
    document.getElementById('globalPortSelect').value = state.portId;
    document.getElementById('globalDateInput').value = state.date;
    state.calYear = parseInt(state.date.split('-')[0], 10);
    state.calMonth = parseInt(state.date.split('-')[1], 10);
    state.tableYear = state.calYear;
    state.tableMonth = state.calMonth;
    document.getElementById('calYearSelect').value = String(state.calYear);
    document.getElementById('calMonthSelect').value = String(state.calMonth);
    document.getElementById('tableYearSelect').value = String(state.tableYear);
    document.getElementById('tableMonthSelect').value = String(state.tableMonth);
  }

  function renderCurrentView() {
    if (state.view === 'dashboard') renderDashboard();
    else if (state.view === 'activities') renderActivitiesView();
    else if (state.view === 'calendar') renderCalendarAndComparison();
    else if (state.view === 'tables') renderOfficialTable();
  }

  function renderAll() {
    evaluateAllActivities();
    renderSidebarPorts();
    renderCurrentView();
  }

  function bindEvents() {
    document.querySelectorAll('.nav-item').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setView(this.getAttribute('data-view'));
      });
    });

    document.getElementById('btnToggleSidebar').addEventListener('click', function () {
      document.getElementById('sidebar').classList.toggle('open');
    });

    document.getElementById('globalPortSelect').addEventListener('change', function () {
      state.portId = this.value;
      renderAll();
    });

    document.getElementById('globalDateInput').addEventListener('change', function () {
      if (this.value && this.value >= MIN_DATE && this.value <= MAX_DATE) {
        state.date = this.value;
        syncTopSelectors();
        renderAll();
      }
    });

    document.getElementById('btnPrevDay').addEventListener('click', function () {
      state.date = TE.addDays(state.date, -1, MIN_DATE, MAX_DATE);
      syncTopSelectors();
      renderAll();
    });

    document.getElementById('btnNextDay').addEventListener('click', function () {
      state.date = TE.addDays(state.date, 1, MIN_DATE, MAX_DATE);
      syncTopSelectors();
      renderAll();
    });

    document.getElementById('btnToday').addEventListener('click', function () {
      state.date = getDefaultDate();
      syncTopSelectors();
      renderAll();
    });

    document.getElementById('chartPreviewSelect').addEventListener('change', function () {
      state.chartPreviewPresetId = this.value;
      renderDashboard();
    });

    ['btnNewActivitySidebar', 'btnNewActivityTop', 'btnNewActivityView'].forEach(function (id) {
      document.getElementById(id).addEventListener('click', function () {
        openActivityModal(null);
      });
    });

    document.getElementById('btnAddOnSelectedDay').addEventListener('click', function () {
      openActivityModal(null, { portId: state.portId, date: state.date });
    });

    // Filters
    document.getElementById('filterSearch').addEventListener('input', function () {
      state.filters.search = this.value;
      renderActivitiesView();
    });
    document.getElementById('filterPort').addEventListener('change', function () {
      state.filters.port = this.value;
      renderActivitiesView();
    });
    document.getElementById('filterStatus').addEventListener('change', function () {
      state.filters.status = this.value;
      renderActivitiesView();
    });
    document.getElementById('filterViability').addEventListener('change', function () {
      state.filters.viability = this.value;
      renderActivitiesView();
    });
    document.getElementById('filterCategory').addEventListener('change', function () {
      state.filters.category = this.value;
      renderActivitiesView();
    });

    // Activities actions
    document.getElementById('btnExportActivitiesCsv').addEventListener('click', exportActivitiesCsv);
    document.getElementById('btnRestoreSamples').addEventListener('click', function () {
      if (!confirm('Restaurar as 6 atividades de demonstração (substitui as atuais)?')) return;
      state.activities = createDefaultActivities();
      saveActivities(state.activities);
      renderAll();
      showToast('Exemplos restaurados.');
    });
    document.getElementById('btnClearActivities').addEventListener('click', function () {
      if (!confirm('Remover todas as atividades cadastradas?')) return;
      state.activities = [];
      saveActivities(state.activities);
      renderAll();
      showToast('Lista de atividades limpa.');
    });

    // Window Finder
    document.getElementById('wfPreset').addEventListener('change', function () {
      applyPresetToWindowFinder(this.value);
    });
    document.getElementById('wfCondition').addEventListener('change', syncWindowFinderFieldsVisibility);
    document.getElementById('windowFinderForm').addEventListener('submit', runWindowSearch);

    // Calendar & Tables
    document.getElementById('calYearSelect').addEventListener('change', function () {
      state.calYear = parseInt(this.value, 10);
      renderCalendarAndComparison();
    });
    document.getElementById('calMonthSelect').addEventListener('change', function () {
      state.calMonth = parseInt(this.value, 10);
      renderCalendarAndComparison();
    });
    document.getElementById('btnPrevMonth').addEventListener('click', function () {
      if (state.calMonth > 1) {
        state.calMonth -= 1;
      } else if (YEARS.indexOf(state.calYear - 1) !== -1) {
        state.calYear -= 1;
        state.calMonth = 12;
      }
      document.getElementById('calYearSelect').value = String(state.calYear);
      document.getElementById('calMonthSelect').value = String(state.calMonth);
      renderCalendarAndComparison();
    });
    document.getElementById('btnNextMonth').addEventListener('click', function () {
      if (state.calMonth < 12) {
        state.calMonth += 1;
      } else if (YEARS.indexOf(state.calYear + 1) !== -1) {
        state.calYear += 1;
        state.calMonth = 1;
      }
      document.getElementById('calYearSelect').value = String(state.calYear);
      document.getElementById('calMonthSelect').value = String(state.calMonth);
      renderCalendarAndComparison();
    });

    document.getElementById('tableYearSelect').addEventListener('change', function () {
      state.tableYear = parseInt(this.value, 10);
      renderOfficialTable();
    });
    document.getElementById('tableMonthSelect').addEventListener('change', function () {
      state.tableMonth = parseInt(this.value, 10);
      renderOfficialTable();
    });
    document.getElementById('tableRegimeFilter').addEventListener('change', renderOfficialTable);
    document.getElementById('tableMaxLowFilter').addEventListener('input', renderOfficialTable);
    document.getElementById('tableMinHighFilter').addEventListener('input', renderOfficialTable);
    document.getElementById('btnExportOfficialCsv').addEventListener('click', exportOfficialMonthCsv);

    // Modal
    document.getElementById('btnCloseModal').addEventListener('click', closeActivityModal);
    document.getElementById('btnCancelModal').addEventListener('click', closeActivityModal);
    document.getElementById('activityModal').addEventListener('click', function (ev) {
      if (ev.target === this) closeActivityModal();
    });

    document.getElementById('actPreset').addEventListener('change', function () {
      applyPresetToModal(this.value, true);
    });

    ['actPort', 'actDate', 'actStartTime', 'actEndTime', 'actCondition', 'actMinHeight', 'actMaxHeight', 'actSlackMin', 'actTrend', 'actSafetyMargin', 'actDaylightOnly'].forEach(function (id) {
      var node = document.getElementById(id);
      node.addEventListener('change', function () {
        if (id === 'actCondition') syncModalCriteriaVisibility();
        updateModalLiveEval();
      });
      node.addEventListener('input', updateModalLiveEval);
    });

    document.getElementById('btnSuggestBestSlot').addEventListener('click', function () {
      var draft = readModalDraftActivity();
      var pIdx = PORT_INDICES[draft.portId];
      var curDur = TE.timeToMinutes(draft.endTime) - TE.timeToMinutes(draft.startTime);
      if (curDur < 30) curDur = TE.getPresetById(draft.presetId).defaultDurationMin;
      var sug = TE.suggestBestSlotForDay(pIdx, draft.date, draft.criteria, curDur);
      if (sug) {
        document.getElementById('actStartTime').value = sug.startTime;
        document.getElementById('actEndTime').value = sug.endTime;
        updateModalLiveEval();
        showToast(sug.exactMatch
          ? 'Melhor horário sugerido: ' + sug.startTime + '–' + sug.endTime
          : 'Nenhuma janela perfeita hoje; sugerido menor conflito: ' + sug.startTime + '–' + sug.endTime);
      }
    });

    document.getElementById('btnAddChecklistItem').addEventListener('click', function () {
      var inp = document.getElementById('newChecklistItemText');
      var txt = inp.value.trim();
      if (!txt) return;
      state.modalChecklist.push({ text: txt, done: false });
      inp.value = '';
      renderModalChecklist();
    });

    document.getElementById('activityForm').addEventListener('submit', function (ev) {
      ev.preventDefault();
      var draft = readModalDraftActivity();
      if (TE.timeToMinutes(draft.endTime) <= TE.timeToMinutes(draft.startTime)) {
        showToast('O horário de término deve ser posterior ao início.');
        return;
      }
      var existingIdx = state.activities.findIndex(function (a) { return a.id === draft.id; });
      if (existingIdx >= 0) {
        state.activities[existingIdx] = draft;
        showToast('Atividade atualizada com sucesso.');
      } else {
        state.activities.push(draft);
        showToast('Nova atividade cadastrada.');
      }
      saveActivities(state.activities);
      closeActivityModal();
      renderAll();
    });

    // Print & Backup
    document.getElementById('btnPrintReport').addEventListener('click', function () {
      window.print();
    });

    document.getElementById('btnExportJson').addEventListener('click', function () {
      var payload = {
        exportedAt: new Date().toISOString(),
        app: 'Sistema de Planejamento de Atividades Costeiras (SPAC)',
        activities: state.activities
      };
      downloadBlob('backup_atividades_spac.json', JSON.stringify(payload, null, 2), 'application/json;charset=utf-8;');
      showToast('Backup JSON exportado.');
    });

    document.getElementById('inputImportJson').addEventListener('change', function () {
      var file = this.files && this.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function (e) {
        try {
          var parsed = JSON.parse(e.target.result);
          var list = Array.isArray(parsed) ? parsed : parsed.activities;
          if (!Array.isArray(list)) throw new Error('Formato inválido');
          state.activities = list;
          saveActivities(state.activities);
          renderAll();
          showToast('Backup importado (' + list.length + ' atividades).');
        } catch (err) {
          showToast('Erro ao importar JSON: arquivo inválido.');
        }
      };
      reader.readAsText(file, 'utf-8');
      this.value = '';
    });
  }

  function init() {
    populateStaticSelectors();
    syncTopSelectors();

    // Defaults for Window Finder
    document.getElementById('wfStartDate').value = state.date;
    document.getElementById('wfEndDate').value = TE.addDays(state.date, 14, MIN_DATE, MAX_DATE);
    applyPresetToWindowFinder('topografia_praia');

    bindEvents();
    renderAll();
    runWindowSearch();
  }

  init();
})();
