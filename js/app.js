(function () {
  'use strict';

  var TE = window.TideEngine;
  var ME = window.MonitoringEngine;
  var AE = window.AnalyticsEngine;
  var CR = window.ChartRenderer;
  var EM = window.ExportManager;
  var SE = window.ShareEngine;
  var STORAGE_KEY = 'coastal_mares_activities_v1';

  if (!window.TIDE_DATA || !TE || !CR) {
    document.body.innerHTML = '<div style="padding:24px;font-family:sans-serif">Erro ao carregar dados de maré (data/mares.js).</div>';
    return;
  }

  var TIDE_DATA = window.TIDE_DATA;
  var PORT_INDICES = TE.buildAllPortIndices(TIDE_DATA);
  var PORTS = TIDE_DATA.ports || [];
  var METEO_BY_PORT = (function () {
    var map = {};
    var list = (window.METEO_DATA && window.METEO_DATA.ports) || [];
    for (var i = 0; i < list.length; i++) {
      map[list[i].id] = list[i];
    }
    return map;
  }());
  var LIVE_METEO_KEY = 'spac_cptec_live_v1';
  var LIVE_METEO_TTL_MS = 3 * 60 * 60 * 1000;
  var liveFetchInFlight = {};
  var liveMeteoCache = (function () {
    try {
      var raw = localStorage.getItem(LIVE_METEO_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch (e) {
      return {};
    }
  }());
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

  function loadActivities() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          var cleaned = parsed.filter(function (item) {
            return !(item && typeof item.id === 'string' && item.id.indexOf('act_demo_') === 0);
          });
          if (cleaned.length !== parsed.length) {
            saveActivities(cleaned);
          }
          return cleaned;
        }
      }
    } catch (err) {
      console.warn('Falha ao ler localStorage:', err);
    }
    return [];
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
    lastWindowResults: [],
    selectedWindowIndices: {},
    lastWindowContext: null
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
      var mId = act.portId === 'natal' ? getActiveMeteoPortId('natal') : act.portId;
      var mInfo = getMergedDayMeteo(mId, act.date);
      act._eval = TE.evaluateActivityWithMeteo
        ? TE.evaluateActivityWithMeteo(act, pIdx, mInfo ? mInfo.day : null)
        : TE.evaluateActivity(act, pIdx);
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
    if (raw && raw.maxHs != null && raw.maxHs !== '') parts.push('Hs ≤ ' + Number(raw.maxHs).toFixed(1) + ' m');
    if (raw && raw.maxWind != null && raw.maxWind !== '') parts.push('Vento ≤ ' + Number(raw.maxWind).toFixed(0) + ' km/h');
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
    document.getElementById('expMonth').innerHTML = monthOpts;
    document.getElementById('expStartMonth').innerHTML = monthOpts;
    document.getElementById('expEndMonth').innerHTML = monthOpts;

    var yearOpts = YEARS.map(function (y) {
      return '<option value="' + y + '">' + y + '</option>';
    }).join('');
    document.getElementById('calYearSelect').innerHTML = yearOpts;
    document.getElementById('tableYearSelect').innerHTML = yearOpts;
    document.getElementById('expYear').innerHTML = yearOpts;
    document.getElementById('expStartYear').innerHTML = yearOpts;
    document.getElementById('expEndYear').innerHTML = yearOpts;

    document.getElementById('expPort').innerHTML = '<option value="all">Todos os portos (marés pelo porto ativo)</option>' + portOpts;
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
        closeMobileSidebar();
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
    tables: ['Tábua Oficial de Marés DHN', 'Consulta integral dos registros oficiais extraídos dos PDFs (2026–2027)'],
    analytics: ['Análise de Dados — Monitoramento Costeiro', 'Clima de ondas e ventos, matriz Hs × Tp, eventos de ressaca e operabilidade'],
    extremes: ['Eventos Extremos — Monitoramento Multi-Fenômeno', 'Alertas 6 dias, episódios de ressaca/tempestade, swell, ventos, chuva intensa e maré extrema'],
    monitoring: ['Monitoramento Costeiro — Periodização por Praia', 'Cadastro de praias/contratos, campanhas recorrentes e agendamento integrado em Atividades & OS']
  };

  function syncSidebarAria() {
    var btn = document.getElementById('btnToggleSidebar');
    var sidebar = document.getElementById('sidebar');
    var shell = document.querySelector('.app-shell');
    if (!btn || !sidebar || !shell) return;
    var expanded = window.innerWidth <= 820
      ? sidebar.classList.contains('open')
      : !shell.classList.contains('sidebar-collapsed');
    btn.setAttribute('aria-expanded', expanded ? 'true' : 'false');
  }

  function closeMobileSidebar() {
    var sidebar = document.getElementById('sidebar');
    var backdrop = document.getElementById('sidebarBackdrop');
    if (sidebar) sidebar.classList.remove('open');
    if (backdrop) backdrop.classList.remove('open');
    document.body.style.overflow = '';
    syncSidebarAria();
  }

  function toggleSidebar() {
    var sidebar = document.getElementById('sidebar');
    var backdrop = document.getElementById('sidebarBackdrop');
    var shell = document.querySelector('.app-shell');
    if (!sidebar || !shell) return;

    if (window.innerWidth <= 820) {
      var willOpen = !sidebar.classList.contains('open');
      if (willOpen) sidebar.scrollTop = 0;
      sidebar.classList.toggle('open', willOpen);
      if (backdrop) backdrop.classList.toggle('open', willOpen);
      document.body.style.overflow = willOpen ? 'hidden' : '';
      syncSidebarAria();
    } else {
      shell.classList.toggle('sidebar-collapsed');
      syncSidebarAria();
      setTimeout(function () {
        renderCurrentView();
      }, 240);
    }
  }

  var NAV_STATE_KEY = 'spac_nav_state_v1';

  function saveNavState() {
    try {
      localStorage.setItem(NAV_STATE_KEY, JSON.stringify({
        view: state.view,
        portId: state.portId,
        natalSector: state.natalSector || 'natal',
        date: state.date
      }));
    } catch (e) {
      // ignore storage quota/privacy errors
    }
    try {
      if (window.history && window.history.replaceState) {
        var newHash = '#' + state.view;
        if (window.location.hash !== newHash) {
          window.history.replaceState(null, '', newHash);
        }
      }
    } catch (e2) {
      // ignore file:// history restrictions
    }
  }

  function restoreNavState() {
    var saved = null;
    try {
      var raw = localStorage.getItem(NAV_STATE_KEY);
      if (raw) saved = JSON.parse(raw);
    } catch (e) {
      saved = null;
    }
    if (saved && saved.portId && PORT_INDICES[saved.portId]) {
      state.portId = saved.portId;
    }
    if (saved && (saved.natalSector === 'natal' || saved.natalSector === 'natal_ponta_negra')) {
      state.natalSector = saved.natalSector;
    }
    if (saved && saved.date && saved.date >= MIN_DATE && saved.date <= MAX_DATE) {
      state.date = saved.date;
      state.calYear = parseInt(state.date.split('-')[0], 10);
      state.calMonth = parseInt(state.date.split('-')[1], 10);
      state.tableYear = state.calYear;
      state.tableMonth = state.calMonth;
    }
    var hashView = (window.location && window.location.hash) ? window.location.hash.replace(/^#/, '') : '';
    if (hashView && VIEW_TITLES[hashView]) {
      state.view = hashView;
    } else if (saved && saved.view && VIEW_TITLES[saved.view]) {
      state.view = saved.view;
    }
  }

  function setView(viewName) {
    if (!VIEW_TITLES[viewName]) viewName = 'dashboard';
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
    saveNavState();
    closeMobileSidebar();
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

    // Meta Strip (with real astronomical Sun & Moon)
    var sunInfo = TE.computeSunTimes ? TE.computeSunTimes(state.date, port.id) : null;
    var moonInfo = TE.computeMoonPhase ? TE.computeMoonPhase(state.date) : null;
    document.getElementById('portMetaStrip').innerHTML =
      '<div class="port-meta-item"><strong>' + escapeHtml(port.name) + '</strong></div>' +
      '<div class="port-meta-item">Lat: <strong>' + escapeHtml(port.latitude) + '</strong> | Lon: <strong>' + escapeHtml(port.longitude) + '</strong></div>' +
      '<div class="port-meta-item">Carta: <strong>' + escapeHtml(port.chart) + '</strong> • NM: <strong>' + port.meanLevel.toFixed(2) + ' m</strong></div>' +
      (sunInfo ? '<div class="port-meta-item">☀ Sol: <strong>' + sunInfo.sunriseStr + '–' + sunInfo.sunsetStr + '</strong></div>' : '') +
      (moonInfo ? '<div class="port-meta-item">' + moonInfo.icon + ' <strong>' + escapeHtml(moonInfo.name) + '</strong> (' + moonInfo.illuminationPct + '%)</div>' : '');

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
    var extTh = (AE && AE.DEFAULT_EXTREME_THRESHOLDS_BY_PORT && AE.DEFAULT_EXTREME_THRESHOLDS_BY_PORT[state.portId]) || { tideMin: 2.55 };
    evBody.innerHTML = dayInfo.events.map(function (ev) {
      var rel = ev.height - port.meanLevel;
      var sign = rel >= 0 ? '+' : '';
      var badge = ev.type === 'PM'
        ? '<span class="badge badge-pm">▲ PM</span>'
        : '<span class="badge badge-bm">▼ BM</span>';
      var tideFlag = (ev.type === 'PM' && ev.height >= extTh.tideMin)
        ? renderExtParamFlag('Evento Extremo (Maré Extrema): PM ≥ ' + extTh.tideMin.toFixed(2) + ' m')
        : '';
      return (
        '<tr>' +
          '<td>' + badge + '</td>' +
          '<td class="mono">' + ev.time + '</td>' +
          '<td class="mono"><strong>' + ev.height.toFixed(2) + ' m</strong>' + tideFlag + '</td>' +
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

    renderDayMeteoPanel();
  }

  var AGITATION_CRITERIA_TIP =
    'Critério de Classificação (Agitação):\n' +
    '• Fraco: Hs < 1,50 m\n' +
    '• Moderado: 1,50 m ≤ Hs ≤ 2,50 m\n' +
    '• Forte: Hs > 2,50 m\n' +
    '(Na previsão ao vivo, usa classificação direta do CPTEC/INPE)';

  function formatAgitationBadge(ag) {
    if (!ag || ag === '-') return '<span class="text-muted">—</span>';
    var key = String(ag).toLowerCase();
    var tipAttr = ' data-tooltip="' + escapeHtml(AGITATION_CRITERIA_TIP) + '" aria-label="' + escapeHtml(AGITATION_CRITERIA_TIP) + '"';
    if (key.indexOf('forte') !== -1) return '<span class="badge badge-agitation-forte agitation-tip-trigger"' + tipAttr + '>Forte</span>';
    if (key.indexOf('moderado') !== -1) return '<span class="badge badge-agitation-moderado agitation-tip-trigger"' + tipAttr + '>Moderado</span>';
    return '<span class="badge badge-agitation-fraco agitation-tip-trigger"' + tipAttr + '>' + escapeHtml(ag) + '</span>';
  }

  function getTodayLocalIso() {
    var now = new Date();
    var y = now.getFullYear();
    var m = now.getMonth() + 1;
    var d = now.getDate();
    return y + '-' + (m < 10 ? '0' + m : m) + '-' + (d < 10 ? '0' + d : d);
  }

  function isDateInCptecLiveWindow(dateStr) {
    var diff = TE.dateToDayIndex(dateStr) - TE.dateToDayIndex(getTodayLocalIso());
    return diff >= -1 && diff <= 6;
  }

  function isLiveCacheFresh(portId) {
    var entry = liveMeteoCache[portId];
    if (!entry || !entry.fetchedAt) return false;
    var ts = Date.parse(entry.fetchedAt);
    return !isNaN(ts) && (Date.now() - ts) < LIVE_METEO_TTL_MS;
  }

  function getActiveMeteoPortId(portId) {
    var pid = portId || state.portId;
    if (pid === 'natal' && state.natalSector === 'natal_ponta_negra' && METEO_BY_PORT.natal_ponta_negra) {
      return 'natal_ponta_negra';
    }
    return pid;
  }

  function syncNatalSectorUI() {
    var isNatal = state.portId === 'natal';
    var sel1 = document.getElementById('natalSectorSelect');
    var sel2 = document.getElementById('anNatalSectorSelect');
    var sel3 = document.getElementById('extNatalSectorSelect');
    if (sel1) {
      sel1.style.display = isNatal ? '' : 'none';
      sel1.value = state.natalSector || 'natal';
    }
    if (sel2) {
      sel2.style.display = isNatal ? '' : 'none';
      sel2.value = state.natalSector || 'natal';
    }
    if (sel3) {
      sel3.style.display = isNatal ? '' : 'none';
      sel3.value = state.natalSector || 'natal';
    }
  }

  function getMergedDayMeteo(portId, dateStr) {
    var basePort = METEO_BY_PORT[portId];
    var baseDay = basePort && basePort.days ? basePort.days[dateStr] : null;
    var livePort = liveMeteoCache[portId];
    var liveDay = (livePort && livePort.days && livePort.days[dateStr]) ? livePort.days[dateStr] : null;

    if (liveDay && (!baseDay || (baseDay.waveSource || '').indexOf('CPTEC/INPE') === -1 || !baseDay.hsMax)) {
      return { port: basePort, day: liveDay, isLive: true };
    }
    if (baseDay && liveDay) {
      var copy = clone(baseDay);
      if (liveDay.condicaoDesc) copy.condicaoDesc = liveDay.condicaoDesc;
      if (copy.tempMin == null && liveDay.tempMin != null) copy.tempMin = liveDay.tempMin;
      if (copy.tempMax == null && liveDay.tempMax != null) copy.tempMax = liveDay.tempMax;
      if (copy.windMax == null && liveDay.windMax != null) copy.windMax = liveDay.windMax;
      if (copy.windDirDom === '-' && liveDay.windDirDom !== '-') copy.windDirDom = liveDay.windDirDom;
      if (Array.isArray(copy.slots) && Array.isArray(liveDay.slots)) {
        copy.slots = copy.slots.map(function (s, idx) {
          var ls = liveDay.slots[idx];
          if (!ls) return s;
          var mergedSlot = clone(s);
          if (mergedSlot.hs == null && ls.hs != null) {
            mergedSlot.hs = ls.hs;
            mergedSlot.waveDir = ls.waveDir;
            mergedSlot.agitation = ls.agitation;
          }
          if (mergedSlot.wind == null && ls.wind != null) {
            mergedSlot.wind = ls.wind;
            mergedSlot.windDir = ls.windDir;
          }
          return mergedSlot;
        });
      }
      return { port: basePort, day: copy, isLive: false };
    }
    return { port: basePort, day: baseDay, isLive: false };
  }

  function renderExtParamFlag(tooltipText, alignRight) {
    return ' <span class="agitation-tip-trigger ext-param-flag' + (alignRight ? ' tip-right' : '') + '" tabindex="0" data-tooltip="' +
      escapeHtml(tooltipText) + '" aria-label="' + escapeHtml(tooltipText) +
      '"><span class="ext-tip-icon">!</span></span>';
  }

  function renderDayMeteoPanel() {
    var badgeEl = document.getElementById('meteoSourceBadge');
    var subEl = document.getElementById('meteoCardSubtitle');
    var kpisEl = document.getElementById('meteoKpis');
    var slotsEl = document.getElementById('meteoSlotsContainer');
    if (!badgeEl || !kpisEl || !slotsEl) return;

    syncNatalSectorUI();
    var meteoPortId = getActiveMeteoPortId(state.portId);
    // Busca automatica silenciosa somente via CPTEC/INPE quando a data esta no horizonte de 6 dias
    if (isDateInCptecLiveWindow(state.date) && !isLiveCacheFresh(meteoPortId) && !liveFetchInFlight[meteoPortId]) {
      fetchLiveCptecForPort(meteoPortId, { silent: true });
    }

    var info = getMergedDayMeteo(meteoPortId, state.date);
    var mPort = info.port;
    var day = info.day;
    var portName = (mPort && mPort.shortName) ? mPort.shortName : getPortName(state.portId);

    if (!day) {
      badgeEl.className = 'meteo-source-badge';
      badgeEl.textContent = 'Sem cobertura nesta data';
      subEl.textContent = portName + ' • ' + TE.formatDateBr(state.date);
      kpisEl.innerHTML = '';
      var rangeTxt = mPort && mPort.stats ? (TE.formatDateBr(mPort.stats.minDate) + ' a ' + TE.formatDateBr(mPort.stats.maxDate)) : '2026';
      slotsEl.innerHTML = '<div class="empty-state">Sem dados históricos/previsão para esta data (cobertura local: ' + rangeTxt + '). Para datas dos próximos 6 dias, clique em <strong>↻ Previsão CPTEC Ao Vivo</strong>.</div>';
      return;
    }

    var isLive = info.isLive;
    var isFallback = !isLive && day.waveSource && day.waveSource.indexOf('Open-Meteo') !== -1;
    badgeEl.className = 'meteo-source-badge' + (isLive ? ' live' : (isFallback ? ' fallback' : ''));
    badgeEl.textContent = isLive ? 'CPTEC/INPE Ao Vivo' : (day.waveSource || 'CPTEC/INPE');

    var gridInfo = mPort ? ('Ponto grade WW3: ' + mPort.ww3Lat + '°, ' + mPort.ww3Lon + '°') : '';
    subEl.textContent = portName + ' • ' + TE.formatDateBr(state.date) + (gridInfo ? ' • ' + gridInfo : '');

    var hsStr = day.hsMax != null ? (day.hsMin.toFixed(2) + '–' + day.hsMax.toFixed(2) + ' m') : '—';
    var tpStr = day.tpMean != null ? ('Tp méd. ' + day.tpMean.toFixed(1) + ' s • Dir ' + day.waveDirDom) : (day.waveDirDom !== '-' ? 'Dir ' + day.waveDirDom : 'Sem dado de onda');
    var windStr = day.windMax != null ? (day.windMax.toFixed(1) + ' km/h') : '—';
    var gustStr = day.gustMax != null ? ('Rajada até ' + day.gustMax.toFixed(1) + ' km/h • ' + day.windDirDom) : (day.windDirDom !== '-' ? 'Dir ' + day.windDirDom : '—');
    var rainStr = day.rainMm != null ? (day.rainMm.toFixed(1) + ' mm') : '—';
    var tempStr = (day.tempMin != null && day.tempMax != null) ? (day.tempMin.toFixed(1) + '° – ' + day.tempMax.toFixed(1) + '°C') : '—';

    kpisEl.innerHTML =
      '<div class="meteo-kpi-box">' +
        '<div class="meteo-kpi-label">Onda Significativa (Hs)</div>' +
        '<div class="meteo-kpi-val mono">' + hsStr + '</div>' +
        '<div class="meteo-kpi-sub">' + escapeHtml(tpStr) + '</div>' +
      '</div>' +
      '<div class="meteo-kpi-box">' +
        '<div class="meteo-kpi-label">Vento Máximo (10m)</div>' +
        '<div class="meteo-kpi-val mono">' + windStr + '</div>' +
        '<div class="meteo-kpi-sub">' + escapeHtml(gustStr) + '</div>' +
      '</div>' +
      '<div class="meteo-kpi-box">' +
        '<div class="meteo-kpi-label">Precipitação Diária</div>' +
        '<div class="meteo-kpi-val mono">' + rainStr + '</div>' +
        '<div class="meteo-kpi-sub">' + escapeHtml(day.condicaoDesc || 'Acumulado em 24h') + '</div>' +
      '</div>' +
      '<div class="meteo-kpi-box">' +
        '<div class="meteo-kpi-label"><span class="agitation-tip-trigger" tabindex="0" data-tooltip="' + escapeHtml(AGITATION_CRITERIA_TIP) + '" aria-label="' + escapeHtml(AGITATION_CRITERIA_TIP) + '">Agitação &amp; Temperatura <span class="info-tip-icon">i</span></span></div>' +
        '<div class="meteo-kpi-val">' + formatAgitationBadge(day.agitation) + '</div>' +
        '<div class="meteo-kpi-sub mono">' + tempStr + '</div>' +
      '</div>';

    var extTh = (AE && AE.DEFAULT_EXTREME_THRESHOLDS_BY_PORT && AE.DEFAULT_EXTREME_THRESHOLDS_BY_PORT[state.portId]) ||
      { hsMin: 2.15, tpMin: 13.5, windMin: 35, gustMin: 60, rainMin: 25, tideMin: 2.55 };
    var dayRainExtreme = day.rainMm != null && day.rainMm >= extTh.rainMin;

    var rowsHtml = (day.slots || []).map(function (s) {
      var hsFlag = (s.hs != null && s.hs >= extTh.hsMin)
        ? renderExtParamFlag('Evento Extremo (Ressaca): Hs ≥ ' + extTh.hsMin.toFixed(2) + ' m')
        : '';
      var tpFlag = (s.tp != null && s.tp >= extTh.tpMin)
        ? renderExtParamFlag('Evento Extremo (Swell): Tp ≥ ' + extTh.tpMin.toFixed(1) + ' s')
        : '';
      var windFlag = (s.wind != null && s.wind >= extTh.windMin)
        ? renderExtParamFlag('Evento Extremo (Vento Forte): Vento ≥ ' + extTh.windMin + ' km/h')
        : '';
      var gustFlag = (s.gust != null && s.gust >= extTh.gustMin)
        ? renderExtParamFlag('Evento Extremo (Rajada Forte): Rajada ≥ ' + extTh.gustMin + ' km/h', true)
        : '';
      var rainFlag = (dayRainExtreme && s.rain != null && s.rain > 0)
        ? renderExtParamFlag('Evento Extremo (Chuva Intensa): Acumulado diário ' + day.rainMm.toFixed(1) + ' mm (≥ ' + extTh.rainMin + ' mm)', true)
        : '';
      return (
        '<tr>' +
          '<td class="mono"><strong>' + escapeHtml(s.time) + '</strong></td>' +
          '<td class="mono">' + (s.hs != null ? s.hs.toFixed(2) + ' m' + hsFlag : '—') + '</td>' +
          '<td class="mono">' + (s.tp != null ? s.tp.toFixed(1) + ' s' + tpFlag : '—') + '</td>' +
          '<td class="mono">' + escapeHtml(s.waveDir || '—') + '</td>' +
          '<td>' + formatAgitationBadge(s.agitation) + '</td>' +
          '<td class="mono">' + (s.wind != null ? s.wind.toFixed(1) + ' km/h' + windFlag : '—') + '</td>' +
          '<td class="mono">' + (s.gust != null ? s.gust.toFixed(1) + ' km/h' + gustFlag : '—') + '</td>' +
          '<td class="mono">' + escapeHtml(s.windDir || '—') + '</td>' +
          '<td class="mono">' + (s.rain != null ? s.rain.toFixed(1) + ' mm' + rainFlag : '—') + '</td>' +
        '</tr>'
      );
    }).join('');

    slotsEl.innerHTML =
      '<table class="data-table">' +
        '<thead><tr>' +
          '<th>Hora (UTC-03)</th><th>Hs</th><th>Tp</th><th>Dir. Onda</th><th><span class="agitation-tip-trigger" tabindex="0" data-tooltip="' + escapeHtml(AGITATION_CRITERIA_TIP) + '" aria-label="' + escapeHtml(AGITATION_CRITERIA_TIP) + '">Agitação <span class="info-tip-icon">i</span></span></th><th>Vento</th><th>Rajada</th><th>Dir. Vento</th><th>Chuva</th>' +
        '</tr></thead>' +
        '<tbody>' + rowsHtml + '</tbody>' +
      '</table>' +
      '<div class="meteo-meta-note">Fonte ondas: <strong>' + escapeHtml(isLive ? 'CPTEC/INPE Ao Vivo (BrasilAPI)' : day.waveSource) + '</strong> • Dados de vento/chuva/temp.: ERA5/Open-Meteo (histórico) e CPTEC/INPE (ao vivo).</div>';
  }

  function convertUtcHourToLocalDateTime(dateIso, horaStr) {
    var hrUtc = parseInt(String(horaStr).slice(0, 2), 10);
    if (isNaN(hrUtc)) return null;
    var localHr = hrUtc - 3;
    var targetDate = dateIso;
    if (localHr < 0) {
      localHr += 24;
      targetDate = TE.addDays(dateIso, -1);
    }
    var hh = (localHr < 10 ? '0' + localHr : String(localHr)) + ':00';
    return { date: targetDate, time: hh };
  }

  function fetchLiveCptecForPort(portId, options) {
    var silent = Boolean(options && options.silent);
    var mPort = METEO_BY_PORT[portId];
    var cityId = mPort ? mPort.cptecCityId : ({ areia_branca: 612, natal: 235, recife: 239 }[portId]);
    if (!cityId || liveFetchInFlight[portId]) return;

    liveFetchInFlight[portId] = true;
    var btn = document.getElementById('btnRefreshCptecLive');
    btn.disabled = true;
    btn.textContent = '↻ Consultando CPTEC...';

    var ondasUrl = 'https://brasilapi.com.br/api/cptec/v1/ondas/' + cityId + '/6';
    var climaUrl = 'https://brasilapi.com.br/api/cptec/v1/clima/previsao/' + cityId + '/6';

    Promise.all([
      fetch(ondasUrl).then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }),
      fetch(climaUrl).then(function (r) { return r.ok ? r.json() : null; }).catch(function () { return null; })
    ]).then(function (pair) {
      var ondasRes = pair[0];
      var climaRes = pair[1];
      var climaByDate = {};
      if (climaRes && Array.isArray(climaRes.clima)) {
        climaRes.clima.forEach(function (c) { climaByDate[c.data] = c; });
      }

      var daysMap = {};
      var arrOndas = (ondasRes && Array.isArray(ondasRes.ondas)) ? ondasRes.ondas : [];
      arrOndas.forEach(function (dObj) {
        (dObj.dados_ondas || []).forEach(function (item) {
          var conv = convertUtcHourToLocalDateTime(dObj.data, item.hora);
          if (!conv) return;
          if (!daysMap[conv.date]) {
            daysMap[conv.date] = { slotsByTime: {} };
          }
          var hs = typeof item.altura_onda === 'number' ? item.altura_onda : null;
          var wind = typeof item.vento === 'number' ? item.vento : null;
          daysMap[conv.date].slotsByTime[conv.time] = {
            time: conv.time,
            hs: hs,
            tp: null,
            waveDir: item.direcao_onda || '-',
            agitation: item.agitation || '-',
            wind: wind,
            gust: null,
            windDir: item.direcao_vento || '-',
            rain: null
          };
        });
      });

      var slotTimes = ['00:00', '03:00', '06:00', '09:00', '12:00', '15:00', '18:00', '21:00'];
      var finalDays = {};
      Object.keys(daysMap).forEach(function (dStr) {
        var sMap = daysMap[dStr].slotsByTime;
        var slots = slotTimes.map(function (t) {
          return sMap[t] || { time: t, hs: null, tp: null, waveDir: '-', agitation: '-', wind: null, gust: null, windDir: '-', rain: null };
        });
        var hsList = slots.map(function (x) { return x.hs; }).filter(function (v) { return v != null; });
        var wList = slots.map(function (x) { return x.wind; }).filter(function (v) { return v != null; });
        var cl = climaByDate[dStr];
        if (!hsList.length && !cl) return;

        var hsMax = hsList.length ? Math.max.apply(null, hsList) : null;
        var hsMin = hsList.length ? Math.min.apply(null, hsList) : null;
        var agList = slots.map(function (x) { return x.agitation; }).filter(function (v) { return v && v !== '-'; });
        var agVal = agList.indexOf('Forte') !== -1 ? 'Forte' : (agList.indexOf('Moderado') !== -1 ? 'Moderado' : (agList[0] || '-'));
        var wDir0 = (slots.find(function (x) { return x.waveDir !== '-'; }) || {}).waveDir || '-';
        var windDir0 = (slots.find(function (x) { return x.windDir !== '-'; }) || {}).windDir || '-';

        finalDays[dStr] = {
          date: dStr,
          waveSource: 'CPTEC/INPE Ao Vivo',
          hsMin: hsMin,
          hsMax: hsMax,
          tpMean: null,
          waveDirDom: wDir0,
          agitation: agVal,
          windMax: wList.length ? Math.max.apply(null, wList) : null,
          gustMax: null,
          windDirDom: windDir0,
          rainMm: null,
          tempMin: cl && typeof cl.min === 'number' ? cl.min : null,
          tempMax: cl && typeof cl.max === 'number' ? cl.max : null,
          condicaoDesc: cl ? cl.condicao_desc : '',
          slots: slots
        };
      });

      liveMeteoCache[portId] = { fetchedAt: new Date().toISOString(), days: finalDays };
      try { localStorage.setItem(LIVE_METEO_KEY, JSON.stringify(liveMeteoCache)); } catch (e) {}
      renderDayMeteoPanel();
      if (!silent) {
        showToast('Previsão CPTEC/INPE ao vivo atualizada para ' + getPortName(portId) + '!');
      }
    }).catch(function (err) {
      if (!silent) {
        showToast('Não foi possível consultar o CPTEC ao vivo agora (' + (err && err.message ? err.message : 'offline') + ').');
      }
    }).finally(function () {
      delete liveFetchInFlight[portId];
      btn.disabled = false;
      btn.textContent = '↻ Previsão CPTEC Ao Vivo';
    });
  }

  function exportMeteoMonthCsv() {
    var mPort = METEO_BY_PORT[getActiveMeteoPortId(state.portId)];
    if (!mPort || !mPort.days) {
      showToast('Sem dados meteo-oceanográficos carregados.');
      return;
    }
    var ym = state.date.slice(0, 7);
    var dates = Object.keys(mPort.days).filter(function (d) { return d.indexOf(ym) === 0; }).sort();
    if (!dates.length) {
      showToast('Sem registros meteo-oceanográficos para ' + ym + '.');
      return;
    }
    var header = ['Data', 'Hora_UTC-03', 'Porto', 'Fonte_Ondas', 'Hs_m', 'Tp_s', 'Dir_Onda', 'Agitacao', 'Vento_kmh', 'Rajada_kmh', 'Dir_Vento', 'Chuva_mm', 'Temp_C'];
    var lines = [header.join(';')];
    dates.forEach(function (d) {
      var day = mPort.days[d];
      (day.slots || []).forEach(function (s) {
        lines.push([
          TE.formatDateBr(d), s.time, mPort.shortName, day.waveSource,
          s.hs != null ? s.hs.toFixed(2) : '',
          s.tp != null ? s.tp.toFixed(1) : '',
          s.waveDir || '', s.agitation || '',
          s.wind != null ? s.wind.toFixed(1) : '',
          s.gust != null ? s.gust.toFixed(1) : '',
          s.windDir || '',
          s.rain != null ? s.rain.toFixed(2) : '',
          s.temp != null ? s.temp.toFixed(1) : ''
        ].map(csvEscape).join(';'));
      });
    });
    downloadBlob('meteo_cptec_' + state.portId + '_' + ym.replace('-', '_') + '.csv', '\uFEFF' + lines.join('\r\n'), 'text/csv;charset=utf-8;');
    showToast('Histórico meteo-oceanográfico de ' + ym + ' exportado em CSV.');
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
  function getFilteredActivities() {
    var f = state.filters;
    var q = f.search.trim().toLowerCase();
    return state.activities.filter(function (a) {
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
  }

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

    var filtered = getFilteredActivities();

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
          '<td title="' + escapeHtml(a._eval.summary) + '">' + formatViabilityBadge(a._eval) + '</td>' +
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
    document.getElementById('batchTitle').value = pr.name;
    syncWindowFinderFieldsVisibility();
  }

  function updateBatchSelectionUi() {
    var keys = Object.keys(state.selectedWindowIndices).filter(function (k) {
      return state.selectedWindowIndices[k];
    });
    var count = keys.length;
    document.getElementById('wfSelectedCount').textContent = count + ' selecionada(s)';
    var btn = document.getElementById('btnScheduleBatch');
    btn.textContent = '📅 Agendar Lote (' + count + ')';
    btn.disabled = count === 0;

    var selectAllCb = document.getElementById('wfSelectAll');
    if (selectAllCb) {
      selectAllCb.checked = state.lastWindowResults.length > 0 && count === state.lastWindowResults.length;
    }

    var rowChecks = document.querySelectorAll('.wf-row-check');
    for (var i = 0; i < rowChecks.length; i++) {
      var idxStr = rowChecks[i].getAttribute('data-wf-idx');
      var checked = Boolean(state.selectedWindowIndices[idxStr]);
      rowChecks[i].checked = checked;
      var tr = rowChecks[i].closest('tr');
      if (tr) tr.classList.toggle('row-selected', checked);
    }
  }

  function scheduleSelectedWindowsBatch() {
    var ctx = state.lastWindowContext;
    if (!ctx || !state.lastWindowResults.length) return;
    var selectedIndices = Object.keys(state.selectedWindowIndices)
      .filter(function (k) { return state.selectedWindowIndices[k]; })
      .map(function (k) { return parseInt(k, 10); })
      .sort(function (a, b) { return a - b; });

    if (selectedIndices.length === 0) {
      showToast('Selecione ao menos uma janela para agendar em lote.');
      return;
    }

    var pr = TE.getPresetById(ctx.presetId);
    var baseTitle = document.getElementById('batchTitle').value.trim() || pr.name;
    var team = document.getElementById('batchTeam').value.trim();
    var slotMode = document.getElementById('batchSlotMode').value;
    var status = document.getElementById('batchStatus').value;
    var notes = document.getElementById('batchNotes').value.trim();
    var useNumbering = document.getElementById('batchNumbering').checked;
    var pIdx = PORT_INDICES[ctx.portId];
    var total = selectedIndices.length;
    var padLen = String(total).length < 2 ? 2 : String(total).length;
    var baseTs = Date.now();

    for (var i = 0; i < total; i++) {
      var win = state.lastWindowResults[selectedIndices[i]];
      if (!win) continue;
      var slot = TE.pickSubSlotInWindow(pIdx, win, ctx.criteria, ctx.minDur, slotMode);
      var numStr = String(i + 1);
      while (numStr.length < padLen) numStr = '0' + numStr;
      var title = (useNumbering && total > 1) ? (numStr + '/' + total + ' — ' + baseTitle) : baseTitle;

      state.activities.push({
        id: 'act_batch_' + baseTs + '_' + i,
        presetId: ctx.presetId,
        category: pr.category,
        title: title,
        portId: ctx.portId,
        date: win.date,
        startTime: slot.startTime,
        endTime: slot.endTime,
        team: team,
        status: status,
        criteria: clone(ctx.criteria),
        checklist: pr.defaultChecklist.map(function (txt) { return { text: txt, done: false }; }),
        notes: notes
      });
    }

    saveActivities(state.activities);
    state.selectedWindowIndices = {};
    renderAll();
    updateBatchSelectionUi();
    showToast(total + ' atividade(s) agendada(s) em lote em ' + pIdx.port.shortName + '!');
  }

  function runWindowSearch(evt) {
    if (evt) evt.preventDefault();
    var portId = document.getElementById('wfPort').value;
    var presetId = document.getElementById('wfPreset').value;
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
    state.selectedWindowIndices = {};
    state.lastWindowContext = {
      portId: portId,
      presetId: presetId,
      criteria: criteria,
      minDur: minDur
    };

    var idealCount = results.filter(function (r) { return r.quality === 'ideal'; }).length;
    document.getElementById('wfResultsSummary').innerHTML =
      '<div class="live-eval-banner ' + (results.length > 0 ? 'viable' : 'warning') + '">' +
        '<strong>' + results.length + ' janela(s) encontrada(s)</strong> em ' + escapeHtml(pIdx.port.shortName) +
        ' entre ' + TE.formatDateBr(startDate) + ' e ' + TE.formatDateBr(endDate) +
        ' (' + idealCount + ' com folga integral acima da margem de segurança).' +
      '</div>';

    var batchPanel = document.getElementById('wfBatchPanel');
    var container = document.getElementById('wfResultsContainer');
    if (results.length === 0) {
      batchPanel.style.display = 'none';
      container.innerHTML = '<div class="empty-state">Nenhuma janela atende simultaneamente a todos os critérios neste intervalo. Experimente reduzir a duração mínima ou ajustar o limite de altura.</div>';
      return;
    }

    batchPanel.style.display = 'block';
    updateBatchSelectionUi();

    var rowsHtml = results.map(function (w, idx) {
      var qBadge = w.quality === 'ideal'
        ? '<span class="badge badge-viable">🟢 Folga Segura</span>'
        : '<span class="badge badge-warning">🟡 Margem Justa</span>';
      return (
        '<tr>' +
          '<td style="text-align:center"><input type="checkbox" class="wf-row-check" data-wf-idx="' + idx + '" aria-label="Selecionar janela de ' + TE.formatDateBr(w.date) + '"></td>' +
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
        '<thead><tr><th style="width:36px;text-align:center"><input type="checkbox" id="wfSelectAll" aria-label="Selecionar todas"></th><th>Data</th><th>Janela</th><th>Duração</th><th>Faixa de Maré</th><th>Regime</th><th>Qualidade</th><th>Ação</th></tr></thead>' +
        '<tbody>' + rowsHtml + '</tbody>' +
      '</table>';

    document.getElementById('wfSelectAll').addEventListener('change', function () {
      var chk = this.checked;
      state.selectedWindowIndices = {};
      if (chk) {
        for (var k = 0; k < state.lastWindowResults.length; k++) {
          state.selectedWindowIndices[String(k)] = true;
        }
      }
      updateBatchSelectionUi();
    });

    container.querySelectorAll('.wf-row-check').forEach(function (cb) {
      cb.addEventListener('change', function () {
        state.selectedWindowIndices[this.getAttribute('data-wf-idx')] = this.checked;
        updateBatchSelectionUi();
      });
    });

    container.querySelectorAll('[data-wf-schedule]').forEach(function (btn) {
      btn.addEventListener('click', function () {
        var win = state.lastWindowResults[parseInt(this.getAttribute('data-wf-schedule'), 10)];
        var slotMode = document.getElementById('batchSlotMode').value || 'full';
        var slot = TE.pickSubSlotInWindow(pIdx, win, criteria, minDur, slotMode);
        openActivityModal(null, {
          presetId: presetId,
          portId: portId,
          date: win.date,
          startTime: slot.startTime,
          endTime: slot.endTime,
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
        safetyMargin: parseFloat(document.getElementById('actSafetyMargin').value) || 0,
        maxHs: document.getElementById('actMaxHs').value !== '' ? parseFloat(document.getElementById('actMaxHs').value) : null,
        maxWind: document.getElementById('actMaxWind').value !== '' ? parseFloat(document.getElementById('actMaxWind').value) : null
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
      document.getElementById('actMaxHs').value = (existing.criteria && existing.criteria.maxHs != null) ? existing.criteria.maxHs : '';
      document.getElementById('actMaxWind').value = (existing.criteria && existing.criteria.maxWind != null) ? existing.criteria.maxWind : '';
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

  // CALENDAR EXPORT (EXCEL .XLSX & PDF)
  function getExportScopedActivities() {
    var respect = document.getElementById('expRespectFilters').checked;
    var base = respect ? getFilteredActivities() : state.activities.slice();
    var expPort = document.getElementById('expPort').value;
    if (expPort !== 'all') {
      base = base.filter(function (a) { return a.portId === expPort; });
    }
    return base;
  }

  function resolveExportMonths(scopedActivities) {
    var scope = document.getElementById('expScope').value;
    if (scope === 'month') {
      return [{
        year: parseInt(document.getElementById('expYear').value, 10),
        month: parseInt(document.getElementById('expMonth').value, 10)
      }];
    }
    if (scope === 'activities_months') {
      var seen = {};
      var list = [];
      scopedActivities.forEach(function (a) {
        var ym = a.date.slice(0, 7);
        if (!seen[ym]) {
          seen[ym] = true;
          var parts = ym.split('-');
          list.push({ year: parseInt(parts[0], 10), month: parseInt(parts[1], 10) });
        }
      });
      list.sort(function (a, b) { return (a.year * 100 + a.month) - (b.year * 100 + b.month); });
      if (list.length === 0) {
        return [{
          year: parseInt(document.getElementById('expYear').value, 10),
          month: parseInt(document.getElementById('expMonth').value, 10)
        }];
      }
      return list;
    }
    // range
    var sy = parseInt(document.getElementById('expStartYear').value, 10);
    var sm = parseInt(document.getElementById('expStartMonth').value, 10);
    var ey = parseInt(document.getElementById('expEndYear').value, 10);
    var em = parseInt(document.getElementById('expEndMonth').value, 10);
    var startNum = sy * 12 + (sm - 1);
    var endNum = ey * 12 + (em - 1);
    if (endNum < startNum) {
      var tmp = startNum;
      startNum = endNum;
      endNum = tmp;
    }
    var rangeList = [];
    for (var n = startNum; n <= endNum && rangeList.length < 24; n++) {
      rangeList.push({ year: Math.floor(n / 12), month: (n % 12) + 1 });
    }
    return rangeList;
  }

  function updateExportModalUi() {
    var fmt = document.getElementById('expFormat').value;
    var scope = document.getElementById('expScope').value;

    document.getElementById('expSingleMonthWrap').style.display = scope === 'month' ? 'flex' : 'none';
    document.getElementById('expSingleYearWrap').style.display = scope === 'month' ? 'flex' : 'none';
    document.getElementById('expRangeStartWrap').style.display = scope === 'range' ? 'flex' : 'none';
    document.getElementById('expRangeEndWrap').style.display = scope === 'range' ? 'flex' : 'none';

    var btn = document.getElementById('btnConfirmExport');
    btn.textContent = fmt === 'xlsx' ? '📊 Baixar Excel (.xlsx)' : '📄 Gerar / Imprimir PDF';

    var scoped = getExportScopedActivities();
    var months = resolveExportMonths(scoped);
    var monthSet = {};
    months.forEach(function (m) {
      monthSet[m.year + '-' + (m.month < 10 ? '0' + m.month : m.month)] = true;
    });
    var inPeriod = scoped.filter(function (a) { return Boolean(monthSet[a.date.slice(0, 7)]); });

    var hint = document.getElementById('expSummaryHint');
    hint.className = 'live-eval-banner ' + (inPeriod.length > 0 ? 'viable' : 'warning');
    hint.textContent = 'Serão exportados ' + months.length + ' mês(es) e ' + inPeriod.length + ' atividade(s)/OS no período selecionado.';
  }

  function openCalendarExportModal(defaultFormat) {
    var parts = state.date.split('-');
    var curY = parts[0];
    var curM = String(parseInt(parts[1], 10));

    document.getElementById('expFormat').value = defaultFormat || 'xlsx';
    document.getElementById('expMonth').value = curM;
    document.getElementById('expYear').value = curY;
    document.getElementById('expStartMonth').value = curM;
    document.getElementById('expStartYear').value = curY;
    document.getElementById('expEndMonth').value = curM;
    document.getElementById('expEndYear').value = curY;
    document.getElementById('expPort').value = state.filters.port !== 'all' ? state.filters.port : 'all';

    updateExportModalUi();
    var modal = document.getElementById('calendarExportModal');
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
  }

  function closeCalendarExportModal() {
    var modal = document.getElementById('calendarExportModal');
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
  }

  function executeCalendarExport(evt) {
    evt.preventDefault();
    if (!EM) {
      showToast('Módulo de exportação indisponível.');
      return;
    }
    var fmt = document.getElementById('expFormat').value;
    var scoped = getExportScopedActivities();
    var months = resolveExportMonths(scoped);
    var monthSet = {};
    months.forEach(function (m) {
      monthSet[m.year + '-' + (m.month < 10 ? '0' + m.month : m.month)] = true;
    });
    var activitiesInPeriod = scoped.filter(function (a) { return Boolean(monthSet[a.date.slice(0, 7)]); });
    var portFilter = document.getElementById('expPort').value;
    var refPortId = portFilter !== 'all' ? portFilter : state.portId;
    var includeTides = document.getElementById('expIncludeTides').checked;

    var now = new Date();
    var generatedLabel = (now.getDate() < 10 ? '0' + now.getDate() : now.getDate()) + '/' +
      ((now.getMonth() + 1) < 10 ? '0' + (now.getMonth() + 1) : (now.getMonth() + 1)) + '/' +
      now.getFullYear() + ' ' +
      (now.getHours() < 10 ? '0' + now.getHours() : now.getHours()) + ':' +
      (now.getMinutes() < 10 ? '0' + now.getMinutes() : now.getMinutes());

    var exportOpts = {
      months: months,
      activities: activitiesInPeriod,
      portIndices: PORT_INDICES,
      portFilter: portFilter,
      refPortId: refPortId,
      includeTides: includeTides,
      generatedLabel: generatedLabel
    };

    closeCalendarExportModal();

    if (fmt === 'xlsx') {
      var tag = months.length === 1
        ? (months[0].year + '_' + (months[0].month < 10 ? '0' + months[0].month : months[0].month))
        : (months[0].year + '_multi');
      EM.downloadCalendarXlsx(exportOpts, 'calendario_atividades_spac_' + tag + '.xlsx');
      showToast('Calendário Excel (.xlsx) exportado com sucesso!');
    } else {
      EM.printCalendarPdf(exportOpts, document.getElementById('calendarPdfPrintRoot'));
    }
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
    else if (state.view === 'analytics') renderAnalyticsView();
    else if (state.view === 'extremes') renderExtremesView();
    else if (state.view === 'monitoring') renderMonitoringView();
  }

  function renderAll() {
    saveNavState();
    evaluateAllActivities();
    renderSidebarPorts();
    updateExtremesSidebarBadge();
    updateMonitoringSidebarBadge();
    renderCurrentView();
  }

  function bindEvents() {
    document.querySelectorAll('.nav-item').forEach(function (btn) {
      btn.addEventListener('click', function () {
        setView(this.getAttribute('data-view'));
      });
    });

    document.getElementById('btnToggleSidebar').addEventListener('click', toggleSidebar);
    var btnCloseSidebar = document.getElementById('btnCloseSidebar');
    if (btnCloseSidebar) btnCloseSidebar.addEventListener('click', closeMobileSidebar);
    var sidebarBackdrop = document.getElementById('sidebarBackdrop');
    if (sidebarBackdrop) sidebarBackdrop.addEventListener('click', closeMobileSidebar);
    document.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') closeMobileSidebar();
    });
    window.addEventListener('resize', function () {
      if (window.innerWidth > 820) {
        var sidebar = document.getElementById('sidebar');
        var backdrop = document.getElementById('sidebarBackdrop');
        if (sidebar && sidebar.classList.contains('open')) {
          sidebar.classList.remove('open');
          if (backdrop) backdrop.classList.remove('open');
          document.body.style.overflow = '';
        }
      }
      syncSidebarAria();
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

    ['btnNewActivitySidebar', 'btnNewActivityTop', 'btnNewActivityView', 'btnFabNewActivity'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) {
        el.addEventListener('click', function () {
          closeMobileSidebar();
          openActivityModal(null);
        });
      }
    });

    document.getElementById('btnAddOnSelectedDay').addEventListener('click', function () {
      openActivityModal(null, { portId: state.portId, date: state.date });
    });

    document.getElementById('btnRefreshCptecLive').addEventListener('click', function () {
      fetchLiveCptecForPort(getActiveMeteoPortId(state.portId));
    });
    document.getElementById('btnExportMeteoCsv').addEventListener('click', exportMeteoMonthCsv);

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
    document.getElementById('btnExportCalendarExcel').addEventListener('click', function () {
      openCalendarExportModal('xlsx');
    });
    document.getElementById('btnExportCalendarPdf').addEventListener('click', function () {
      openCalendarExportModal('pdf');
    });
    document.getElementById('btnExportActivitiesCsv').addEventListener('click', exportActivitiesCsv);
    document.getElementById('btnClearActivities').addEventListener('click', function () {
      if (!confirm('Remover todas as atividades cadastradas?')) return;
      state.activities = [];
      saveActivities(state.activities);
      renderAll();
      showToast('Lista de atividades limpa.');
    });

    // Calendar Export Modal
    document.getElementById('btnCloseExportModal').addEventListener('click', closeCalendarExportModal);
    document.getElementById('btnCancelExportModal').addEventListener('click', closeCalendarExportModal);
    document.getElementById('calendarExportModal').addEventListener('click', function (ev) {
      if (ev.target === this) closeCalendarExportModal();
    });
    ['expFormat', 'expScope', 'expMonth', 'expYear', 'expStartMonth', 'expStartYear', 'expEndMonth', 'expEndYear', 'expPort', 'expIncludeTides', 'expRespectFilters'].forEach(function (id) {
      document.getElementById(id).addEventListener('change', updateExportModalUi);
    });
    document.getElementById('calendarExportForm').addEventListener('submit', executeCalendarExport);

    // Window Finder & Batch Scheduler
    document.getElementById('wfPreset').addEventListener('change', function () {
      applyPresetToWindowFinder(this.value);
    });
    document.getElementById('wfCondition').addEventListener('change', syncWindowFinderFieldsVisibility);
    document.getElementById('windowFinderForm').addEventListener('submit', runWindowSearch);
    document.getElementById('btnWfSelectAll').addEventListener('click', function () {
      state.selectedWindowIndices = {};
      for (var i = 0; i < state.lastWindowResults.length; i++) {
        state.selectedWindowIndices[String(i)] = true;
      }
      updateBatchSelectionUi();
    });
    document.getElementById('btnWfSelectIdeal').addEventListener('click', function () {
      state.selectedWindowIndices = {};
      for (var i = 0; i < state.lastWindowResults.length; i++) {
        if (state.lastWindowResults[i].quality === 'ideal') {
          state.selectedWindowIndices[String(i)] = true;
        }
      }
      updateBatchSelectionUi();
    });
    document.getElementById('btnWfSelectFirstPerDay').addEventListener('click', function () {
      state.selectedWindowIndices = {};
      var seenDays = {};
      for (var i = 0; i < state.lastWindowResults.length; i++) {
        var d = state.lastWindowResults[i].date;
        if (!seenDays[d]) {
          seenDays[d] = true;
          state.selectedWindowIndices[String(i)] = true;
        }
      }
      updateBatchSelectionUi();
    });
    document.getElementById('btnWfClearSel').addEventListener('click', function () {
      state.selectedWindowIndices = {};
      updateBatchSelectionUi();
    });
    document.getElementById('btnScheduleBatch').addEventListener('click', scheduleSelectedWindowsBatch);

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

    ['actPort', 'actDate', 'actStartTime', 'actEndTime', 'actCondition', 'actMinHeight', 'actMaxHeight', 'actSlackMin', 'actTrend', 'actSafetyMargin', 'actDaylightOnly', 'actMaxHs', 'actMaxWind'].forEach(function (id) {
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
      closeMobileSidebar();
      var ua = (window.navigator && window.navigator.userAgent) ? window.navigator.userAgent.toLowerCase() : '';
      var isIos = /iphone|ipad|ipod/.test(ua);
      if (isIos && isStandalonePwa()) {
        // No iOS PWA standalone, window.print() e ignorado pelo WebKit.
        // Gera relatorio HTML imprimivel e abre a folha nativa de Compartilhar/Imprimir do iOS.
        try {
          var pIdx = PORT_INDICES[state.portId];
          var port = pIdx ? pIdx.port : null;
          var dayInfo = pIdx ? pIdx.daysMap[state.date] : null;
          var evRows = (dayInfo && dayInfo.events ? dayInfo.events : []).map(function (ev) {
            return '<tr><td>' + (ev.type === 'PM' ? 'Preamar (PM)' : 'Baixamar (BM)') + '</td><td>' + ev.time + '</td><td>' + ev.height.toFixed(2) + ' m</td></tr>';
          }).join('');
          var actRows = state.activities.filter(function (a) {
            return a.portId === state.portId && a.date === state.date;
          }).map(function (a) {
            return '<tr><td>' + escapeHtml(a.title) + '</td><td>' + escapeHtml(a.startTime + '–' + a.endTime) + '</td><td>' + escapeHtml(a.status) + '</td></tr>';
          }).join('') || '<tr><td colspan="3">Nenhuma atividade cadastrada nesta data.</td></tr>';
          var reportHtml =
            '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><title>Relatório SPAC — ' + escapeHtml(port ? port.shortName : state.portId) + ' (' + TE.formatDateBr(state.date) + ')</title>' +
            '<style>body{font-family:-apple-system,sans-serif;padding:20px;color:#0f172a}h1{font-size:18px;margin:0 0 4px}p{margin:0 0 14px;color:#475569;font-size:13px}h2{font-size:14px;margin:16px 0 6px}table{width:100%;border-collapse:collapse;font-size:13px}th,td{border:1px solid #cbd5e1;padding:6px 8px;text-align:left}th{background:#f1f5f9}</style></head><body>' +
            '<h1>SPAC — Relatório Operacional</h1>' +
            '<p>' + escapeHtml(port ? port.name : state.portId) + ' • ' + TE.formatDateBr(state.date) + (dayInfo ? ' • ' + escapeHtml(dayInfo.regime) : '') + '</p>' +
            '<h2>Extremos de Maré (DHN)</h2><table><thead><tr><th>Tipo</th><th>Horário (UTC-03)</th><th>Altura</th></tr></thead><tbody>' + evRows + '</tbody></table>' +
            '<h2>Atividades Programadas</h2><table><thead><tr><th>Atividade</th><th>Horário</th><th>Status</th></tr></thead><tbody>' + actRows + '</tbody></table>' +
            '</body></html>';
          var fileName = 'relatorio_spac_' + state.portId + '_' + state.date + '.html';
          var file = new File([reportHtml], fileName, { type: 'text/html' });
          if (navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
            navigator.share({
              title: 'Relatório SPAC — ' + TE.formatDateBr(state.date),
              files: [file]
            }).catch(function () {});
            return;
          }
          var blobUrl = URL.createObjectURL(file);
          window.open(blobUrl, '_blank');
          showToast('Relatório aberto! Toque em Compartilhar (↑) → Imprimir.');
          return;
        } catch (err) {
          showToast('No PWA do iPhone, abra o SPAC no Safari para imprimir diretamente.');
          return;
        }
      }
      setTimeout(function () {
        window.print();
      }, 220);
    });

    document.getElementById('btnExportJson').addEventListener('click', function () {
      var cleanActs = state.activities.map(function (a) {
        var copy = clone(a);
        delete copy._eval;
        return copy;
      });
      var payload = SE ? SE.buildSharePayload({
        note: 'Backup completo SPAC',
        activities: cleanActs,
        monitoring: monitoringData
      }) : {
        exportedAt: new Date().toISOString(),
        app: 'Sistema de Planejamento de Atividades Costeiras (SPAC)',
        activities: cleanActs
      };
      downloadBlob('backup_spac_' + getDefaultDate() + '.spac.json', JSON.stringify(payload, null, 2), 'application/json;charset=utf-8;');
      showToast('Backup completo (.spac.json) exportado.');
    });

    document.getElementById('inputImportJson').addEventListener('change', function () {
      var file = this.files && this.files[0];
      if (!file) return;
      var reader = new FileReader();
      reader.onload = function (e) {
        try {
          var parsed = JSON.parse(e.target.result);
          if (SE) {
            var norm = SE.normalizeIncomingJson(parsed);
            openShareImportModal(norm, 'Arquivo: ' + file.name, false);
          } else {
            var list = Array.isArray(parsed) ? parsed : parsed.activities;
            if (!Array.isArray(list)) throw new Error('Formato inválido');
            state.activities = list;
            saveActivities(state.activities);
            renderAll();
            showToast('Backup importado (' + list.length + ' atividades).');
          }
        } catch (err) {
          showToast('Erro ao importar JSON: arquivo inválido.');
        }
      };
      reader.readAsText(file, 'utf-8');
      this.value = '';
    });

    // Analytics view listeners
    if (AE) {
      document.getElementById('anPeriodPreset').addEventListener('change', function () {
        applyAnalyticsPeriodPreset(this.value);
        renderAnalyticsView();
      });
      ['anStartDate', 'anEndDate'].forEach(function (id) {
        document.getElementById(id).addEventListener('change', function () {
          document.getElementById('anPeriodPreset').value = 'custom';
          renderAnalyticsView();
        });
      });
      ['anSourceFilter', 'anToggleHs', 'anToggleWind', 'anToggleTp', 'anToggleTide', 'anExtHsMin', 'anExtTpMin', 'anExtWindMin', 'anExtGustMin', 'anExtRainMin', 'anExtTideMin', 'anOpMaxHs', 'anOpMaxWind', 'anOpTideCond', 'anOpTideLimit', 'anOpDaylight'].forEach(function (id) {
        var n = document.getElementById(id);
        if (n) n.addEventListener('change', renderAnalyticsView);
      });
      document.getElementById('anOpPreset').addEventListener('change', function () {
        applyOperabilityPreset(this.value);
        renderAnalyticsView();
      });
      document.getElementById('btnExportAnalyticsExcel').addEventListener('click', exportAnalyticsExcel);
      var btnAnPdf = document.getElementById('btnExportAnalyticsPdf');
      if (btnAnPdf) btnAnPdf.addEventListener('click', exportAnalyticsPdf);
      var btnExtPdf = document.getElementById('btnExportExtremesPdf');
      if (btnExtPdf) btnExtPdf.addEventListener('click', exportExtremesPdf);
    }
  }

  // VIEW 6: ANALYTICS (MONITORAMENTO COSTEIRO)
  var lastAnalyticsBundle = null;

  function applyAnalyticsPeriodPreset(preset) {
    var mPort = METEO_BY_PORT[getActiveMeteoPortId(state.portId)];
    var minD = (mPort && mPort.stats && mPort.stats.minDate) || '2026-01-01';
    var maxD = (mPort && mPort.stats && mPort.stats.maxDate) || state.date;
    var sEl = document.getElementById('anStartDate');
    var eEl = document.getElementById('anEndDate');

    if (preset === 'all_2026') {
      sEl.value = minD;
      eEl.value = maxD;
    } else if (preset === 'last_90') {
      sEl.value = TE.addDays(maxD, -90, minD, maxD);
      eEl.value = maxD;
    } else if (preset === 'last_30') {
      sEl.value = TE.addDays(maxD, -30, minD, maxD);
      eEl.value = maxD;
    } else if (preset === 'current_month') {
      var parts = state.date.split('-');
      var y = parseInt(parts[0], 10);
      var m = parseInt(parts[1], 10);
      var dim = TE.daysInMonth(y, m);
      sEl.value = y + '-' + (m < 10 ? '0' + m : m) + '-01';
      eEl.value = y + '-' + (m < 10 ? '0' + m : m) + '-' + (dim < 10 ? '0' + dim : dim);
    }
  }

  function applyOperabilityPreset(presetId) {
    if (!AE) return;
    var pr = AE.OPERABILITY_PRESETS.find(function (x) { return x.id === presetId; }) || AE.OPERABILITY_PRESETS[0];
    document.getElementById('anOpMaxHs').value = pr.maxHs;
    document.getElementById('anOpMaxWind').value = pr.maxWind;
    document.getElementById('anOpTideCond').value = pr.tideCond;
    document.getElementById('anOpTideLimit').value = pr.tideLimit != null ? pr.tideLimit : '';
    document.getElementById('anOpDaylight').checked = Boolean(pr.daylightOnly);
  }

  function renderAnalyticsView() {
    if (!AE) return;
    syncNatalSectorUI();
    var pIdx = PORT_INDICES[state.portId];
    var mPort = METEO_BY_PORT[getActiveMeteoPortId(state.portId)];
    var startDate = document.getElementById('anStartDate').value || '2026-01-01';
    var endDate = document.getElementById('anEndDate').value || '2026-12-31';
    var sourceFilter = document.getElementById('anSourceFilter').value;
    var filterOpts = { startDate: startDate, endDate: endDate, sourceFilter: sourceFilter };

    var records = AE.filterPeriodDays(pIdx, mPort, filterOpts);
    var stats = AE.computeSummaryStats(records);
    var waveRose = AE.computeRoseData(records, 'wave');
    var windRose = AE.computeRoseData(records, 'wind');
    var matrix = AE.computeHsTpMatrix(records);

    var portDefExt = (AE.DEFAULT_EXTREME_THRESHOLDS_BY_PORT && AE.DEFAULT_EXTREME_THRESHOLDS_BY_PORT[state.portId]) || {
      hsMin: 2.15, tpMin: 13.5, windMin: 30, gustMin: 62, rainMin: 30, tideMin: 2.55
    };
    var anExtFieldMap = [
      ['anExtHsMin', 'hsMin'],
      ['anExtTpMin', 'tpMin'],
      ['anExtWindMin', 'windMin'],
      ['anExtGustMin', 'gustMin'],
      ['anExtRainMin', 'rainMin'],
      ['anExtTideMin', 'tideMin']
    ];
    anExtFieldMap.forEach(function (pair) {
      var el = document.getElementById(pair[0]);
      if (el && el.getAttribute('data-synced-port') !== state.portId) {
        el.value = String(portDefExt[pair[1]]);
        el.setAttribute('data-synced-port', state.portId);
      }
    });
    var extThresholds = {
      hsMin: parseFloat(document.getElementById('anExtHsMin') ? document.getElementById('anExtHsMin').value : '') || portDefExt.hsMin,
      tpMin: parseFloat(document.getElementById('anExtTpMin') ? document.getElementById('anExtTpMin').value : '') || portDefExt.tpMin,
      windMin: parseFloat(document.getElementById('anExtWindMin') ? document.getElementById('anExtWindMin').value : '') || portDefExt.windMin,
      gustMin: parseFloat(document.getElementById('anExtGustMin') ? document.getElementById('anExtGustMin').value : '') || portDefExt.gustMin,
      rainMin: parseFloat(document.getElementById('anExtRainMin') ? document.getElementById('anExtRainMin').value : '') || portDefExt.rainMin,
      tideMin: parseFloat(document.getElementById('anExtTideMin') ? document.getElementById('anExtTideMin').value : '') || portDefExt.tideMin
    };
    var mhRes = AE.analyzeMultiHazardExtremes(records, extThresholds);
    var extremes = (mhRes.days || []).map(function (ev) {
      var phLabels = (ev.hazards || []).map(function (t) {
        var meta = AE.EXTREME_TYPES && AE.EXTREME_TYPES[t];
        return meta ? (meta.shortLabel || meta.label) : t;
      });
      return {
        date: ev.date,
        weekday: ev.weekday,
        hsMax: ev.hsMax,
        tpMean: ev.tpMean,
        waveDirDom: ev.waveDirDom || '—',
        windMax: ev.windMax,
        gustMax: ev.gustMax,
        rainMm: ev.rainMm,
        tideMax: ev.tideMax,
        regime: ev.regime,
        riskLevel: ev.severity || 'moderado',
        phenomenaLabel: phLabels.join(', '),
        hazards: ev.hazards || []
      };
    });

    var opLimits = {
      maxHs: parseFloat(document.getElementById('anOpMaxHs').value) || 1.5,
      maxWind: parseFloat(document.getElementById('anOpMaxWind').value) || 30,
      tideCond: document.getElementById('anOpTideCond').value,
      tideLimit: document.getElementById('anOpTideLimit').value !== '' ? parseFloat(document.getElementById('anOpTideLimit').value) : null,
      daylightOnly: document.getElementById('anOpDaylight').checked
    };
    var operability = AE.computeOperability(records, pIdx, opLimits);

    var opPresetSel = document.getElementById('anOpPreset');
    var opLabel = opPresetSel.options[opPresetSel.selectedIndex] ? opPresetSel.options[opPresetSel.selectedIndex].text : '';

    lastAnalyticsBundle = {
      portName: pIdx.port.shortName,
      periodLabel: TE.formatDateBr(startDate) + ' a ' + TE.formatDateBr(endDate),
      records: records,
      stats: stats,
      matrix: matrix,
      extremes: extremes,
      operability: operability,
      operabilityLabel: opLabel + ' (Hs<=' + opLimits.maxHs + 'm, Vento<=' + opLimits.maxWind + 'km/h)'
    };

    document.getElementById('anPeriodSubtitle').textContent =
      pIdx.port.shortName + ' • ' + lastAnalyticsBundle.periodLabel + ' • ' + stats.totalDays + ' dia(s) analisado(s)';

    // KPIs
    document.getElementById('analyticsKpis').innerHTML =
      '<div class="kpi-card">' +
        '<div class="kpi-label">Hs Médio / P90</div>' +
        '<div class="kpi-value mono">' + (stats.hs.mean != null ? stats.hs.mean.toFixed(2) + ' m' : '—') + '</div>' +
        '<div class="kpi-sub mono">P50: ' + (stats.hs.p50 != null ? stats.hs.p50.toFixed(2) : '—') + 'm • P90: ' + (stats.hs.p90 != null ? stats.hs.p90.toFixed(2) : '—') + 'm</div>' +
      '</div>' +
      '<div class="kpi-card">' +
        '<div class="kpi-label">Onda Máxima &amp; Período</div>' +
        '<div class="kpi-value mono">' + (stats.hs.max != null ? stats.hs.max.toFixed(2) + ' m' : '—') + '</div>' +
        '<div class="kpi-sub mono">P95: ' + (stats.hs.p95 != null ? stats.hs.p95.toFixed(2) : '—') + 'm • Tp méd: ' + (stats.tp.mean != null ? stats.tp.mean.toFixed(1) + 's' : '—') + '</div>' +
      '</div>' +
      '<div class="kpi-card">' +
        '<div class="kpi-label">Vento Máximo / Chuva</div>' +
        '<div class="kpi-value mono">' + (stats.wind.max != null ? stats.wind.max.toFixed(1) + ' km/h' : '—') + '</div>' +
        '<div class="kpi-sub mono">Chuva acumulada: ' + (stats.rainTotal != null ? stats.rainTotal.toFixed(1) + ' mm' : '—') + '</div>' +
      '</div>' +
      '<div class="kpi-card">' +
        '<div class="kpi-label">Operabilidade / Ressaca</div>' +
        '<div class="kpi-value mono" style="color:' + (operability.operabilityPct >= 70 ? 'var(--viable)' : (operability.operabilityPct >= 40 ? 'var(--warning)' : 'var(--conflict)')) + '">' + operability.operabilityPct.toFixed(1) + '%</div>' +
        '<div class="kpi-sub">Inoperabilidade: ' + operability.downtimePct.toFixed(1) + '% • ' + extremes.length + ' evento(s) extremo(s)</div>' +
      '</div>';

    // Quick 3-Port Comparison
    var compRows = AE.computePortsQuickComparison(PORT_INDICES, METEO_BY_PORT, filterOpts, extThresholds);
    document.querySelector('#anPortsCompareTable tbody').innerHTML = compRows.map(function (c) {
      var hl = c.portId === state.portId ? ' class="row-active-port"' : '';
      return (
        '<tr' + hl + '>' +
          '<td><strong>' + escapeHtml(c.shortName) + '</strong> (' + escapeHtml(c.state) + ')</td>' +
          '<td class="mono">' + c.days + '</td>' +
          '<td class="mono">' + (c.hsMean != null ? c.hsMean.toFixed(2) : '—') + '</td>' +
          '<td class="mono">' + (c.hsP90 != null ? c.hsP90.toFixed(2) : '—') + '</td>' +
          '<td class="mono">' + (c.hsMax != null ? c.hsMax.toFixed(2) : '—') + '</td>' +
          '<td class="mono">' + (c.tpMean != null ? c.tpMean.toFixed(1) + ' s' : '—') + '</td>' +
          '<td class="mono">' + (c.windMax != null ? c.windMax.toFixed(1) + ' km/h' : '—') + '</td>' +
          '<td class="mono">' + (c.tideRangeMax != null ? c.tideRangeMax.toFixed(2) + ' m' : '—') + '</td>' +
          '<td class="mono">' + c.extremeCount + '</td>' +
        '</tr>'
      );
    }).join('');

    // Time Series
    CR.renderTimeSeriesChart(document.getElementById('anTimeSeriesContainer'), records, {
      hs: document.getElementById('anToggleHs').checked,
      wind: document.getElementById('anToggleWind').checked,
      tp: document.getElementById('anToggleTp').checked,
      tideRange: document.getElementById('anToggleTide').checked
    });

    // Roses
    document.getElementById('anWaveRoseSub').textContent = 'N = ' + waveRose.totalSamples + ' registros 3h em 16 setores';
    document.getElementById('anWindRoseSub').textContent = 'N = ' + windRose.totalSamples + ' registros 3h em 16 setores';
    CR.renderPolarRoseChart(document.getElementById('anWaveRoseContainer'), waveRose);
    CR.renderPolarRoseChart(document.getElementById('anWindRoseContainer'), windRose);

    // Monthly Stats Table
    var msBody = document.querySelector('#anMonthlyStatsTable tbody');
    msBody.innerHTML = stats.byMonth.map(function (m) {
      return (
        '<tr>' +
          '<td class="mono"><strong>' + m.monthKey + '</strong></td>' +
          '<td class="mono">' + m.days + '</td>' +
          '<td class="mono">' + (m.hs.mean != null ? m.hs.mean.toFixed(2) + ' m' : '—') + '</td>' +
          '<td class="mono">' + (m.hs.p50 != null ? m.hs.p50.toFixed(2) + ' m' : '—') + '</td>' +
          '<td class="mono">' + (m.hs.p90 != null ? m.hs.p90.toFixed(2) + ' m' : '—') + '</td>' +
          '<td class="mono">' + (m.hs.p95 != null ? m.hs.p95.toFixed(2) + ' m' : '—') + '</td>' +
          '<td class="mono"><strong>' + (m.hs.max != null ? m.hs.max.toFixed(2) + ' m' : '—') + '</strong></td>' +
          '<td class="mono">' + (m.tp.mean != null ? m.tp.mean.toFixed(1) + ' s' : '—') + '</td>' +
          '<td class="mono">' + (m.wind.max != null ? m.wind.max.toFixed(1) + ' km/h' : '—') + '</td>' +
          '<td class="mono">' + (m.rainTotal != null ? m.rainTotal.toFixed(1) + ' mm' : '—') + '</td>' +
          '<td class="mono">' + (m.tideRange.max != null ? m.tideRange.max.toFixed(2) + ' m' : '—') + '</td>' +
        '</tr>'
      );
    }).join('');

    // Hs x Tp Matrix Heatmap
    document.getElementById('anMatrixSubtitle').textContent = 'Frequência conjunta (%) • N = ' + matrix.totalSamples + ' registros 3h com Hs e Tp';
    var matHtml = '<table class="data-table"><thead><tr><th>Hs \\ Tp</th>' +
      matrix.tpBins.map(function (b) { return '<th style="text-align:center">' + b.label + '</th>'; }).join('') +
      '<th style="text-align:center">Total</th></tr></thead><tbody>';
    for (var r = 0; r < matrix.hsBins.length; r++) {
      var rowSum = 0;
      matHtml += '<tr><td class="mono"><strong>' + matrix.hsBins[r].label + '</strong></td>';
      for (var c = 0; c < matrix.tpBins.length; c++) {
        var pct = matrix.pcts[r][c];
        var cnt = matrix.counts[r][c];
        rowSum += pct;
        var alpha = matrix.maxPct > 0 ? Math.min(0.85, (pct / matrix.maxPct) * 0.78) : 0;
        var bg = pct > 0 ? 'rgba(2, 132, 199, ' + alpha.toFixed(2) + ')' : 'transparent';
        var fg = alpha > 0.45 ? '#ffffff' : '#0f172a';
        matHtml += '<td class="matrix-cell" style="background:' + bg + ';color:' + fg + '" title="' + cnt + ' ocorrências (' + pct.toFixed(2) + '%)">' +
          (pct > 0 ? pct.toFixed(1) + '%' : '—') + '</td>';
      }
      matHtml += '<td class="matrix-cell"><strong>' + rowSum.toFixed(1) + '%</strong></td></tr>';
    }
    matHtml += '</tbody></table>';
    document.getElementById('anMatrixContainer').innerHTML = matHtml;

    // Extreme Events Table
    var extEl = document.getElementById('anExtremesContainer');
    if (extremes.length === 0) {
      extEl.innerHTML = '<div class="empty-state">Nenhum evento extremo encontrado com os limiares atuais.</div>';
    } else {
      var extRows = extremes.slice(0, 100).map(function (ev) {
        var rBadge = ev.riskLevel === 'critico'
          ? '<span class="badge badge-conflict">Crítico</span>'
          : (ev.riskLevel === 'alto' ? '<span class="badge badge-warning">Alto</span>' : '<span class="badge badge-viable">Moderado</span>');
        return (
          '<tr>' +
            '<td class="mono"><strong>' + TE.formatDateBr(ev.date) + '</strong> (' + ev.weekday + ')</td>' +
            '<td><span class="text-sm"><strong>' + escapeHtml(ev.phenomenaLabel || '—') + '</strong></span></td>' +
            '<td class="mono"><strong>' + (ev.hsMax != null ? ev.hsMax.toFixed(2) + ' m' : '—') + '</strong></td>' +
            '<td class="mono">' + (ev.tpMean != null ? ev.tpMean.toFixed(1) + ' s' : '—') + '</td>' +
            '<td class="mono">' + escapeHtml(ev.waveDirDom || '—') + '</td>' +
            '<td class="mono">' + (ev.windMax != null ? ev.windMax.toFixed(1) + ' km/h' : '—') + '</td>' +
            '<td class="mono">' + (ev.gustMax != null ? ev.gustMax.toFixed(1) + ' km/h' : '—') + '</td>' +
            '<td class="mono">' + (ev.rainMm != null ? ev.rainMm.toFixed(1) + ' mm' : '—') + '</td>' +
            '<td class="mono">' + (ev.tideMax != null ? ev.tideMax.toFixed(2) + ' m' : '—') + '</td>' +
            '<td>' + formatRegimeBadge(ev.regime) + '</td>' +
            '<td>' + rBadge + '</td>' +
            '<td><button class="btn btn-outline btn-xs" data-an-open="' + ev.date + '">Abrir Dia</button></td>' +
          '</tr>'
        );
      }).join('');
      extEl.innerHTML =
        '<table class="data-table"><thead><tr>' +
          '<th>Data</th><th>Causa / Fenômeno</th><th>Hs Máx</th><th>Tp</th><th>Dir.</th><th>Vento Máx</th><th>Rajada</th><th>Chuva</th><th>Maré Máx</th><th>Regime</th><th>Risco</th><th>Ação</th>' +
        '</tr></thead><tbody>' + extRows + '</tbody></table>';
      extEl.querySelectorAll('[data-an-open]').forEach(function (btn) {
        btn.addEventListener('click', function () {
          state.date = this.getAttribute('data-an-open');
          syncTopSelectors();
          setView('dashboard');
        });
      });
    }

    // Operability Summary + Chart
    document.getElementById('anOpSummary').innerHTML =
      '<div class="meteo-kpi-box"><div class="meteo-kpi-label">Operável no Período</div><div class="meteo-kpi-val mono" style="color:var(--viable)">' + operability.operabilityPct.toFixed(1) + '%</div><div class="meteo-kpi-sub">' + operability.okSlots + '/' + operability.totalSlots + ' janelas 3h</div></div>' +
      '<div class="meteo-kpi-box"><div class="meteo-kpi-label">Parada por Onda</div><div class="meteo-kpi-val mono">' + operability.failWavePct.toFixed(1) + '%</div><div class="meteo-kpi-sub">Hs &gt; ' + opLimits.maxHs.toFixed(1) + ' m</div></div>' +
      '<div class="meteo-kpi-box"><div class="meteo-kpi-label">Parada por Vento</div><div class="meteo-kpi-val mono">' + operability.failWindPct.toFixed(1) + '%</div><div class="meteo-kpi-sub">Vento &gt; ' + opLimits.maxWind.toFixed(0) + ' km/h</div></div>' +
      '<div class="meteo-kpi-box"><div class="meteo-kpi-label">Parada por Maré</div><div class="meteo-kpi-val mono">' + operability.failTidePct.toFixed(1) + '%</div><div class="meteo-kpi-sub">' + (opLimits.tideCond === 'any' ? 'Sem restrição' : (opLimits.tideCond === 'above' ? 'Maré < ' : 'Maré > ') + opLimits.tideLimit + ' m') + '</div></div>';
    CR.renderOperabilityChart(document.getElementById('anOpChartContainer'), operability.byMonth);
  }

  function exportAnalyticsExcel() {
    if (!EM || !lastAnalyticsBundle) {
      showToast('Sem dados analíticos para exportar.');
      return;
    }
    EM.downloadAnalyticsXlsx(lastAnalyticsBundle, 'analise_costeira_' + state.portId + '_2026.xlsx');
    showToast('Análise de monitoramento exportada em Excel (.xlsx)!');
  }

  function buildQuarterlyRosesHtml(records, kind) {
    if (!AE || !CR || !records || !records.length) return '';
    var quarters = [
      { id: 'Q1', label: '1º Trimestre (Jan–Mar • Verão)', months: ['01', '02', '03'] },
      { id: 'Q2', label: '2º Trimestre (Abr–Jun • Outono)', months: ['04', '05', '06'] },
      { id: 'Q3', label: '3º Trimestre (Jul–Set • Inverno)', months: ['07', '08', '09'] },
      { id: 'Q4', label: '4º Trimestre (Out–Dez • Primavera)', months: ['10', '11', '12'] }
    ];
    var cards = quarters.map(function (q) {
      var qRecs = records.filter(function (r) {
        return r.date && q.months.indexOf(r.date.slice(5, 7)) !== -1;
      });
      if (!qRecs.length) {
        return '<div class="rep-rose-card"><div class="rep-rose-title">' + escapeHtml(q.label) + '</div><div class="rep-rose-empty">Sem registros no período selecionado</div></div>';
      }
      var roseData = AE.computeRoseData(qRecs, kind);
      var tmp = document.createElement('div');
      CR.renderPolarRoseChart(tmp, roseData);
      return (
        '<div class="rep-rose-card">' +
          '<div class="rep-rose-title">' + escapeHtml(q.label) + '</div>' +
          '<div class="rep-rose-sub">N = ' + roseData.totalSamples + ' registros 3h (' + qRecs.length + ' dias)</div>' +
          tmp.innerHTML +
        '</div>'
      );
    }).join('');
    return '<div class="rep-grid-2">' + cards + '</div>';
  }

  function exportAnalyticsPdf() {
    if (!EM || !lastAnalyticsBundle) {
      showToast('Sem dados analíticos para gerar PDF.');
      return;
    }
    var st = lastAnalyticsBundle.stats;
    var op = lastAnalyticsBundle.operability;
    var recs = lastAnalyticsBundle.records || [];
    var tsSvg = document.getElementById('anTimeSeriesContainer') ? document.getElementById('anTimeSeriesContainer').innerHTML : '';
    var opSvg = document.getElementById('anOpChartContainer') ? document.getElementById('anOpChartContainer').innerHTML : '';
    var tblHtml = document.getElementById('anMonthlyStatsTable') ? document.getElementById('anMonthlyStatsTable').outerHTML : '';
    var waveRoseSvg = document.getElementById('anWaveRoseContainer') ? document.getElementById('anWaveRoseContainer').innerHTML : '';
    var windRoseSvg = document.getElementById('anWindRoseContainer') ? document.getElementById('anWindRoseContainer').innerHTML : '';
    var annualRosesHtml =
      '<div class="rep-grid-2">' +
        '<div class="rep-rose-card"><div class="rep-rose-title">Rosa de Ondas (Hs) — Período Completo</div>' + waveRoseSvg + '</div>' +
        '<div class="rep-rose-card"><div class="rep-rose-title">Rosa dos Ventos — Período Completo</div>' + windRoseSvg + '</div>' +
      '</div>';
    var qWaveHtml = buildQuarterlyRosesHtml(recs, 'wave');
    var qWindHtml = buildQuarterlyRosesHtml(recs, 'wind');

    EM.printExecutiveReportPdf({
      title: 'Relatório Executivo — Análise de Dados Costeiros',
      subtitle: lastAnalyticsBundle.portName + ' • ' + lastAnalyticsBundle.periodLabel,
      filename: 'relatorio_analise_' + state.portId + '_2026',
      kpis: [
        { label: 'Hs Média / P90', value: (st.hs.mean != null ? st.hs.mean.toFixed(2) : '—') + ' / ' + (st.hs.p90 != null ? st.hs.p90.toFixed(2) : '—') + ' m', sub: 'Máx: ' + (st.hs.max != null ? st.hs.max.toFixed(2) + ' m' : '—') },
        { label: 'Tp Médio', value: st.tp.mean != null ? st.tp.mean.toFixed(1) + ' s' : '—', sub: 'P90: ' + (st.tp.p90 != null ? st.tp.p90.toFixed(1) + ' s' : '—') },
        { label: 'Vento Máx / P90', value: st.wind.max != null ? st.wind.max.toFixed(1) + ' km/h' : '—', sub: 'P90: ' + (st.wind.p90 != null ? st.wind.p90.toFixed(1) + ' km/h' : '—') },
        { label: 'Operabilidade', value: op.operabilityPct.toFixed(1) + '%', sub: 'Inoperabilidade: ' + op.downtimePct.toFixed(1) + '%' }
      ],
      sections: [
        { title: 'Série Temporal (Hs, Vento, Tp, Maré)', html: tsSvg },
        { title: 'Rosa de Ondas e Rosa dos Ventos — Período Completo', html: annualRosesHtml },
        { title: 'Sazonalidade Trimestral — Rosa de Ondas (Q1 a Q4)', desc: 'Distribuição direcional de Hs por trimestre para caracterização da sazonalidade costeira', html: qWaveHtml },
        { title: 'Sazonalidade Trimestral — Rosa dos Ventos (Q1 a Q4)', desc: 'Distribuição direcional da velocidade do vento por trimestre (alísios de NE/E/SE)', html: qWindHtml },
        { title: 'Curva de Operabilidade & Inoperabilidade', desc: lastAnalyticsBundle.operabilityLabel, html: opSvg },
        { title: 'Estatísticas Mensais & Percentis', html: tblHtml }
      ]
    });
  }

  function exportExtremesPdf() {
    if (!EM || !lastExtremesBundle) {
      showToast('Sem dados de eventos extremos para gerar PDF.');
      return;
    }
    var sm = lastExtremesBundle.result.summary;
    var chartHtml = document.getElementById('extMonthlyChartContainer') ? document.getElementById('extMonthlyChartContainer').innerHTML : '';
    var epHtml = document.getElementById('extEpisodesContainer') ? document.getElementById('extEpisodesContainer').innerHTML : '';
    EM.printExecutiveReportPdf({
      title: 'Relatório Executivo — Eventos Extremos Costeiros',
      subtitle: lastExtremesBundle.portName + ' • ' + lastExtremesBundle.periodLabel,
      filename: 'relatorio_extremos_' + state.portId + '_2026',
      kpis: [
        { label: 'Dias Extremos', value: String(sm.totalDays), sub: 'Críticos: ' + sm.criticoDays + ' • Altos: ' + sm.altoDays },
        { label: 'Episódios Agrupados', value: String(sm.totalEpisodes), sub: 'Maior duração: ' + sm.maxEpisodeDuration + 'd' },
        { label: 'Pico Hs / Vento', value: (sm.peakHs != null ? sm.peakHs.toFixed(2) + ' m' : '—'), sub: 'Vento: ' + (sm.peakWind != null ? sm.peakWind.toFixed(1) + ' km/h' : '—') },
        { label: 'PM Máxima', value: sm.peakTide != null ? sm.peakTide.toFixed(2) + ' m' : '—', sub: 'Limiares calibrados P95/P98' }
      ],
      sections: [
        { title: 'Frequência Mensal de Eventos Extremos', html: chartHtml },
        { title: 'Episódios Agrupados (Ressacas & Tempestades)', html: epHtml }
      ]
    });
  }

  /* =====================================================================
     MAPA INTERATIVO DO PONTO DE OBSERVACAO (PORTO x GRADE WW3)
     ===================================================================== */
  var obsMapState = {
    portId: 'natal',
    layer: 'osm', // 'osm' | 'sat'
    zoom: 10,
    centerLat: -5.6,
    centerLon: -35.1,
    dragging: false,
    dragStartX: 0,
    dragStartY: 0,
    dragStartLat: 0,
    dragStartLon: 0,
    tileFailed: false
  };

  function haversineKm(lat1, lon1, lat2, lon2) {
    var R = 6371.0;
    var toRad = Math.PI / 180;
    var dLat = (lat2 - lat1) * toRad;
    var dLon = (lon2 - lon1) * toRad;
    var a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
      Math.cos(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.sin(dLon / 2) * Math.sin(dLon / 2);
    return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function bearingDeg(lat1, lon1, lat2, lon2) {
    var toRad = Math.PI / 180;
    var y = Math.sin((lon2 - lon1) * toRad) * Math.cos(lat2 * toRad);
    var x = Math.cos(lat1 * toRad) * Math.sin(lat2 * toRad) -
      Math.sin(lat1 * toRad) * Math.cos(lat2 * toRad) * Math.cos((lon2 - lon1) * toRad);
    return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360;
  }

  function degToCompass16(deg) {
    var dirs = ['N', 'NNE', 'NE', 'ENE', 'E', 'ESE', 'SE', 'SSE', 'S', 'SSW', 'SW', 'WSW', 'W', 'WNW', 'NW', 'NNW'];
    return dirs[Math.round(((deg % 360) / 22.5)) % 16];
  }

  function latLonToWorldPx(lat, lon, zoom) {
    var scale = 256 * Math.pow(2, zoom);
    var x = ((lon + 180) / 360) * scale;
    var sinLat = Math.sin(lat * Math.PI / 180);
    var y = (0.5 - Math.log((1 + sinLat) / (1 - sinLat)) / (4 * Math.PI)) * scale;
    return { x: x, y: y };
  }

  function worldPxToLatLon(x, y, zoom) {
    var scale = 256 * Math.pow(2, zoom);
    var lon = (x / scale) * 360 - 180;
    var n = Math.PI - (2 * Math.PI * y) / scale;
    var lat = (180 / Math.PI) * Math.atan(0.5 * (Math.exp(n) - Math.exp(-n)));
    return { lat: lat, lon: lon };
  }

  function getObsMapPoints(portId) {
    var meteoPortId = (portId === 'natal' && obsMapState.sector === 'natal_ponta_negra' && METEO_BY_PORT.natal_ponta_negra)
      ? 'natal_ponta_negra'
      : portId;
    var mPort = METEO_BY_PORT[meteoPortId];
    var pIdx = PORT_INDICES[portId];
    var port = pIdx ? pIdx.port : null;
    if (!mPort || !port) return null;
    var portLat = mPort.lat;
    var portLon = mPort.lon;
    var ww3Lat = mPort.ww3Lat != null ? mPort.ww3Lat : (mPort.ww3GridPoint ? mPort.ww3GridPoint.lat : portLat);
    var ww3Lon = mPort.ww3Lon != null ? mPort.ww3Lon : (mPort.ww3GridPoint ? mPort.ww3GridPoint.lon : portLon);
    return {
      portName: mPort.shortName || port.shortName,
      portLat: portLat,
      portLon: portLon,
      ww3Lat: ww3Lat,
      ww3Lon: ww3Lon,
      distKm: haversineKm(portLat, portLon, ww3Lat, ww3Lon),
      bearing: bearingDeg(portLat, portLon, ww3Lat, ww3Lon)
    };
  }

  function fitObsMapToPort(portId) {
    var pts = getObsMapPoints(portId);
    if (!pts) return;
    obsMapState.portId = portId;
    obsMapState.centerLat = (pts.portLat + pts.ww3Lat) / 2;
    obsMapState.centerLon = (pts.portLon + pts.ww3Lon) / 2;
    obsMapState.zoom = pts.distKm > 35 ? 10 : (pts.distKm > 18 ? 11 : 12);
    obsMapState.tileFailed = false;
  }

  function renderObsMap() {
    var vp = document.getElementById('obsMapViewport');
    var tilesEl = document.getElementById('obsMapTiles');
    var svgEl = document.getElementById('obsMapOverlay');
    var markersEl = document.getElementById('obsMapMarkers');
    var attrEl = document.getElementById('obsMapAttribution');
    var infoEl = document.getElementById('obsMapInfoGrid');
    var gLink = document.getElementById('btnObsMapGoogleLink');
    if (!vp || !tilesEl || !svgEl || !markersEl) return;

    var pts = getObsMapPoints(obsMapState.portId);
    if (!pts) return;

    var W = vp.clientWidth || 780;
    var H = vp.clientHeight || 390;
    var z = obsMapState.zoom;
    var centerPx = latLonToWorldPx(obsMapState.centerLat, obsMapState.centerLon, z);
    var topLeftX = centerPx.x - W / 2;
    var topLeftY = centerPx.y - H / 2;

    // 1. Render map tiles (OSM or Esri World Imagery)
    var minTx = Math.floor(topLeftX / 256);
    var maxTx = Math.floor((topLeftX + W) / 256);
    var minTy = Math.floor(topLeftY / 256);
    var maxTy = Math.floor((topLeftY + H) / 256);
    var maxTile = Math.pow(2, z);

    tilesEl.innerHTML = '';
    for (var tx = minTx; tx <= maxTx; tx++) {
      for (var ty = minTy; ty <= maxTy; ty++) {
        if (ty < 0 || ty >= maxTile) continue;
        var wrapTx = ((tx % maxTile) + maxTile) % maxTile;
        var img = document.createElement('img');
        img.alt = '';
        img.draggable = false;
        img.referrerPolicy = 'no-referrer-when-downgrade';
        img.style.left = Math.round(tx * 256 - topLeftX) + 'px';
        img.style.top = Math.round(ty * 256 - topLeftY) + 'px';
        if (obsMapState.layer === 'sat') {
          img.src = 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/' + z + '/' + ty + '/' + wrapTx;
        } else {
          img.src = 'https://tile.openstreetmap.org/' + z + '/' + wrapTx + '/' + ty + '.png';
        }
        img.onerror = function () {
          this.style.display = 'none';
          if (!obsMapState.tileFailed) {
            obsMapState.tileFailed = true;
            if (attrEl) attrEl.textContent = 'Modo Offline (grade de coordenadas)';
            drawObsMapSvgOverlay(svgEl, W, H, topLeftX, topLeftY, z, pts, true);
          }
        };
        tilesEl.appendChild(img);
      }
    }

    if (attrEl && !obsMapState.tileFailed) {
      attrEl.textContent = obsMapState.layer === 'sat'
        ? '© Esri, Maxar, Earthstar Geographics'
        : '© OpenStreetMap contributors';
    }

    // 2. Project Port and WW3 point to viewport coordinates
    var pPx = latLonToWorldPx(pts.portLat, pts.portLon, z);
    var wPx = latLonToWorldPx(pts.ww3Lat, pts.ww3Lon, z);
    var px1 = pPx.x - topLeftX;
    var py1 = pPx.y - topLeftY;
    var px2 = wPx.x - topLeftX;
    var py2 = wPx.y - topLeftY;

    // 3. SVG dashed line + offline coordinate graticule when tiles are unavailable
    var midX = (px1 + px2) / 2;
    var midY = (py1 + py2) / 2;
    drawObsMapSvgOverlay(svgEl, W, H, topLeftX, topLeftY, z, pts, obsMapState.tileFailed);

    // 4. HTML Markers + Distance Badge
    var compass = degToCompass16(pts.bearing);
    markersEl.innerHTML =
      '<div class="obs-map-marker port" style="left:' + px1.toFixed(1) + 'px;top:' + py1.toFixed(1) + 'px">' +
        '<div class="obs-map-pin port">⚓ ' + escapeHtml(pts.portName) + '</div>' +
        '<div class="obs-map-stem"></div><div class="obs-map-dot"></div>' +
      '</div>' +
      '<div class="obs-map-marker ww3" style="left:' + px2.toFixed(1) + 'px;top:' + py2.toFixed(1) + 'px">' +
        '<div class="obs-map-pin ww3">🌊 Ponto WW3</div>' +
        '<div class="obs-map-stem"></div><div class="obs-map-dot"></div>' +
      '</div>' +
      '<div class="obs-map-dist-badge" style="left:' + midX.toFixed(1) + 'px;top:' + midY.toFixed(1) + 'px">' +
        pts.distKm.toFixed(1) + ' km • ' + Math.round(pts.bearing) + '° (' + compass + ')' +
      '</div>';

    // 5. Info cards & Google Maps link
    if (infoEl) {
      infoEl.innerHTML =
        '<div class="obs-map-info-card">' +
          '<div class="obs-map-info-label">⚓ Porto / Marégrafo</div>' +
          '<div class="obs-map-info-value">' + pts.portLat.toFixed(3) + '°, ' + pts.portLon.toFixed(3) + '°</div>' +
          '<div class="obs-map-info-sub">' + escapeHtml(pts.portName) + '</div>' +
        '</div>' +
        '<div class="obs-map-info-card">' +
          '<div class="obs-map-info-label">🌊 Ponto de Grade WW3 (0,25°)</div>' +
          '<div class="obs-map-info-value">' + pts.ww3Lat.toFixed(3) + '°, ' + pts.ww3Lon.toFixed(3) + '°</div>' +
          '<div class="obs-map-info-sub">CPTEC/INPE WaveWatch III</div>' +
        '</div>' +
        '<div class="obs-map-info-card">' +
          '<div class="obs-map-info-label">📏 Distância &amp; Rumo</div>' +
          '<div class="obs-map-info-value">' + pts.distKm.toFixed(1) + ' km • ' + compass + ' (' + Math.round(pts.bearing) + '°)</div>' +
          '<div class="obs-map-info-sub">Ponto válido mais próximo da costa na grade 0,25°</div>' +
        '</div>';
    }
    if (gLink) {
      gLink.href = 'https://www.google.com/maps/dir/' + pts.portLat + ',' + pts.portLon + '/' + pts.ww3Lat + ',' + pts.ww3Lon;
    }
  }

  function drawObsMapSvgOverlay(svgEl, W, H, topLeftX, topLeftY, z, pts, showGrid) {
    var pPx = latLonToWorldPx(pts.portLat, pts.portLon, z);
    var wPx = latLonToWorldPx(pts.ww3Lat, pts.ww3Lon, z);
    var px1 = pPx.x - topLeftX;
    var py1 = pPx.y - topLeftY;
    var px2 = wPx.x - topLeftX;
    var py2 = wPx.y - topLeftY;

    var gridHtml = '';
    if (showGrid) {
      var nw = worldPxToLatLon(topLeftX, topLeftY, z);
      var se = worldPxToLatLon(topLeftX + W, topLeftY + H, z);
      var step = z >= 12 ? 0.05 : (z >= 10 ? 0.1 : 0.25);
      var latStart = Math.floor(Math.min(nw.lat, se.lat) / step) * step;
      var latEnd = Math.ceil(Math.max(nw.lat, se.lat) / step) * step;
      var lonStart = Math.floor(Math.min(nw.lon, se.lon) / step) * step;
      var lonEnd = Math.ceil(Math.max(nw.lon, se.lon) / step) * step;

      for (var glat = latStart; glat <= latEnd + 1e-6; glat += step) {
        var gy = latLonToWorldPx(glat, nw.lon, z).y - topLeftY;
        if (gy >= 0 && gy <= H) {
          gridHtml += '<line x1="0" y1="' + gy.toFixed(1) + '" x2="' + W + '" y2="' + gy.toFixed(1) + '" stroke="#94a3b8" stroke-width="1" stroke-dasharray="3 3" opacity="0.55"></line>';
          gridHtml += '<text x="6" y="' + (gy - 4).toFixed(1) + '" fill="#475569" font-size="10" font-family="monospace">' + glat.toFixed(2) + '°</text>';
        }
      }
      for (var glon = lonStart; glon <= lonEnd + 1e-6; glon += step) {
        var gx = latLonToWorldPx(nw.lat, glon, z).x - topLeftX;
        if (gx >= 0 && gx <= W) {
          gridHtml += '<line x1="' + gx.toFixed(1) + '" y1="0" x2="' + gx.toFixed(1) + '" y2="' + H + '" stroke="#94a3b8" stroke-width="1" stroke-dasharray="3 3" opacity="0.55"></line>';
          gridHtml += '<text x="' + (gx + 4).toFixed(1) + '" y="13" fill="#475569" font-size="10" font-family="monospace">' + glon.toFixed(2) + '°</text>';
        }
      }
    }

    svgEl.setAttribute('viewBox', '0 0 ' + W + ' ' + H);
    svgEl.innerHTML =
      gridHtml +
      '<line x1="' + px1.toFixed(1) + '" y1="' + py1.toFixed(1) + '" x2="' + px2.toFixed(1) + '" y2="' + py2.toFixed(1) + '" stroke="#ffffff" stroke-width="5" stroke-dasharray="8 6" opacity="0.85"></line>' +
      '<line x1="' + px1.toFixed(1) + '" y1="' + py1.toFixed(1) + '" x2="' + px2.toFixed(1) + '" y2="' + py2.toFixed(1) + '" stroke="#0284c7" stroke-width="2.5" stroke-dasharray="8 6"></line>';
  }

  function openObsMapModal(portId) {
    var modal = document.getElementById('obsMapModal');
    var sel = document.getElementById('obsMapPortSelect');
    var secSel = document.getElementById('obsMapSectorSelect');
    if (!modal || !sel) return;
    if (!sel.options.length) {
      sel.innerHTML = PORTS.map(function (p) {
        return '<option value="' + escapeHtml(p.id) + '">' + escapeHtml(p.shortName) + '</option>';
      }).join('');
    }
    var targetPort = portId || state.portId;
    sel.value = targetPort;
    obsMapState.sector = state.natalSector || 'natal';
    if (secSel) {
      secSel.style.display = targetPort === 'natal' ? '' : 'none';
      secSel.value = obsMapState.sector;
    }
    fitObsMapToPort(targetPort);
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
    requestAnimationFrame(renderObsMap);
  }

  function closeObsMapModal() {
    var modal = document.getElementById('obsMapModal');
    if (!modal) return;
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
  }

  function bindObsMapEvents() {
    var btn1 = document.getElementById('btnOpenObsMap');
    var btn2 = document.getElementById('btnOpenObsMapAnalytics');
    if (btn1) btn1.addEventListener('click', function () { openObsMapModal(state.portId); });
    if (btn2) btn2.addEventListener('click', function () { openObsMapModal(state.portId); });

    var btnClose = document.getElementById('btnCloseObsMapModal');
    var btnDone = document.getElementById('btnDoneObsMapModal');
    var modal = document.getElementById('obsMapModal');
    if (btnClose) btnClose.addEventListener('click', closeObsMapModal);
    if (btnDone) btnDone.addEventListener('click', closeObsMapModal);
    if (modal) {
      modal.addEventListener('click', function (e) {
        if (e.target === modal) closeObsMapModal();
      });
    }
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && modal && modal.classList.contains('open')) {
        closeObsMapModal();
      }
    });
    window.addEventListener('resize', function () {
      if (modal && modal.classList.contains('open')) {
        renderObsMap();
      }
    });

    var sel = document.getElementById('obsMapPortSelect');
    var secSel = document.getElementById('obsMapSectorSelect');
    if (sel) {
      sel.addEventListener('change', function () {
        if (secSel) {
          secSel.style.display = this.value === 'natal' ? '' : 'none';
          secSel.value = obsMapState.sector || 'natal';
        }
        fitObsMapToPort(this.value);
        renderObsMap();
      });
    }
    if (secSel) {
      secSel.addEventListener('change', function () {
        obsMapState.sector = this.value;
        state.natalSector = this.value;
        syncNatalSectorUI();
        fitObsMapToPort('natal');
        renderObsMap();
        renderDayMeteoPanel();
        if (state.view === 'analytics') renderAnalyticsView();
      });
    }

    var natalSel1 = document.getElementById('natalSectorSelect');
    var natalSel2 = document.getElementById('anNatalSectorSelect');
    function onNatalSectorChange(val) {
      state.natalSector = val;
      syncNatalSectorUI();
      renderDayMeteoPanel();
      if (state.view === 'analytics') renderAnalyticsView();
    }
    if (natalSel1) natalSel1.addEventListener('change', function () { onNatalSectorChange(this.value); });
    if (natalSel2) natalSel2.addEventListener('change', function () { onNatalSectorChange(this.value); });

    var btnOsm = document.getElementById('btnObsMapLayerOsm');
    var btnSat = document.getElementById('btnObsMapLayerSat');
    if (btnOsm && btnSat) {
      btnOsm.addEventListener('click', function () {
        obsMapState.layer = 'osm';
        obsMapState.tileFailed = false;
        btnOsm.classList.add('active');
        btnSat.classList.remove('active');
        renderObsMap();
      });
      btnSat.addEventListener('click', function () {
        obsMapState.layer = 'sat';
        obsMapState.tileFailed = false;
        btnSat.classList.add('active');
        btnOsm.classList.remove('active');
        renderObsMap();
      });
    }

    var btnIn = document.getElementById('btnObsMapZoomIn');
    var btnOut = document.getElementById('btnObsMapZoomOut');
    var btnFit = document.getElementById('btnObsMapFit');
    if (btnIn) btnIn.addEventListener('click', function () { obsMapState.zoom = Math.min(15, obsMapState.zoom + 1); renderObsMap(); });
    if (btnOut) btnOut.addEventListener('click', function () { obsMapState.zoom = Math.max(6, obsMapState.zoom - 1); renderObsMap(); });
    if (btnFit) btnFit.addEventListener('click', function () { fitObsMapToPort(obsMapState.portId); renderObsMap(); });

    var vp = document.getElementById('obsMapViewport');
    if (vp) {
      vp.addEventListener('mousedown', function (e) {
        obsMapState.dragging = true;
        obsMapState.dragStartX = e.clientX;
        obsMapState.dragStartY = e.clientY;
        var cpx = latLonToWorldPx(obsMapState.centerLat, obsMapState.centerLon, obsMapState.zoom);
        obsMapState.dragStartLat = cpx.y;
        obsMapState.dragStartLon = cpx.x;
      });
      window.addEventListener('mousemove', function (e) {
        if (!obsMapState.dragging) return;
        var dx = e.clientX - obsMapState.dragStartX;
        var dy = e.clientY - obsMapState.dragStartY;
        var ll = worldPxToLatLon(obsMapState.dragStartLon - dx, obsMapState.dragStartLat - dy, obsMapState.zoom);
        obsMapState.centerLat = Math.max(-80, Math.min(80, ll.lat));
        obsMapState.centerLon = ll.lon;
        renderObsMap();
      });
      window.addEventListener('mouseup', function () {
        obsMapState.dragging = false;
      });
      vp.addEventListener('touchstart', function (e) {
        if (!e.touches || e.touches.length !== 1) return;
        obsMapState.dragging = true;
        obsMapState.dragStartX = e.touches[0].clientX;
        obsMapState.dragStartY = e.touches[0].clientY;
        var cpx = latLonToWorldPx(obsMapState.centerLat, obsMapState.centerLon, obsMapState.zoom);
        obsMapState.dragStartLat = cpx.y;
        obsMapState.dragStartLon = cpx.x;
      }, { passive: true });
      vp.addEventListener('touchmove', function (e) {
        if (!obsMapState.dragging || !e.touches || e.touches.length !== 1) return;
        e.preventDefault();
        var dx = e.touches[0].clientX - obsMapState.dragStartX;
        var dy = e.touches[0].clientY - obsMapState.dragStartY;
        var ll = worldPxToLatLon(obsMapState.dragStartLon - dx, obsMapState.dragStartLat - dy, obsMapState.zoom);
        obsMapState.centerLat = Math.max(-80, Math.min(80, ll.lat));
        obsMapState.centerLon = ll.lon;
        renderObsMap();
      }, { passive: false });
      vp.addEventListener('touchend', function () {
        obsMapState.dragging = false;
      });
      vp.addEventListener('wheel', function (e) {
        e.preventDefault();
        obsMapState.zoom = Math.max(6, Math.min(15, obsMapState.zoom + (e.deltaY < 0 ? 1 : -1)));
        renderObsMap();
      }, { passive: false });
    }
  }

  /* =====================================================================
     PWA: SERVICE WORKER & BOTAO DE INSTALACAO
     ===================================================================== */
  var deferredInstallPrompt = null;

  function isStandalonePwa() {
    return Boolean(
      (window.matchMedia && window.matchMedia('(display-mode: standalone)').matches) ||
      window.navigator.standalone === true
    );
  }

  function isIosSafariInstallable() {
    var ua = (window.navigator && window.navigator.userAgent) ? window.navigator.userAgent.toLowerCase() : '';
    var isIos = /iphone|ipad|ipod/.test(ua);
    return isIos && !isStandalonePwa();
  }

  function setupPwa() {
    var installBtn = document.getElementById('btnInstallPwa');
    var proto = window.location ? window.location.protocol : '';
    var host = window.location ? window.location.hostname : '';
    var canRegisterSw = ('serviceWorker' in navigator) &&
      (proto === 'https:' || host === 'localhost' || host === '127.0.0.1');

    if (canRegisterSw) {
      window.addEventListener('load', function () {
        navigator.serviceWorker.register('./sw.js', { scope: './' }).then(function (reg) {
          var showUpdateBanner = function () {
            var banner = document.getElementById('pwaUpdateBanner');
            if (banner) banner.style.display = 'flex';
          };
          if (reg.waiting && navigator.serviceWorker.controller) {
            showUpdateBanner();
          }
          reg.addEventListener('updatefound', function () {
            var nw = reg.installing;
            if (!nw) return;
            nw.addEventListener('statechange', function () {
              if (nw.state === 'installed' && navigator.serviceWorker.controller) {
                showUpdateBanner();
              }
            });
          });
        }).catch(function () {
          // Falha silenciosa caso bloqueado por contexto restrito
        });
      });
      var btnReload = document.getElementById('btnPwaReloadNow');
      if (btnReload) {
        btnReload.addEventListener('click', function () {
          window.location.reload();
        });
      }
    }

    if (!installBtn || isStandalonePwa()) return;

    if (isIosSafariInstallable()) {
      installBtn.style.display = '';
    }

    window.addEventListener('beforeinstallprompt', function (e) {
      e.preventDefault();
      deferredInstallPrompt = e;
      if (!isStandalonePwa()) {
        installBtn.style.display = '';
      }
    });

    window.addEventListener('appinstalled', function () {
      deferredInstallPrompt = null;
      installBtn.style.display = 'none';
      showToast('Aplicativo SPAC instalado com sucesso!');
    });

    installBtn.addEventListener('click', function () {
      closeMobileSidebar();
      if (deferredInstallPrompt) {
        deferredInstallPrompt.prompt();
        deferredInstallPrompt.userChoice.then(function (choice) {
          if (choice && choice.outcome === 'accepted') {
            installBtn.style.display = 'none';
          }
          deferredInstallPrompt = null;
        });
      } else if (isIosSafariInstallable()) {
        showToast('No iPhone/iPad: toque em Compartilhar (↑) e escolha "Adicionar à Tela de Início".');
      }
    });
  }

  /* =====================================================================
     VIEW 7: EVENTOS EXTREMOS (MULTI-FENOMENO)
     ===================================================================== */
  var lastExtremesBundle = null;
  var lastExtPortId = null;

  var HAZARD_SHORT = {
    ressaca: 'Ressaca',
    swell: 'Swell',
    vento: 'Vento/Rajada',
    chuva: 'Chuva',
    mare: 'Maré Extrema'
  };

  function renderHazardPills(hazards) {
    return (hazards || []).map(function (id) {
      return '<span class="hazard-pill ' + escapeHtml(id) + '">' + escapeHtml(HAZARD_SHORT[id] || id) + '</span>';
    }).join('');
  }

  function applyExtremesDefaultThresholds(portId) {
    var pid = portId || state.portId;
    var cfg = (AE && AE.DEFAULT_EXTREME_THRESHOLDS_BY_PORT && AE.DEFAULT_EXTREME_THRESHOLDS_BY_PORT[pid]) ||
      { hsMin: 2.15, tpMin: 13.5, windMin: 35, gustMin: 60, rainMin: 25, tideMin: 2.55 };
    var hsEl = document.getElementById('extThHs');
    var tpEl = document.getElementById('extThTp');
    var wEl = document.getElementById('extThWind');
    var gEl = document.getElementById('extThGust');
    var rEl = document.getElementById('extThRain');
    var tEl = document.getElementById('extThTide');
    if (hsEl) hsEl.value = cfg.hsMin.toFixed(2);
    if (tpEl) tpEl.value = cfg.tpMin.toFixed(1);
    if (wEl) wEl.value = String(cfg.windMin);
    if (gEl) gEl.value = String(cfg.gustMin);
    if (rEl) rEl.value = String(cfg.rainMin);
    if (tEl) tEl.value = cfg.tideMin.toFixed(2);
    lastExtPortId = pid;
  }

  function applyExtremesPeriodPreset(preset) {
    var mPort = METEO_BY_PORT[getActiveMeteoPortId(state.portId)];
    var minD = (mPort && mPort.stats && mPort.stats.minDate) || '2026-01-01';
    var maxD = (mPort && mPort.stats && mPort.stats.maxDate) || state.date;
    var sEl = document.getElementById('extStartDate');
    var eEl = document.getElementById('extEndDate');
    if (!sEl || !eEl) return;

    if (preset === 'all_2026') {
      sEl.value = minD;
      eEl.value = maxD;
    } else if (preset === 'last_90') {
      sEl.value = TE.addDays(maxD, -90, minD, maxD);
      eEl.value = maxD;
    } else if (preset === 'last_30') {
      sEl.value = TE.addDays(maxD, -30, minD, maxD);
      eEl.value = maxD;
    } else if (preset === 'next_6') {
      var refD = getDefaultDate();
      sEl.value = refD;
      eEl.value = TE.addDays(refD, 6, minD, MAX_DATE);
    }
  }

  function getExtremesThresholds() {
    var defaultTide = (AE && AE.DEFAULT_EXTREME_TIDE_BY_PORT && AE.DEFAULT_EXTREME_TIDE_BY_PORT[state.portId]) || 2.40;
    return {
      hsMin: parseFloat(document.getElementById('extThHs').value) || 2.0,
      tpMin: parseFloat(document.getElementById('extThTp').value) || 12.0,
      windMin: parseFloat(document.getElementById('extThWind').value) || 35,
      gustMin: parseFloat(document.getElementById('extThGust').value) || 50,
      rainMin: parseFloat(document.getElementById('extThRain').value) || 25,
      tideMin: parseFloat(document.getElementById('extThTide').value) || defaultTide,
      typeFilter: document.getElementById('extTypeFilter').value || 'all',
      severityFilter: document.getElementById('extSeverityFilter').value || 'all',
      refDate: getDefaultDate()
    };
  }

  function updateExtremesSidebarBadge() {
    var badge = document.getElementById('navExtremesBadge');
    if (!badge || !AE) return;
    var pIdx = PORT_INDICES[state.portId];
    var mPort = METEO_BY_PORT[getActiveMeteoPortId(state.portId)];
    if (!pIdx || !mPort) {
      badge.style.display = 'none';
      return;
    }
    var refD = getDefaultDate();
    var endD = TE.addDays(refD, 6, MIN_DATE, MAX_DATE);
    var recs = AE.filterPeriodDays(pIdx, mPort, { startDate: refD, endDate: endD, sourceFilter: 'all' });
    var cfg = (AE.DEFAULT_EXTREME_THRESHOLDS_BY_PORT && AE.DEFAULT_EXTREME_THRESHOLDS_BY_PORT[state.portId]) ||
      { hsMin: 2.15, tpMin: 13.5, windMin: 35, gustMin: 60, rainMin: 25, tideMin: 2.55 };
    var res = AE.analyzeMultiHazardExtremes(recs, {
      hsMin: cfg.hsMin, tpMin: cfg.tpMin, windMin: cfg.windMin, gustMin: cfg.gustMin,
      rainMin: cfg.rainMin, tideMin: cfg.tideMin, refDate: refD
    });
    var cnt = res.upcomingAlerts.length;
    if (cnt > 0) {
      badge.textContent = String(cnt);
      badge.style.display = '';
    } else {
      badge.style.display = 'none';
    }
  }

  function renderExtremesView() {
    if (!AE) return;
    syncNatalSectorUI();
    if (lastExtPortId !== state.portId) {
      applyExtremesDefaultThresholds(state.portId);
    }

    var pIdx = PORT_INDICES[state.portId];
    var mPort = METEO_BY_PORT[getActiveMeteoPortId(state.portId)];
    var startDate = document.getElementById('extStartDate').value || '2026-01-01';
    var endDate = document.getElementById('extEndDate').value || '2026-12-31';
    var thresholds = getExtremesThresholds();

    var recs = AE.filterPeriodDays(pIdx, mPort, { startDate: startDate, endDate: endDate, sourceFilter: 'all' });
    var result = AE.analyzeMultiHazardExtremes(recs, thresholds);
    var sortEl = document.getElementById('extSortOrder');
    var sortMode = sortEl ? sortEl.value : 'severity_desc';
    if (sortMode === 'date_desc') {
      result.episodes.sort(function (a, b) { return b.startDate < a.startDate ? -1 : (b.startDate > a.startDate ? 1 : 0); });
      result.days.sort(function (a, b) { return b.date < a.date ? -1 : (b.date > a.date ? 1 : 0); });
    } else if (sortMode === 'date_asc') {
      result.episodes.sort(function (a, b) { return a.startDate < b.startDate ? -1 : (a.startDate > b.startDate ? 1 : 0); });
      result.days.sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); });
    }
    var portLabel = (mPort && mPort.shortName) ? mPort.shortName : pIdx.port.shortName;
    var periodLabel = TE.formatDateBr(startDate) + ' a ' + TE.formatDateBr(endDate);

    // Upcoming 6-day check independent of period filter so banner always reflects active 6-day horizon
    var refD = getDefaultDate();
    var upEnd = TE.addDays(refD, 6, MIN_DATE, MAX_DATE);
    var upRecs = AE.filterPeriodDays(pIdx, mPort, { startDate: refD, endDate: upEnd, sourceFilter: 'all' });
    var upResult = AE.analyzeMultiHazardExtremes(upRecs, {
      hsMin: thresholds.hsMin, tpMin: thresholds.tpMin, windMin: thresholds.windMin,
      gustMin: thresholds.gustMin, rainMin: thresholds.rainMin, tideMin: thresholds.tideMin,
      refDate: refD
    });

    lastExtremesBundle = {
      portName: portLabel,
      periodLabel: periodLabel,
      result: result
    };

    document.getElementById('extPeriodSubtitle').textContent =
      portLabel + ' • ' + periodLabel + ' • ' + result.summary.totalDays + ' dia(s) extremo(s) em ' + result.summary.totalEpisodes + ' episódio(s)';

    // 1. Alert Banner (Next 6 days)
    var bannerEl = document.getElementById('extAlertBanner');
    var alerts = upResult.upcomingAlerts;
    if (!alerts.length) {
      bannerEl.className = 'ext-alert-banner safe';
      bannerEl.innerHTML =
        '<div>' +
          '<div class="ext-alert-title">✓ Sem alertas extremos nos próximos 6 dias (' + TE.formatDateBr(refD) + ' a ' + TE.formatDateBr(upEnd) + ')</div>' +
          '<div class="ext-alert-sub">Nenhum dos 5 fenômenos ultrapassa os limiares configurados para ' + escapeHtml(portLabel) + '.</div>' +
        '</div>';
    } else {
      var topSev = alerts.some(function (a) { return a.severity === 'critico'; }) ? 'critico'
        : (alerts.some(function (a) { return a.severity === 'alto'; }) ? 'alto' : 'moderado');
      var chipsHtml = alerts.slice(0, 4).map(function (a) {
        return '<button type="button" class="btn btn-outline btn-xs" data-ext-open="' + a.date + '">' +
          TE.formatDateBr(a.date).slice(0, 5) + ' • ' + a.hazards.map(function (h) { return HAZARD_SHORT[h] || h; }).join('+') +
        '</button>';
      }).join('');
      bannerEl.className = 'ext-alert-banner ' + topSev;
      bannerEl.innerHTML =
        '<div>' +
          '<div class="ext-alert-title">⚠ ' + alerts.length + ' dia(s) com alerta extremo nos próximos 6 dias (' + topSev.toUpperCase() + ')</div>' +
          '<div class="ext-alert-sub">Janela ' + TE.formatDateBr(refD) + ' a ' + TE.formatDateBr(upEnd) + ' em ' + escapeHtml(portLabel) + '. Clique em uma data para inspecionar no Painel Operacional.</div>' +
        '</div>' +
        '<div class="ext-alert-chips">' + chipsHtml + '</div>';
      bannerEl.querySelectorAll('[data-ext-open]').forEach(function (b) {
        b.addEventListener('click', function () {
          state.date = this.getAttribute('data-ext-open');
          syncTopSelectors();
          setView('dashboard');
        });
      });
    }

    // 2. KPI Cards
    var sm = result.summary;
    document.getElementById('extKpis').innerHTML =
      '<div class="kpi-card">' +
        '<div class="kpi-label">Dias Extremos</div>' +
        '<div class="kpi-value mono">' + sm.totalDays + '</div>' +
        '<div class="kpi-sub">Críticos: ' + sm.criticoDays + ' • Altos: ' + sm.altoDays + ' • Mod.: ' + sm.moderadoDays + '</div>' +
      '</div>' +
      '<div class="kpi-card">' +
        '<div class="kpi-label">Episódios Agrupados</div>' +
        '<div class="kpi-value mono">' + sm.totalEpisodes + '</div>' +
        '<div class="kpi-sub">Maior duração: ' + sm.maxEpisodeDuration + ' dia(s) consecutivo(s)</div>' +
      '</div>' +
      '<div class="kpi-card">' +
        '<div class="kpi-label">Maiores Picos (Onda / Vento)</div>' +
        '<div class="kpi-value mono">' + (sm.peakHs != null ? sm.peakHs.toFixed(2) + ' m' : '—') + '</div>' +
        '<div class="kpi-sub">Vento máx: ' + (sm.peakWind != null ? sm.peakWind.toFixed(1) + ' km/h' : '—') + ' • PM máx: ' + (sm.peakTide != null ? sm.peakTide.toFixed(2) + ' m' : '—') + '</div>' +
      '</div>' +
      '<div class="kpi-card">' +
        '<div class="kpi-label">Ocorrências por Fenômeno</div>' +
        '<div class="kpi-value mono" style="font-size:15px;line-height:1.4">Ressaca ' + sm.countsByType.ressaca + ' • Swell ' + sm.countsByType.swell + '</div>' +
        '<div class="kpi-sub">Vento ' + sm.countsByType.vento + ' • Chuva ' + sm.countsByType.chuva + ' • Maré ' + sm.countsByType.mare + '</div>' +
      '</div>';

    // 3. Episodes Table
    var epEl = document.getElementById('extEpisodesContainer');
    if (!result.episodes.length) {
      epEl.innerHTML = '<div class="empty-state">Nenhum episódio extremo encontrado com os filtros e limiares atuais.</div>';
    } else {
      var epRows = result.episodes.slice(0, 30).map(function (ep, idx) {
        var sevBadge = ep.maxSeverity === 'critico' ? 'badge-conflict' : (ep.maxSeverity === 'alto' ? 'badge-warning' : 'badge-neutral');
        var rangeTxt = ep.startDate === ep.endDate ? TE.formatDateBr(ep.startDate) : (TE.formatDateBr(ep.startDate) + ' → ' + TE.formatDateBr(ep.endDate));
        return (
          '<tr>' +
            '<td class="mono">#' + (idx + 1) + '</td>' +
            '<td class="mono"><strong>' + rangeTxt + '</strong></td>' +
            '<td class="mono">' + ep.durationDays + 'd</td>' +
            '<td><span class="badge ' + sevBadge + '">' + ep.maxSeverity.toUpperCase() + '</span></td>' +
            '<td>' + renderHazardPills(ep.hazards) + '</td>' +
            '<td class="mono">' + (ep.hsPeak != null ? ep.hsPeak.toFixed(2) + ' m' : '—') + '</td>' +
            '<td class="mono">' + (ep.tpPeak != null ? ep.tpPeak.toFixed(1) + ' s' : '—') + '</td>' +
            '<td class="mono">' + (ep.windPeak != null ? ep.windPeak.toFixed(1) + ' km/h' : '—') + '</td>' +
            '<td class="mono">' + (ep.tidePeak != null ? ep.tidePeak.toFixed(2) + ' m' : '—') + '</td>' +
            '<td><button type="button" class="btn btn-outline btn-xs" data-ext-open="' + ep.peakDate + '">Abrir Pico</button></td>' +
          '</tr>'
        );
      }).join('');
      epEl.innerHTML =
        '<table class="data-table"><thead><tr>' +
          '<th>Ep.</th><th>Período</th><th>Dur.</th><th>Severidade</th><th>Fenômenos</th><th>Hs Pico</th><th>Tp Pico</th><th>Vento Pico</th><th>PM Pico</th><th>Ação</th>' +
        '</tr></thead><tbody>' + epRows + '</tbody></table>';
      epEl.querySelectorAll('[data-ext-open]').forEach(function (b) {
        b.addEventListener('click', function () {
          state.date = this.getAttribute('data-ext-open');
          syncTopSelectors();
          setView('dashboard');
        });
      });
    }

    // 4. Monthly Frequency SVG Chart
    CR.renderExtremesMonthlyChart(document.getElementById('extMonthlyChartContainer'), result.byMonth);

    // 5. Detailed Days Table
    var daysEl = document.getElementById('extDaysContainer');
    if (!result.days.length) {
      daysEl.innerHTML = '<div class="empty-state">Nenhum dia extremo encontrado com os critérios selecionados.</div>';
    } else {
      var dayRows = result.days.slice(0, 60).map(function (d) {
        var sevBadge = d.severity === 'critico' ? 'badge-conflict' : (d.severity === 'alto' ? 'badge-warning' : 'badge-neutral');
        return (
          '<tr>' +
            '<td class="mono"><strong>' + TE.formatDateBr(d.date) + '</strong> (' + escapeHtml(d.weekday) + ')</td>' +
            '<td><span class="badge ' + sevBadge + '">' + d.severity.toUpperCase() + '</span></td>' +
            '<td>' + renderHazardPills(d.hazards) + '</td>' +
            '<td class="mono">' + (d.hsMax != null ? d.hsMax.toFixed(2) + ' m' : '—') + '</td>' +
            '<td class="mono">' + (d.tpMean != null ? d.tpMean.toFixed(1) + ' s' : '—') + '</td>' +
            '<td class="mono">' + (d.windMax != null ? d.windMax.toFixed(1) + ' km/h' : '—') + '</td>' +
            '<td class="mono">' + (d.gustMax != null ? d.gustMax.toFixed(1) + ' km/h' : '—') + '</td>' +
            '<td class="mono">' + (d.rainMm != null ? d.rainMm.toFixed(1) + ' mm' : '—') + '</td>' +
            '<td class="mono">' + (d.tideMax != null ? d.tideMax.toFixed(2) + ' m' : '—') + '</td>' +
            '<td><button type="button" class="btn btn-outline btn-xs" data-ext-open="' + d.date + '">Abrir Dia</button></td>' +
          '</tr>'
        );
      }).join('');
      daysEl.innerHTML =
        '<table class="data-table"><thead><tr>' +
          '<th>Data</th><th>Severidade</th><th>Fenômenos</th><th>Hs Máx</th><th>Tp Méd</th><th>Vento</th><th>Rajada</th><th>Chuva</th><th>PM Máx</th><th>Ação</th>' +
        '</tr></thead><tbody>' + dayRows + '</tbody></table>';
      daysEl.querySelectorAll('[data-ext-open]').forEach(function (b) {
        b.addEventListener('click', function () {
          state.date = this.getAttribute('data-ext-open');
          syncTopSelectors();
          setView('dashboard');
        });
      });
    }
  }

  function exportExtremesExcel() {
    if (!EM || !lastExtremesBundle) {
      showToast('Sem dados de eventos extremos para exportar.');
      return;
    }
    EM.downloadExtremesXlsx(lastExtremesBundle, 'eventos_extremos_' + state.portId + '_2026.xlsx');
    showToast('Relatório de Eventos Extremos exportado em Excel (.xlsx)!');
  }

  function bindExtremesEvents() {
    var presetEl = document.getElementById('extPeriodPreset');
    if (presetEl) {
      presetEl.addEventListener('change', function () {
        if (this.value !== 'custom') applyExtremesPeriodPreset(this.value);
        renderExtremesView();
      });
    }
    ['extStartDate', 'extEndDate'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) {
        el.addEventListener('change', function () {
          if (presetEl) presetEl.value = 'custom';
          renderExtremesView();
        });
      }
    });
    ['extTypeFilter', 'extSeverityFilter', 'extSortOrder', 'extThHs', 'extThTp', 'extThWind', 'extThGust', 'extThRain', 'extThTide'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('change', renderExtremesView);
    });
    var natalSel3 = document.getElementById('extNatalSectorSelect');
    if (natalSel3) {
      natalSel3.addEventListener('change', function () {
        state.natalSector = this.value;
        syncNatalSectorUI();
        updateExtremesSidebarBadge();
        renderDayMeteoPanel();
        if (state.view === 'analytics') renderAnalyticsView();
        if (state.view === 'extremes') renderExtremesView();
      });
    }
    var btnReset = document.getElementById('btnExtResetThresholds');
    if (btnReset) {
      btnReset.addEventListener('click', function () {
        document.getElementById('extTypeFilter').value = 'all';
        document.getElementById('extSeverityFilter').value = 'all';
        applyExtremesDefaultThresholds(state.portId);
        renderExtremesView();
        showToast('Limiares padrão restaurados.');
      });
    }
    var btnExp = document.getElementById('btnExportExtremesExcel');
    if (btnExp) btnExp.addEventListener('click', exportExtremesExcel);

    bindExtremesNotifyEvents();
  }

  /* =====================================================================
     NOTIFICACOES DE EVENTOS EXTREMOS FUTUROS (PWA + CALENDARIO .ICS)
     ===================================================================== */
  var EXT_NOTIFY_PREFS_KEY = 'spac_ext_notify_prefs_v1';
  var EXT_NOTIFY_SENT_KEY = 'spac_ext_notify_sent_v1';

  function loadExtNotifyPrefs() {
    var def = { enabled: false, minSeverity: 'alto', horizonDays: 6, scope: 'active' };
    try {
      var raw = localStorage.getItem(EXT_NOTIFY_PREFS_KEY);
      if (!raw) return def;
      var parsed = JSON.parse(raw);
      return {
        enabled: Boolean(parsed.enabled),
        minSeverity: parsed.minSeverity || 'alto',
        horizonDays: parseInt(parsed.horizonDays, 10) || 6,
        scope: parsed.scope === 'all' ? 'all' : 'active'
      };
    } catch (e) {
      return def;
    }
  }

  function saveExtNotifyPrefs(prefs) {
    try {
      localStorage.setItem(EXT_NOTIFY_PREFS_KEY, JSON.stringify(prefs));
    } catch (e) {}
  }

  function collectUpcomingExtremeAlerts(prefs) {
    if (!AE) return [];
    var p = prefs || loadExtNotifyPrefs();
    var sevRank = { moderado: 1, alto: 2, critico: 3 };
    var minRank = sevRank[p.minSeverity] || 2;
    var refD = getDefaultDate();
    var endD = TE.addDays(refD, p.horizonDays || 6, MIN_DATE, MAX_DATE);
    var portIds = p.scope === 'all' ? Object.keys(PORT_INDICES) : [state.portId];
    var list = [];

    for (var i = 0; i < portIds.length; i++) {
      var pid = portIds[i];
      var pIdx = PORT_INDICES[pid];
      var mId = pid === 'natal' ? getActiveMeteoPortId('natal') : pid;
      var mPort = METEO_BY_PORT[mId];
      if (!pIdx || !mPort) continue;

      var cfg = (AE.DEFAULT_EXTREME_THRESHOLDS_BY_PORT && AE.DEFAULT_EXTREME_THRESHOLDS_BY_PORT[pid]) ||
        { hsMin: 2.15, tpMin: 13.5, windMin: 35, gustMin: 60, rainMin: 25, tideMin: 2.55 };
      var recs = AE.filterPeriodDays(pIdx, mPort, { startDate: refD, endDate: endD, sourceFilter: 'all' });
      var res = AE.analyzeMultiHazardExtremes(recs, {
        hsMin: cfg.hsMin, tpMin: cfg.tpMin, windMin: cfg.windMin,
        gustMin: cfg.gustMin, rainMin: cfg.rainMin, tideMin: cfg.tideMin,
        refDate: refD
      });
      var portLabel = mPort.shortName || pIdx.port.shortName;
      for (var j = 0; j < res.days.length; j++) {
        var d = res.days[j];
        if ((sevRank[d.severity] || 0) >= minRank) {
          list.push({
            portId: pid,
            portName: portLabel,
            date: d.date,
            severity: d.severity,
            hazards: d.hazards,
            hsMax: d.hsMax,
            windMax: d.windMax,
            tideMax: d.tideMax,
            rainMm: d.rainMm
          });
        }
      }
    }
    list.sort(function (a, b) { return a.date < b.date ? -1 : (a.date > b.date ? 1 : 0); });
    return list;
  }

  function showSpacNotification(title, body, tag) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return Promise.resolve(false);
    var opts = {
      body: body,
      icon: './icons/icon-192.png',
      badge: './icons/badge-96.png',
      tag: tag || 'spac-extreme-alert',
      renotify: true,
      data: { url: './#extremes' }
    };
    if ('serviceWorker' in navigator) {
      return navigator.serviceWorker.ready.then(function (reg) {
        if (reg && reg.showNotification) {
          return reg.showNotification(title, opts).then(function () { return true; });
        }
        new Notification(title, opts);
        return true;
      }).catch(function () {
        try { new Notification(title, opts); return true; } catch (e) { return false; }
      });
    }
    try {
      new Notification(title, opts);
      return Promise.resolve(true);
    } catch (e) {
      return Promise.resolve(false);
    }
  }

  function checkAndDispatchExtremeNotifications(force) {
    var prefs = loadExtNotifyPrefs();
    syncExtNotifyButtonUi(prefs);
    if (!prefs.enabled && !force) return;
    if (!('Notification' in window) || Notification.permission !== 'granted') return;

    var alerts = collectUpcomingExtremeAlerts(prefs);
    if (!alerts.length) return;

    var todayKey = getDefaultDate();
    var sentMap = {};
    try { sentMap = JSON.parse(localStorage.getItem(EXT_NOTIFY_SENT_KEY) || '{}'); } catch (e) { sentMap = {}; }

    var toNotify = alerts.filter(function (a) {
      var k = todayKey + '|' + a.portId + '|' + a.date + '|' + a.severity;
      return force || !sentMap[k];
    });
    if (!toNotify.length) return;

    var first = toNotify[0];
    var hzTxt = first.hazards.map(function (h) { return HAZARD_SHORT[h] || h; }).join(' + ');
    var title = 'SPAC Alerta (' + first.severity.toUpperCase() + '): ' + first.portName;
    var body = toNotify.length === 1
      ? TE.formatDateBr(first.date) + ' • ' + hzTxt + (first.hsMax != null ? ' • Hs ' + first.hsMax.toFixed(2) + ' m' : '')
      : toNotify.length + ' eventos extremos futuros (próximo: ' + TE.formatDateBr(first.date) + ' — ' + hzTxt + ').';

    showSpacNotification(title, body, 'spac-ext-' + todayKey).then(function (ok) {
      if (!ok) return;
      for (var i = 0; i < toNotify.length; i++) {
        var a = toNotify[i];
        sentMap[todayKey + '|' + a.portId + '|' + a.date + '|' + a.severity] = true;
      }
      try { localStorage.setItem(EXT_NOTIFY_SENT_KEY, JSON.stringify(sentMap)); } catch (e) {}
    });
  }

  function syncExtNotifyButtonUi(prefs) {
    var btn = document.getElementById('btnExtNotifyConfig');
    var lbl = document.getElementById('extNotifyBtnLabel');
    if (!btn || !lbl) return;
    var p = prefs || loadExtNotifyPrefs();
    var granted = ('Notification' in window) && Notification.permission === 'granted';
    var active = p.enabled && granted;
    btn.classList.toggle('btn-notify-active', active);
    lbl.textContent = active ? 'Alertas Ativos' : 'Notificações';
  }

  function renderExtNotifyModalStatus() {
    var statusEl = document.getElementById('extNotifyStatusBanner');
    var prevEl = document.getElementById('extNotifyUpcomingPreview');
    if (!statusEl || !prevEl) return;

    if (!('Notification' in window)) {
      statusEl.className = 'ext-notify-status denied';
      statusEl.innerHTML = '<strong>Navegador sem API de Notificações.</strong> No iPhone, instale o SPAC na Tela de Início (Safari → Compartilhar → Adicionar à Tela de Início) ou use <strong>📅 Lembretes (.ics)</strong>.';
    } else if (Notification.permission === 'granted') {
      statusEl.className = 'ext-notify-status granted';
      statusEl.innerHTML = '✓ <strong>Permissão de notificações concedida</strong> neste dispositivo.';
    } else if (Notification.permission === 'denied') {
      statusEl.className = 'ext-notify-status denied';
      statusEl.innerHTML = '✕ <strong>Notificações bloqueadas</strong> nas configurações do navegador. Libere o site nas permissões ou use <strong>📅 Lembretes (.ics)</strong>.';
    } else {
      statusEl.className = 'ext-notify-status';
      statusEl.innerHTML = 'Ao salvar com os alertas ativados, o navegador solicitará permissão para enviar notificações.';
    }

    var draftPrefs = {
      enabled: document.getElementById('extNotifyEnabled').checked,
      minSeverity: document.getElementById('extNotifyMinSeverity').value,
      horizonDays: parseInt(document.getElementById('extNotifyHorizon').value, 10) || 6,
      scope: document.getElementById('extNotifyScope').value
    };
    var alerts = collectUpcomingExtremeAlerts(draftPrefs);
    if (!alerts.length) {
      prevEl.innerHTML = '<strong>Prévia:</strong> Nenhum evento extremo futuro encontrado nos próximos ' + draftPrefs.horizonDays + ' dias com a severidade escolhida.';
    } else {
      var lines = alerts.slice(0, 5).map(function (a) {
        var hz = a.hazards.map(function (h) { return HAZARD_SHORT[h] || h; }).join(' + ');
        return '• <strong>' + TE.formatDateBr(a.date) + '</strong> — ' + escapeHtml(a.portName) + ' (' + a.severity.toUpperCase() + ': ' + escapeHtml(hz) + ')';
      }).join('<br>');
      prevEl.innerHTML = '<strong>' + alerts.length + ' evento(s) futuro(s) no horizonte:</strong><br>' + lines;
    }
  }

  function downloadExtremesIcs(alerts) {
    if (!alerts || !alerts.length) {
      showToast('Nenhum evento extremo futuro no horizonte escolhido para gerar lembrete .ics.');
      return;
    }
    var nowStamp = new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z';
    var lines = [
      'BEGIN:VCALENDAR',
      'VERSION:2.0',
      'PRODID:-//SPAC//Eventos Extremos Costeiros//PT-BR',
      'CALSCALE:GREGORIAN',
      'METHOD:PUBLISH'
    ];
    for (var i = 0; i < alerts.length; i++) {
      var a = alerts[i];
      var dCompact = a.date.replace(/-/g, '');
      var nextDay = TE.addDays(a.date, 1, MIN_DATE, MAX_DATE).replace(/-/g, '');
      var hz = a.hazards.map(function (h) { return HAZARD_SHORT[h] || h; }).join(' + ');
      var desc = 'Alerta ' + a.severity.toUpperCase() + ' em ' + a.portName + ' (' + hz + ').' +
        (a.hsMax != null ? ' Hs max: ' + a.hsMax.toFixed(2) + ' m.' : '') +
        (a.windMax != null ? ' Vento max: ' + a.windMax.toFixed(1) + ' km/h.' : '') +
        (a.tideMax != null ? ' PM max: ' + a.tideMax.toFixed(2) + ' m.' : '');
      lines.push(
        'BEGIN:VEVENT',
        'UID:spac-ext-' + a.portId + '-' + dCompact + '@spacmares',
        'DTSTAMP:' + nowStamp,
        'DTSTART;VALUE=DATE:' + dCompact,
        'DTEND;VALUE=DATE:' + nextDay,
        'SUMMARY:SPAC Alerta (' + a.severity.toUpperCase() + ') — ' + a.portName + ' (' + hz + ')',
        'DESCRIPTION:' + desc,
        'BEGIN:VALARM',
        'TRIGGER:-PT12H',
        'ACTION:DISPLAY',
        'DESCRIPTION:Alerta SPAC para amanhã: ' + hz,
        'END:VALARM',
        'END:VEVENT'
      );
    }
    lines.push('END:VCALENDAR');
    var blob = new Blob([lines.join('\r\n')], { type: 'text/calendar;charset=utf-8' });
    var url = URL.createObjectURL(blob);
    var link = document.createElement('a');
    link.href = url;
    link.download = 'alertas_extremos_spac_' + getDefaultDate() + '.ics';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    URL.revokeObjectURL(url);
    showToast('Arquivo .ics gerado com ' + alerts.length + ' lembrete(s) para o Calendário!');
  }

  function openExtNotifyModal() {
    var modal = document.getElementById('extNotifyModal');
    if (!modal) return;
    var prefs = loadExtNotifyPrefs();
    document.getElementById('extNotifyEnabled').checked = prefs.enabled;
    document.getElementById('extNotifyMinSeverity').value = prefs.minSeverity;
    document.getElementById('extNotifyHorizon').value = String(prefs.horizonDays);
    document.getElementById('extNotifyScope').value = prefs.scope;
    renderExtNotifyModalStatus();
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
  }

  function closeExtNotifyModal() {
    var modal = document.getElementById('extNotifyModal');
    if (!modal) return;
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
  }

  function bindExtremesNotifyEvents() {
    var btnOpen = document.getElementById('btnExtNotifyConfig');
    var modal = document.getElementById('extNotifyModal');
    var btnClose = document.getElementById('btnCloseExtNotifyModal');
    var btnSave = document.getElementById('btnExtNotifySave');
    var btnTest = document.getElementById('btnExtNotifyTest');
    var btnIcs = document.getElementById('btnExtExportIcs');

    if (btnOpen) btnOpen.addEventListener('click', openExtNotifyModal);
    if (btnClose) btnClose.addEventListener('click', closeExtNotifyModal);
    if (modal) {
      modal.addEventListener('click', function (e) {
        if (e.target === modal) closeExtNotifyModal();
      });
    }
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && modal && modal.classList.contains('open')) closeExtNotifyModal();
    });

    ['extNotifyEnabled', 'extNotifyMinSeverity', 'extNotifyHorizon', 'extNotifyScope'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('change', renderExtNotifyModalStatus);
    });

    if (btnSave) {
      btnSave.addEventListener('click', function () {
        var prefs = {
          enabled: document.getElementById('extNotifyEnabled').checked,
          minSeverity: document.getElementById('extNotifyMinSeverity').value,
          horizonDays: parseInt(document.getElementById('extNotifyHorizon').value, 10) || 6,
          scope: document.getElementById('extNotifyScope').value
        };
        if (prefs.enabled && ('Notification' in window) && Notification.permission === 'default') {
          Notification.requestPermission().then(function (perm) {
            if (perm !== 'granted') {
              prefs.enabled = false;
              showToast('Permissão negada. Use 📅 Lembretes (.ics) para alertas no Calendário.');
            } else {
              showToast('Notificações de eventos extremos ativadas!');
            }
            saveExtNotifyPrefs(prefs);
            syncExtNotifyButtonUi(prefs);
            renderExtNotifyModalStatus();
            if (prefs.enabled) checkAndDispatchExtremeNotifications(true);
            closeExtNotifyModal();
          });
          return;
        }
        saveExtNotifyPrefs(prefs);
        syncExtNotifyButtonUi(prefs);
        showToast(prefs.enabled ? 'Preferências de alertas salvas!' : 'Alertas automáticos desativados.');
        if (prefs.enabled) checkAndDispatchExtremeNotifications(false);
        closeExtNotifyModal();
      });
    }

    if (btnTest) {
      btnTest.addEventListener('click', function () {
        if (!('Notification' in window)) {
          showToast('Este navegador não suporta notificações. Use 📅 Lembretes (.ics).');
          return;
        }
        var fireTest = function () {
          showSpacNotification(
            'SPAC — Teste de Alerta Costeiro',
            'As notificações de eventos extremos futuros estão funcionando neste dispositivo!',
            'spac-test-' + Date.now()
          ).then(function (ok) {
            if (ok) showToast('Notificação de teste enviada!');
            else showToast('Não foi possível exibir a notificação.');
          });
        };
        if (Notification.permission === 'granted') {
          fireTest();
        } else if (Notification.permission === 'default') {
          Notification.requestPermission().then(function (perm) {
            renderExtNotifyModalStatus();
            if (perm === 'granted') fireTest();
            else showToast('Permissão de notificação não concedida.');
          });
        } else {
          showToast('Notificações bloqueadas nas configurações do navegador.');
        }
      });
    }

    if (btnIcs) {
      btnIcs.addEventListener('click', function () {
        var draftPrefs = {
          enabled: true,
          minSeverity: document.getElementById('extNotifyMinSeverity').value,
          horizonDays: parseInt(document.getElementById('extNotifyHorizon').value, 10) || 6,
          scope: document.getElementById('extNotifyScope').value
        };
        downloadExtremesIcs(collectUpcomingExtremeAlerts(draftPrefs));
      });
    }

    syncExtNotifyButtonUi();
  }

  /* =====================================================================
     MATERIAL DESIGN 3: INK RIPPLE & LIGHT/DARK TONAL THEME
     ===================================================================== */
  var THEME_STORAGE_KEY = 'spac_m3_theme_v1';

  function applyM3Theme(theme) {
    var mode = theme === 'dark' ? 'dark' : 'light';
    if (mode === 'dark') {
      document.documentElement.setAttribute('data-theme', 'dark');
      document.documentElement.setAttribute('data-carbon-theme', 'g100');
    } else {
      document.documentElement.removeAttribute('data-theme');
      document.documentElement.setAttribute('data-carbon-theme', 'g10');
    }
    var metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) {
      metaTheme.setAttribute('content', mode === 'dark' ? '#161616' : '#f4f4f4');
    }
    try {
      localStorage.setItem(THEME_STORAGE_KEY, mode);
    } catch (e) {}
  }

  function setupM3Interactions() {
    // 1. Restore & bind M3 Light/Dark tonal theme switcher
    var savedTheme = 'light';
    try {
      var t = localStorage.getItem(THEME_STORAGE_KEY);
      if (t === 'dark' || t === 'light') savedTheme = t;
    } catch (e) {}
    applyM3Theme(savedTheme);

    var themeBtn = document.getElementById('btnToggleTheme');
    if (themeBtn) {
      themeBtn.addEventListener('click', function () {
        var isDark = document.documentElement.getAttribute('data-theme') === 'dark';
        applyM3Theme(isDark ? 'light' : 'dark');
      });
    }

    // 2. Authentic coordinate-based Material Ink Ripple on interactive surfaces
    document.addEventListener('pointerdown', function (ev) {
      if (ev.button && ev.button !== 0) return;
      var target = ev.target && ev.target.closest
        ? ev.target.closest('.btn, .nav-item, .m3-fab, .sidebar-port-pill, .mobile-menu-btn, .m3-theme-toggle, .btn-icon-close')
        : null;
      if (!target || target.disabled) return;
      var rect = target.getBoundingClientRect();
      var size = Math.max(rect.width, rect.height);
      var ripple = document.createElement('span');
      ripple.className = 'm3-ripple';
      ripple.style.width = size + 'px';
      ripple.style.height = size + 'px';
      ripple.style.left = (ev.clientX - rect.left - size / 2) + 'px';
      ripple.style.top = (ev.clientY - rect.top - size / 2) + 'px';
      target.appendChild(ripple);
      setTimeout(function () {
        if (ripple.parentNode) ripple.parentNode.removeChild(ripple);
      }, 600);
    });
  }

  /* =====================================================================
     VIEW 8: MONITORAMENTO COSTEIRO (PERIODIZACAO POR PRAIA)
     ===================================================================== */
  var MONITORING_STORAGE_KEY = 'spac_monitoring_v1';
  var monitoringData = (function () {
    try {
      var raw = localStorage.getItem(MONITORING_STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        return {
          beaches: Array.isArray(parsed.beaches) ? parsed.beaches : [],
          plans: Array.isArray(parsed.plans) ? parsed.plans : [],
          history: Array.isArray(parsed.history) ? parsed.history : []
        };
      }
    } catch (e) {}
    return { beaches: [], plans: [], history: [] };
  }());
  var lastMonitoringSummary = null;

  function saveMonitoringData() {
    try {
      localStorage.setItem(MONITORING_STORAGE_KEY, JSON.stringify(monitoringData));
    } catch (e) {}
  }

  function updateMonitoringSidebarBadge() {
    var badge = document.getElementById('navMonitoringBadge');
    if (!badge || !ME) return;
    if (!monitoringData.plans.length) {
      badge.style.display = 'none';
      return;
    }
    var summary = ME.buildMonitoringSummary(
      monitoringData.beaches, monitoringData.plans, monitoringData.history,
      PORT_INDICES, getDefaultDate(), MIN_DATE, MAX_DATE
    );
    if (summary.overdueOrSoonCount > 0) {
      badge.textContent = String(summary.overdueOrSoonCount);
      badge.style.display = '';
    } else {
      badge.style.display = 'none';
    }
  }

  function syncPlanLastExecution(planId) {
    var pl = monitoringData.plans.find(function (p) { return p.id === planId; });
    if (!pl) return;
    var dates = monitoringData.history
      .filter(function (h) { return h.planId === planId && h.date; })
      .map(function (h) { return h.date; })
      .sort();
    pl.lastExecutionDate = dates.length ? dates[dates.length - 1] : '';
  }

  function recordPlanExecution(planId, execDate, notes) {
    var pl = monitoringData.plans.find(function (p) { return p.id === planId; });
    if (!pl) return;
    var b = monitoringData.beaches.find(function (x) { return x.id === pl.beachId; });
    var dStr = execDate || getDefaultDate();
    monitoringData.history.push({
      id: 'hist_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
      planId: pl.id,
      beachId: pl.beachId,
      beachName: b ? b.name : '',
      planTitle: pl.title,
      date: dStr,
      notes: notes || 'Campanha registrada'
    });
    syncPlanLastExecution(pl.id);
    saveMonitoringData();
    updateMonitoringSidebarBadge();
  }

  function schedulePlanToOs(planId) {
    if (!lastMonitoringSummary) return;
    var item = lastMonitoringSummary.schedule.find(function (s) { return s.plan.id === planId; });
    if (!item) return;
    var preset = TE.getPresetById(item.plan.presetId || 'topografia_praia');
    var sw = item.suggestedWindow;
    var targetDate = sw ? sw.date : item.nextDueDate;
    var startTime = sw ? sw.startTime : '08:00';
    var endTime = sw ? sw.endTime : '10:30';

    var newAct = {
      id: 'act_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
      title: item.plan.title + ' — ' + item.beach.name,
      category: preset ? preset.category : 'Monitoramento',
      portId: item.beach.portId,
      date: targetDate,
      startTime: startTime,
      endTime: endTime,
      team: item.beach.client || '',
      status: 'planejada',
      monitoringPlanId: item.plan.id,
      beachId: item.beach.id,
      criteria: clone(preset ? preset.defaultCriteria : { condition: 'any', daylightOnly: true, safetyMargin: 0.1 }),
      checklist: (preset && preset.defaultChecklist ? preset.defaultChecklist : []).map(function (t) { return { text: t, done: false }; }),
      notes: 'Campanha periódica (' + ME.getPeriodicityLabel(item.plan.periodicity, item.plan.customDays) + ') • Praia: ' + item.beach.name
    };
    state.activities.push(newAct);
    saveActivities(state.activities);
    renderAll();
    showToast('OS agendada para ' + TE.formatDateBr(targetDate) + ' (' + startTime + '–' + endTime + ') em Atividades & OS!');
  }

  function renderMonitoringView() {
    if (!ME) return;
    var refD = getDefaultDate();
    var summary = ME.buildMonitoringSummary(
      monitoringData.beaches, monitoringData.plans, monitoringData.history,
      PORT_INDICES, refD, MIN_DATE, MAX_DATE
    );
    lastMonitoringSummary = summary;
    var k = summary.kpis;

    // 1. KPIs
    document.getElementById('monKpis').innerHTML =
      '<div class="kpi-card"><div class="kpi-label">Praias Monitoradas</div><div class="kpi-value mono">' + k.totalBeaches + '</div><div class="kpi-sub">' + k.totalPlans + ' plano(s) periódico(s) ativo(s)</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">Campanhas em Dia</div><div class="kpi-value mono" style="color:var(--viable)">' + k.emDia + '</div><div class="kpi-sub">' + k.totalCampaignsDone + ' campanha(s) concluída(s) no histórico</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">Vencendo em Breve (≤7d)</div><div class="kpi-value mono" style="color:var(--warning)">' + k.venceEmBreve + '</div><div class="kpi-sub">Prontas para agendamento em OS</div></div>' +
      '<div class="kpi-card"><div class="kpi-label">Atrasadas</div><div class="kpi-value mono" style="color:var(--conflict)">' + k.atrasado + '</div><div class="kpi-sub">Prioridade imediata de campo</div></div>';

    // 2. Beach Cards
    var beachesEl = document.getElementById('monBeachesList');
    if (!summary.byBeach.length) {
      beachesEl.innerHTML =
        '<div class="card"><div class="card-body"><div class="empty-state">' +
          'Nenhuma praia cadastrada ainda. Clique em <strong>+ Nova Praia</strong> acima para cadastrar as praias dos seus contratos e configurar a periodização das atividades.' +
        '</div></div></div>';
    } else {
      beachesEl.innerHTML = summary.byBeach.map(function (entry) {
        var b = entry.beach;
        var portName = getPortName(b.portId);
        var sectorTxt = b.portId === 'natal' ? (' • ' + (b.natalSector === 'natal_ponta_negra' ? 'WW3 Sul (Ponta Negra)' : 'WW3 Norte (Redinha/Meio)')) : '';
        var plansHtml = !entry.plans.length
          ? '<div class="empty-state" style="padding:14px">Nenhum plano periódico cadastrado nesta praia. Clique em <strong>+ Novo Plano</strong>.</div>'
          : '<div class="mon-plan-list">' + entry.plans.map(function (item) {
              var stCls = item.status === 'atrasado' ? 'badge-conflict' : (item.status === 'vence_em_breve' ? 'badge-warning' : 'badge-viable');
              var sw = item.suggestedWindow;
              var winHtml = sw
                ? ' • Janela sugerida: <strong>' + TE.formatDateBr(sw.date) + ' ' + sw.startTime + '–' + sw.endTime + '</strong> (' + escapeHtml(sw.regime) + ')'
                : '';
              return (
                '<div class="mon-plan-item">' +
                  '<div class="mon-plan-info">' +
                    '<div class="mon-plan-title">' + escapeHtml(item.plan.title) + ' <span class="badge ' + stCls + '">' + escapeHtml(item.statusLabel) + '</span></div>' +
                    '<div class="mon-plan-sub">' +
                      escapeHtml(ME.getPeriodicityLabel(item.plan.periodicity, item.plan.customDays)) +
                      ' • Próx.: <strong>' + TE.formatDateBr(item.nextDueDate) + '</strong>' +
                      (item.plan.lastExecutionDate ? ' • Última: ' + TE.formatDateBr(item.plan.lastExecutionDate) : '') +
                      winHtml +
                    '</div>' +
                  '</div>' +
                  '<div class="mon-plan-actions">' +
                    '<button type="button" class="btn btn-primary btn-xs" data-mon-sched="' + escapeHtml(item.plan.id) + '" title="Criar OS em Atividades & OS na melhor janela de maré">📅 Agendar</button>' +
                    '<button type="button" class="btn btn-outline btn-xs" data-mon-done="' + escapeHtml(item.plan.id) + '" title="Registrar campanha executada hoje e avançar ciclo">✓ Registrar</button>' +
                    '<button type="button" class="btn btn-outline btn-xs" data-mon-edit-plan="' + escapeHtml(item.plan.id) + '" title="Editar plano">✎</button>' +
                    '<button type="button" class="btn btn-outline btn-xs" data-mon-del-plan="' + escapeHtml(item.plan.id) + '" title="Excluir plano">🗑</button>' +
                  '</div>' +
                '</div>'
              );
            }).join('') + '</div>';

        return (
          '<div class="card">' +
            '<div class="card-header card-header-wrap">' +
              '<div>' +
                '<h3 class="card-title">' + escapeHtml(b.name) + '</h3>' +
                '<div class="mon-beach-meta">' +
                  (b.client ? '<span>Contrato: <strong>' + escapeHtml(b.client) + '</strong></span>' : '') +
                  '<span>Porto DHN: <strong>' + escapeHtml(portName) + '</strong>' + escapeHtml(sectorTxt) + '</span>' +
                  '<span>Campanhas realizadas: <strong>' + entry.history.length + '</strong></span>' +
                '</div>' +
                (b.notes ? '<p class="card-desc" style="margin-top:4px">' + escapeHtml(b.notes) + '</p>' : '') +
              '</div>' +
              '<div class="toolbar-actions">' +
                '<button type="button" class="btn btn-primary btn-xs" data-mon-add-plan="' + escapeHtml(b.id) + '">+ Novo Plano</button>' +
                '<button type="button" class="btn btn-outline btn-xs" data-mon-edit-beach="' + escapeHtml(b.id) + '">Editar</button>' +
                '<button type="button" class="btn btn-outline btn-xs" data-mon-del-beach="' + escapeHtml(b.id) + '">Excluir</button>' +
              '</div>' +
            '</div>' +
            '<div class="card-body">' + plansHtml + '</div>' +
          '</div>'
        );
      }).join('');

      beachesEl.querySelectorAll('[data-mon-add-plan]').forEach(function (b) {
        b.addEventListener('click', function () { openPlanModal(this.getAttribute('data-mon-add-plan'), null); });
      });
      beachesEl.querySelectorAll('[data-mon-edit-beach]').forEach(function (b) {
        b.addEventListener('click', function () { openBeachModal(this.getAttribute('data-mon-edit-beach')); });
      });
      beachesEl.querySelectorAll('[data-mon-del-beach]').forEach(function (b) {
        b.addEventListener('click', function () {
          var bid = this.getAttribute('data-mon-del-beach');
          if (!confirm('Remover esta praia e seus planos periódicos?')) return;
          monitoringData.beaches = monitoringData.beaches.filter(function (x) { return x.id !== bid; });
          monitoringData.plans = monitoringData.plans.filter(function (x) { return x.beachId !== bid; });
          saveMonitoringData();
          updateMonitoringSidebarBadge();
          renderMonitoringView();
          showToast('Praia removida.');
        });
      });
      beachesEl.querySelectorAll('[data-mon-sched]').forEach(function (b) {
        b.addEventListener('click', function () { schedulePlanToOs(this.getAttribute('data-mon-sched')); });
      });
      beachesEl.querySelectorAll('[data-mon-done]').forEach(function (b) {
        b.addEventListener('click', function () {
          openCampaignModal(this.getAttribute('data-mon-done'), null);
        });
      });
      beachesEl.querySelectorAll('[data-mon-edit-plan]').forEach(function (b) {
        b.addEventListener('click', function () {
          var pid = this.getAttribute('data-mon-edit-plan');
          var pl = monitoringData.plans.find(function (x) { return x.id === pid; });
          if (pl) openPlanModal(pl.beachId, pl.id);
        });
      });
      beachesEl.querySelectorAll('[data-mon-del-plan]').forEach(function (b) {
        b.addEventListener('click', function () {
          var pid = this.getAttribute('data-mon-del-plan');
          if (!confirm('Excluir este plano periódico?')) return;
          monitoringData.plans = monitoringData.plans.filter(function (x) { return x.id !== pid; });
          saveMonitoringData();
          updateMonitoringSidebarBadge();
          renderMonitoringView();
          showToast('Plano excluído.');
        });
      });
    }

    // 3. Consolidated Schedule Table
    var schEl = document.getElementById('monScheduleContainer');
    if (!summary.schedule.length) {
      schEl.innerHTML = '<div class="empty-state">Sem planos periódicos cadastrados para montar o cronograma.</div>';
    } else {
      var rows = summary.schedule.map(function (item) {
        var stCls = item.status === 'atrasado' ? 'badge-conflict' : (item.status === 'vence_em_breve' ? 'badge-warning' : 'badge-viable');
        var sw = item.suggestedWindow;
        var winStr = sw ? (TE.formatDateBr(sw.date) + ' ' + sw.startTime + '–' + sw.endTime) : '—';
        return (
          '<tr>' +
            '<td><strong>' + escapeHtml(item.beach.name) + '</strong></td>' +
            '<td>' + escapeHtml(item.plan.title) + '</td>' +
            '<td>' + escapeHtml(ME.getPeriodicityLabel(item.plan.periodicity, item.plan.customDays)) + '</td>' +
            '<td class="mono">' + TE.formatDateBr(item.nextDueDate) + '</td>' +
            '<td><span class="badge ' + stCls + '">' + escapeHtml(item.statusLabel) + '</span></td>' +
            '<td class="mono">' + winStr + '</td>' +
            '<td><button type="button" class="btn btn-outline btn-xs" data-mon-sched-row="' + escapeHtml(item.plan.id) + '">Agendar OS</button></td>' +
          '</tr>'
        );
      }).join('');
      schEl.innerHTML =
        '<table class="data-table"><thead><tr>' +
          '<th>Praia</th><th>Atividade</th><th>Periodicidade</th><th>Próx. Vencimento</th><th>Status</th><th>Melhor Janela</th><th>Ação</th>' +
        '</tr></thead><tbody>' + rows + '</tbody></table>';
      schEl.querySelectorAll('[data-mon-sched-row]').forEach(function (b) {
        b.addEventListener('click', function () { schedulePlanToOs(this.getAttribute('data-mon-sched-row')); });
      });
    }

    // 4. Campaign History Table (consult, edit, delete)
    var histFilterEl = document.getElementById('monHistoryBeachFilter');
    if (histFilterEl) {
      var prevFilter = histFilterEl.value || 'all';
      histFilterEl.innerHTML = '<option value="all">Todas as praias</option>' +
        monitoringData.beaches.map(function (b) {
          return '<option value="' + escapeHtml(b.id) + '">' + escapeHtml(b.name) + '</option>';
        }).join('');
      if (prevFilter === 'all' || monitoringData.beaches.some(function (b) { return b.id === prevFilter; })) {
        histFilterEl.value = prevFilter;
      } else {
        histFilterEl.value = 'all';
      }
    }

    var histEl = document.getElementById('monHistoryContainer');
    if (histEl) {
      var activeBeachFilter = histFilterEl ? histFilterEl.value : 'all';
      var histList = monitoringData.history.filter(function (h) {
        return activeBeachFilter === 'all' || h.beachId === activeBeachFilter;
      }).slice().sort(function (a, b) {
        if (a.date !== b.date) return a.date < b.date ? 1 : -1;
        return (a.id < b.id) ? 1 : -1;
      });

      if (!histList.length) {
        histEl.innerHTML = '<div class="empty-state">Nenhuma campanha registrada até o momento.</div>';
      } else {
        var hRows = histList.map(function (h) {
          var bObj = monitoringData.beaches.find(function (x) { return x.id === h.beachId; });
          var pObj = monitoringData.plans.find(function (x) { return x.id === h.planId; });
          var bName = bObj ? bObj.name : (h.beachName || '—');
          var pTitle = pObj ? pObj.title : (h.planTitle || '—');
          return (
            '<tr>' +
              '<td class="mono"><strong>' + TE.formatDateBr(h.date) + '</strong></td>' +
              '<td>' + escapeHtml(bName) + '</td>' +
              '<td>' + escapeHtml(pTitle) + '</td>' +
              '<td>' + escapeHtml(h.notes || '—') + '</td>' +
              '<td>' +
                '<div class="toolbar-actions" style="gap:6px">' +
                  '<button type="button" class="btn btn-outline btn-xs" data-mon-edit-hist="' + escapeHtml(h.id) + '">Editar</button>' +
                  '<button type="button" class="btn btn-outline btn-xs" data-mon-del-hist="' + escapeHtml(h.id) + '">Excluir</button>' +
                '</div>' +
              '</td>' +
            '</tr>'
          );
        }).join('');
        histEl.innerHTML =
          '<table class="data-table"><thead><tr>' +
            '<th>Data</th><th>Praia</th><th>Atividade / Plano</th><th>Observações</th><th>Ações</th>' +
          '</tr></thead><tbody>' + hRows + '</tbody></table>';

        histEl.querySelectorAll('[data-mon-edit-hist]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            var hid = this.getAttribute('data-mon-edit-hist');
            var h = monitoringData.history.find(function (x) { return x.id === hid; });
            if (h) openCampaignModal(h.planId, h.id);
          });
        });
        histEl.querySelectorAll('[data-mon-del-hist]').forEach(function (btn) {
          btn.addEventListener('click', function () {
            var hid = this.getAttribute('data-mon-del-hist');
            var h = monitoringData.history.find(function (x) { return x.id === hid; });
            if (!h) return;
            if (!confirm('Excluir o registro desta campanha (' + TE.formatDateBr(h.date) + ')? O próximo vencimento do plano será recalculado.')) return;
            monitoringData.history = monitoringData.history.filter(function (x) { return x.id !== hid; });
            syncPlanLastExecution(h.planId);
            saveMonitoringData();
            updateMonitoringSidebarBadge();
            renderMonitoringView();
            showToast('Registro de campanha excluído e vencimento atualizado.');
          });
        });
      }
    }
  }

  function openBeachModal(beachId) {
    var modal = document.getElementById('beachModal');
    var portSel = document.getElementById('beachPort');
    if (!modal || !portSel) return;
    if (!portSel.options.length) {
      portSel.innerHTML = PORTS.map(function (p) {
        return '<option value="' + escapeHtml(p.id) + '">' + escapeHtml(p.shortName) + ' (' + escapeHtml(p.state) + ')</option>';
      }).join('');
    }
    var existing = beachId ? monitoringData.beaches.find(function (b) { return b.id === beachId; }) : null;
    document.getElementById('beachModalTitle').textContent = existing ? 'Editar Praia / Trecho' : 'Nova Praia / Trecho Monitorado';
    document.getElementById('beachId').value = existing ? existing.id : '';
    document.getElementById('beachName').value = existing ? existing.name : '';
    document.getElementById('beachClient').value = existing ? (existing.client || '') : '';
    portSel.value = existing ? existing.portId : state.portId;
    document.getElementById('beachNatalSector').value = existing ? (existing.natalSector || 'natal') : (state.natalSector || 'natal');
    document.getElementById('beachNotes').value = existing ? (existing.notes || '') : '';
    document.getElementById('beachSectorWrap').style.display = portSel.value === 'natal' ? '' : 'none';
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
  }

  function closeBeachModal() {
    var modal = document.getElementById('beachModal');
    if (!modal) return;
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
  }

  function openPlanModal(beachId, planId) {
    var modal = document.getElementById('planModal');
    var prSel = document.getElementById('planPreset');
    var perSel = document.getElementById('planPeriodicity');
    if (!modal || !prSel || !perSel || !ME) return;
    if (!prSel.options.length) {
      prSel.innerHTML = TE.ACTIVITY_PRESETS.map(function (pr) {
        return '<option value="' + escapeHtml(pr.id) + '">' + escapeHtml(pr.name) + '</option>';
      }).join('');
    }
    if (!perSel.options.length) {
      perSel.innerHTML = ME.PERIODICITIES.map(function (p) {
        return '<option value="' + escapeHtml(p.id) + '">' + escapeHtml(p.label) + '</option>';
      }).join('');
    }
    var beach = monitoringData.beaches.find(function (b) { return b.id === beachId; });
    var existing = planId ? monitoringData.plans.find(function (p) { return p.id === planId; }) : null;
    document.getElementById('planModalTitle').textContent = existing ? 'Editar Plano Periódico' : 'Novo Plano Periódico';
    document.getElementById('planModalSubtitle').textContent = beach ? ('Praia: ' + beach.name) : 'Configure a recorrência e o critério de maré';
    document.getElementById('planId').value = existing ? existing.id : '';
    document.getElementById('planBeachId').value = beachId;
    prSel.value = existing ? existing.presetId : 'topografia_praia';
    var prObj = TE.getPresetById(prSel.value);
    document.getElementById('planTitle').value = existing ? existing.title : (prObj ? prObj.name : '');
    perSel.value = existing ? existing.periodicity : 'mensal';
    document.getElementById('planCustomDays').value = existing && existing.customDays ? existing.customDays : 30;
    document.getElementById('planCustomDaysWrap').style.display = perSel.value === 'custom' ? '' : 'none';
    document.getElementById('planRegime').value = existing ? (existing.regimePreference || 'any') : 'any';
    document.getElementById('planDuration').value = existing ? (existing.durationMin || 150) : (prObj ? prObj.defaultDurationMin : 150);
    document.getElementById('planStartDate').value = existing ? (existing.startDate || getDefaultDate()) : getDefaultDate();
    document.getElementById('planLastDate').value = existing ? (existing.lastExecutionDate || '') : '';
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
  }

  function closePlanModal() {
    var modal = document.getElementById('planModal');
    if (!modal) return;
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
  }

  function openCampaignModal(planId, histId) {
    var modal = document.getElementById('campaignModal');
    if (!modal) return;
    var existing = histId ? monitoringData.history.find(function (x) { return x.id === histId; }) : null;
    var pl = monitoringData.plans.find(function (x) { return x.id === (existing ? existing.planId : planId); });
    var b = pl ? monitoringData.beaches.find(function (x) { return x.id === pl.beachId; }) : null;

    document.getElementById('campaignModalTitle').textContent = existing ? 'Editar Campanha Realizada' : 'Registrar Campanha';
    document.getElementById('campaignModalSubtitle').textContent =
      (b ? b.name : (existing && existing.beachName ? existing.beachName : '')) +
      (pl ? (' • ' + pl.title) : (existing && existing.planTitle ? (' • ' + existing.planTitle) : ''));
    document.getElementById('campaignId').value = existing ? existing.id : '';
    document.getElementById('campaignPlanId').value = existing ? existing.planId : (planId || '');
    document.getElementById('campaignDate').value = existing ? existing.date : getDefaultDate();
    document.getElementById('campaignNotes').value = existing ? (existing.notes || '') : '';
    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
  }

  function closeCampaignModal() {
    var modal = document.getElementById('campaignModal');
    if (!modal) return;
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
  }

  function bindMonitoringEvents() {
    var btnNewB = document.getElementById('btnNewBeach');
    if (btnNewB) btnNewB.addEventListener('click', function () { openBeachModal(null); });

    var bModal = document.getElementById('beachModal');
    var btnCloseB = document.getElementById('btnCloseBeachModal');
    var btnCancelB = document.getElementById('btnCancelBeachModal');
    if (btnCloseB) btnCloseB.addEventListener('click', closeBeachModal);
    if (btnCancelB) btnCancelB.addEventListener('click', closeBeachModal);
    if (bModal) bModal.addEventListener('click', function (e) { if (e.target === bModal) closeBeachModal(); });

    var bPort = document.getElementById('beachPort');
    if (bPort) {
      bPort.addEventListener('change', function () {
        document.getElementById('beachSectorWrap').style.display = this.value === 'natal' ? '' : 'none';
      });
    }

    var bForm = document.getElementById('beachForm');
    if (bForm) {
      bForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var id = document.getElementById('beachId').value;
        var obj = {
          id: id || ('beach_' + Date.now()),
          name: document.getElementById('beachName').value.trim(),
          client: document.getElementById('beachClient').value.trim(),
          portId: document.getElementById('beachPort').value,
          natalSector: document.getElementById('beachNatalSector').value,
          notes: document.getElementById('beachNotes').value.trim()
        };
        if (!obj.name) return;
        if (id) {
          var idx = monitoringData.beaches.findIndex(function (x) { return x.id === id; });
          if (idx !== -1) monitoringData.beaches[idx] = obj;
        } else {
          monitoringData.beaches.push(obj);
        }
        saveMonitoringData();
        closeBeachModal();
        renderMonitoringView();
        showToast('Praia salva com sucesso!');
      });
    }

    var pModal = document.getElementById('planModal');
    var btnCloseP = document.getElementById('btnClosePlanModal');
    var btnCancelP = document.getElementById('btnCancelPlanModal');
    if (btnCloseP) btnCloseP.addEventListener('click', closePlanModal);
    if (btnCancelP) btnCancelP.addEventListener('click', closePlanModal);
    if (pModal) pModal.addEventListener('click', function (e) { if (e.target === pModal) closePlanModal(); });

    var perSel = document.getElementById('planPeriodicity');
    if (perSel) {
      perSel.addEventListener('change', function () {
        document.getElementById('planCustomDaysWrap').style.display = this.value === 'custom' ? '' : 'none';
      });
    }
    var prSel = document.getElementById('planPreset');
    if (prSel) {
      prSel.addEventListener('change', function () {
        var pr = TE.getPresetById(this.value);
        if (pr && !document.getElementById('planId').value) {
          document.getElementById('planTitle').value = pr.name;
          document.getElementById('planDuration').value = pr.defaultDurationMin;
        }
      });
    }

    var pForm = document.getElementById('planForm');
    if (pForm) {
      pForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var id = document.getElementById('planId').value;
        var obj = {
          id: id || ('plan_' + Date.now()),
          beachId: document.getElementById('planBeachId').value,
          presetId: document.getElementById('planPreset').value,
          title: document.getElementById('planTitle').value.trim(),
          periodicity: document.getElementById('planPeriodicity').value,
          customDays: parseInt(document.getElementById('planCustomDays').value, 10) || 30,
          regimePreference: document.getElementById('planRegime').value,
          durationMin: parseInt(document.getElementById('planDuration').value, 10) || 120,
          startDate: document.getElementById('planStartDate').value || getDefaultDate(),
          lastExecutionDate: document.getElementById('planLastDate').value || ''
        };
        if (!obj.title) return;
        if (id) {
          var idx = monitoringData.plans.findIndex(function (x) { return x.id === id; });
          if (idx !== -1) monitoringData.plans[idx] = obj;
        } else {
          monitoringData.plans.push(obj);
        }
        saveMonitoringData();
        closePlanModal();
        updateMonitoringSidebarBadge();
        renderMonitoringView();
        showToast('Plano periódico salvo!');
      });
    }

    var cModal = document.getElementById('campaignModal');
    var btnCloseC = document.getElementById('btnCloseCampaignModal');
    var btnCancelC = document.getElementById('btnCancelCampaignModal');
    if (btnCloseC) btnCloseC.addEventListener('click', closeCampaignModal);
    if (btnCancelC) btnCancelC.addEventListener('click', closeCampaignModal);
    if (cModal) cModal.addEventListener('click', function (e) { if (e.target === cModal) closeCampaignModal(); });

    var cForm = document.getElementById('campaignForm');
    if (cForm) {
      cForm.addEventListener('submit', function (e) {
        e.preventDefault();
        var hid = document.getElementById('campaignId').value;
        var pid = document.getElementById('campaignPlanId').value;
        var dStr = document.getElementById('campaignDate').value || getDefaultDate();
        var notes = document.getElementById('campaignNotes').value.trim() || 'Campanha registrada';
        if (hid) {
          var h = monitoringData.history.find(function (x) { return x.id === hid; });
          if (h) {
            h.date = dStr;
            h.notes = notes;
            syncPlanLastExecution(h.planId);
            saveMonitoringData();
            updateMonitoringSidebarBadge();
          }
          closeCampaignModal();
          renderMonitoringView();
          showToast('Campanha atualizada e próximo ciclo recalculado!');
        } else {
          recordPlanExecution(pid, dStr, notes);
          closeCampaignModal();
          renderMonitoringView();
          showToast('Campanha registrada e próximo ciclo atualizado!');
        }
      });
    }

    var histFilterEl = document.getElementById('monHistoryBeachFilter');
    if (histFilterEl) {
      histFilterEl.addEventListener('change', function () {
        renderMonitoringView();
      });
    }

    var btnXlsx = document.getElementById('btnExportMonitoringExcel');
    if (btnXlsx) {
      btnXlsx.addEventListener('click', function () {
        if (!EM || !lastMonitoringSummary) return;
        var enriched = lastMonitoringSummary.schedule.map(function (s) {
          return Object.assign({}, s, {
            portName: getPortName(s.beach.portId),
            periodicityLabel: ME.getPeriodicityLabel(s.plan.periodicity, s.plan.customDays)
          });
        });
        EM.downloadMonitoringXlsx({
          refDate: getDefaultDate(),
          schedule: enriched,
          history: monitoringData.history
        }, 'monitoramento_costeiro_praias_' + getDefaultDate() + '.xlsx');
        showToast('Cronograma de Monitoramento exportado em Excel (.xlsx)!');
      });
    }

    var btnPdf = document.getElementById('btnExportMonitoringPdf');
    if (btnPdf) {
      btnPdf.addEventListener('click', function () {
        if (!EM || !lastMonitoringSummary) return;
        var k = lastMonitoringSummary.kpis;
        var schHtml = document.getElementById('monScheduleContainer') ? document.getElementById('monScheduleContainer').innerHTML : '';
        EM.printExecutiveReportPdf({
          title: 'Relatório Executivo — Monitoramento Costeiro por Praia',
          subtitle: 'Referência: ' + TE.formatDateBr(getDefaultDate()) + ' • ' + k.totalBeaches + ' praia(s) • ' + k.totalPlans + ' plano(s)',
          filename: 'monitoramento_costeiro_' + getDefaultDate(),
          kpis: [
            { label: 'Praias Monitoradas', value: String(k.totalBeaches), sub: k.totalPlans + ' planos ativos' },
            { label: 'Em Dia', value: String(k.emDia), sub: k.totalCampaignsDone + ' campanhas concluídas' },
            { label: 'Vencendo (≤7d)', value: String(k.venceEmBreve), sub: 'Próximas da execução' },
            { label: 'Atrasadas', value: String(k.atrasado), sub: 'Atenção imediata' }
          ],
          sections: [
            { title: 'Cronograma Consolidado dos Próximos Ciclos', html: schHtml }
          ]
        });
      });
    }
  }

  function init() {
    restoreNavState();
    populateStaticSelectors();
    syncTopSelectors();

    // Defaults for Window Finder
    document.getElementById('wfStartDate').value = state.date;
    document.getElementById('wfEndDate').value = TE.addDays(state.date, 14, MIN_DATE, MAX_DATE);
    applyPresetToWindowFinder('topografia_praia');

    // Defaults for Analytics & Extremes views
    if (AE) {
      document.getElementById('anOpPreset').innerHTML = AE.OPERABILITY_PRESETS.map(function (p) {
        return '<option value="' + escapeHtml(p.id) + '">' + escapeHtml(p.name) + '</option>';
      }).join('');
      applyAnalyticsPeriodPreset('all_2026');
      applyOperabilityPreset('batimetria');
      applyExtremesDefaultThresholds(state.portId);
      applyExtremesPeriodPreset('all_2026');
    }

    bindEvents();
    bindObsMapEvents();
    bindExtremesEvents();
    bindMonitoringEvents();
    bindShareEvents();
    setupM3Interactions();
    window.addEventListener('hashchange', function () {
      var hv = (window.location && window.location.hash) ? window.location.hash : '';
      if (SE && SE.extractImportTokenFromHash(hv)) {
        checkIncomingShareHash();
        return;
      }
      var cleanV = hv.replace(/^#/, '');
      if (cleanV && VIEW_TITLES[cleanV] && cleanV !== state.view) {
        setView(cleanV);
      }
    });
    setupPwa();
    syncSidebarAria();
    evaluateAllActivities();
    renderSidebarPorts();
    updateExtremesSidebarBadge();
    updateMonitoringSidebarBadge();
    setView(state.view);
    runWindowSearch();
    checkAndDispatchExtremeNotifications(false);
    checkIncomingShareHash();

    // Keep "Agora" marker live & auto-advance date when resuming a tab/PWA across midnight
    var lastAutoToday = getDefaultDate();
    function refreshNowMarkerIfNeeded() {
      var curToday = getDefaultDate();
      var dateChanged = false;
      if (curToday !== lastAutoToday) {
        if (state.date === lastAutoToday) {
          state.date = curToday;
          syncTopSelectors();
          dateChanged = true;
        }
        lastAutoToday = curToday;
      }
      if (state.view === 'dashboard' && (dateChanged || state.date === curToday)) {
        renderDashboard();
      }
    }
    document.addEventListener('visibilitychange', function () {
      if (!document.hidden) refreshNowMarkerIfNeeded();
    });
    setInterval(refreshNowMarkerIfNeeded, 60000);
  }

  /* =====================================================================
     COMPARTILHAMENTO DE BANCO DE DADOS VIA LINK (#import=) & .spac.json
     ===================================================================== */
  var lastSharePayload = null;
  var lastShareUrl = '';
  var pendingImportPayload = null;
  var pendingImportFromHash = false;
  var shareBuildSeq = 0;

  function stripEvalFromActivities(list) {
    return (list || []).map(function (a) {
      var copy = clone(a);
      delete copy._eval;
      return copy;
    });
  }

  function clearImportHashFromUrl() {
    try {
      if (window.location && SE && SE.extractImportTokenFromHash(window.location.hash)) {
        var cleanHref = window.location.href.split('#')[0] + '#' + (state.view || 'dashboard');
        if (window.history && window.history.replaceState) {
          window.history.replaceState(null, '', cleanHref);
        } else {
          window.location.hash = '#' + (state.view || 'dashboard');
        }
      }
    } catch (e) {}
  }

  function openShareExportModal(sourceTab) {
    var modal = document.getElementById('shareExportModal');
    if (!modal || !SE) return;
    var incAct = document.getElementById('shareIncActivities');
    var incMon = document.getElementById('shareIncMonitoring');
    var incHist = document.getElementById('shareIncHistory');
    var actScope = document.getElementById('shareActScope');
    var noteEl = document.getElementById('shareSenderNote');

    var filtActs = getFilteredActivities();
    document.getElementById('shareActCountLbl').textContent =
      '(' + state.activities.length + ' total • ' + filtActs.length + ' no filtro)';
    document.getElementById('shareMonCountLbl').textContent =
      '(' + monitoringData.beaches.length + ' praias, ' + monitoringData.plans.length + ' planos, ' + monitoringData.history.length + ' campanhas)';

    if (sourceTab === 'monitoring') {
      incAct.checked = false;
      incMon.checked = true;
    } else {
      incAct.checked = true;
      incMon.checked = monitoringData.beaches.length > 0 && state.activities.length === 0;
    }
    incHist.checked = true;
    actScope.value = 'all';
    if (noteEl) noteEl.value = '';

    document.getElementById('shareActScopeWrap').style.display = incAct.checked ? '' : 'none';
    document.getElementById('shareMonHistWrap').style.display = incMon.checked ? '' : 'none';

    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
    refreshShareLinkPreview();
  }

  function closeShareExportModal() {
    var modal = document.getElementById('shareExportModal');
    if (!modal) return;
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
  }

  function buildCurrentSharePayloadFromUi() {
    if (!SE) return null;
    var incAct = document.getElementById('shareIncActivities').checked;
    var incMon = document.getElementById('shareIncMonitoring').checked;
    var incHist = document.getElementById('shareIncHistory').checked;
    var actScope = document.getElementById('shareActScope').value;
    var note = (document.getElementById('shareSenderNote').value || '').trim();

    if (!incAct && !incMon) return null;

    var opts = { note: note };
    if (incAct) {
      var list = actScope === 'filtered' ? getFilteredActivities() : state.activities;
      opts.activities = stripEvalFromActivities(list);
    }
    if (incMon) {
      opts.monitoring = {
        beaches: monitoringData.beaches,
        plans: monitoringData.plans,
        history: incHist ? monitoringData.history : []
      };
    }
    return SE.buildSharePayload(opts);
  }

  function refreshShareLinkPreview() {
    var statusEl = document.getElementById('shareLinkStatus');
    var urlEl = document.getElementById('shareGeneratedUrl');
    var btnCopy = document.getElementById('btnCopyShareLink');
    var btnNative = document.getElementById('btnNativeShareLink');
    var btnJson = document.getElementById('btnDownloadShareJson');
    if (!SE || !statusEl || !urlEl) return;

    var payload = buildCurrentSharePayloadFromUi();
    lastSharePayload = payload;
    lastShareUrl = '';

    if (!payload) {
      urlEl.value = '';
      statusEl.className = 'share-meter is-warn';
      statusEl.textContent = 'Selecione pelo menos um módulo (Atividades ou Monitoramento) para gerar o link.';
      btnCopy.disabled = true;
      btnNative.disabled = true;
      btnJson.disabled = true;
      return;
    }

    var sum = SE.summarizePayload(payload);
    if (sum.totalItems === 0) {
      urlEl.value = '';
      statusEl.className = 'share-meter is-warn';
      statusEl.textContent = 'Não há registros cadastrados nos módulos selecionados para compartilhar.';
      btnCopy.disabled = true;
      btnNative.disabled = true;
      btnJson.disabled = true;
      return;
    }

    btnJson.disabled = false;
    statusEl.className = 'share-meter';
    statusEl.textContent = 'Compactando pacote...';
    var mySeq = ++shareBuildSeq;

    SE.encodePayloadToToken(payload).then(function (enc) {
      if (mySeq !== shareBuildSeq) return;
      var url = SE.buildShareUrl(window.location.href, enc.token);
      lastShareUrl = url;
      urlEl.value = url;

      var pct = enc.rawBytes > 0 ? Math.round((1 - enc.encodedBytes / enc.rawBytes) * 100) : 0;
      var compTxt = enc.compressed && pct > 0 ? (' • compactado ' + pct + '%') : '';

      if (url.length > SE.SAFE_URL_MAX_LEN) {
        statusEl.className = 'share-meter is-warn';
        statusEl.textContent =
          'Pacote grande (' + url.length + ' caracteres' + compTxt + '). Recomendamos usar "Baixar / Enviar .spac.json" para evitar corte no WhatsApp.';
        btnCopy.disabled = false;
        btnNative.disabled = false;
      } else {
        statusEl.className = 'share-meter is-ok';
        statusEl.textContent =
          'Link pronto (' + url.length + ' caracteres' + compTxt + ') • ' + sum.totalItems + ' registro(s) incluído(s).';
        btnCopy.disabled = false;
        btnNative.disabled = false;
      }
    }).catch(function () {
      if (mySeq !== shareBuildSeq) return;
      statusEl.className = 'share-meter is-warn';
      statusEl.textContent = 'Não foi possível gerar o link. Use o envio por arquivo .spac.json.';
      btnCopy.disabled = true;
      btnNative.disabled = true;
    });
  }

  function openShareImportModal(payload, sourceLabel, fromHash) {
    var modal = document.getElementById('shareImportModal');
    if (!modal || !SE) return;
    pendingImportPayload = payload;
    pendingImportFromHash = Boolean(fromHash);

    var sum = SE.summarizePayload(payload);
    var dtStr = '';
    if (sum.exportedAt) {
      try { dtStr = new Date(sum.exportedAt).toLocaleString('pt-BR'); } catch (e) { dtStr = sum.exportedAt; }
    }
    document.getElementById('shareImportSubtitle').textContent =
      (sourceLabel || 'Pacote recebido via link') + (dtStr ? (' • ' + dtStr) : '');

    var badges = [];
    if (sum.hasActivities) badges.push('<span class="badge badge-viable">' + sum.activitiesCount + ' Atividade(s) / OS</span>');
    if (sum.hasMonitoring) {
      badges.push('<span class="badge badge-viable">' + sum.beachesCount + ' Praia(s)</span>');
      badges.push('<span class="badge badge-viable">' + sum.plansCount + ' Plano(s)</span>');
      if (sum.historyCount > 0) badges.push('<span class="badge badge-warning">' + sum.historyCount + ' Campanha(s)</span>');
    }

    document.getElementById('shareImportSummary').innerHTML =
      (sum.note ? '<div><strong>Nota do remetente:</strong> ' + escapeHtml(sum.note) + '</div>' : '') +
      '<div class="share-import-badges">' + badges.join('') + '</div>';

    var prevParts = [];
    if (sum.previewActivities.length) {
      prevParts.push('<div><strong>Atividades incluídas:</strong><ul>' +
        sum.previewActivities.map(function (t) { return '<li>' + escapeHtml(t) + '</li>'; }).join('') +
        (sum.activitiesCount > sum.previewActivities.length ? '<li class="text-muted">... e mais ' + (sum.activitiesCount - sum.previewActivities.length) + ' atividade(s)</li>' : '') +
        '</ul></div>');
    }
    if (sum.previewBeaches.length) {
      prevParts.push('<div style="margin-top:6px"><strong>Praias incluídas:</strong><ul>' +
        sum.previewBeaches.map(function (t) { return '<li>' + escapeHtml(t) + '</li>'; }).join('') +
        (sum.beachesCount > sum.previewBeaches.length ? '<li class="text-muted">... e mais ' + (sum.beachesCount - sum.previewBeaches.length) + ' praia(s)</li>' : '') +
        '</ul></div>');
    }
    var prevEl = document.getElementById('shareImportPreview');
    prevEl.innerHTML = prevParts.length ? prevParts.join('') : '<div class="text-muted">Pacote vazio.</div>';

    var mergeRadio = modal.querySelector('input[name="shareImportMode"][value="merge"]');
    if (mergeRadio) mergeRadio.checked = true;

    modal.classList.add('open');
    modal.setAttribute('aria-hidden', 'false');
  }

  function closeShareImportModal() {
    var modal = document.getElementById('shareImportModal');
    if (!modal) return;
    modal.classList.remove('open');
    modal.setAttribute('aria-hidden', 'true');
    if (pendingImportFromHash) {
      clearImportHashFromUrl();
    }
    pendingImportPayload = null;
    pendingImportFromHash = false;
  }

  function checkIncomingShareHash() {
    if (!SE || !window.location) return;
    var token = SE.extractImportTokenFromHash(window.location.hash);
    if (!token) return;
    SE.decodeTokenToPayload(token).then(function (payload) {
      openShareImportModal(payload, 'Link compartilhado', true);
    }).catch(function (err) {
      clearImportHashFromUrl();
      showToast('Não foi possível ler o link compartilhado: ' + (err && err.message ? err.message : 'link inválido.'));
    });
  }

  function bindShareEvents() {
    var btnAct = document.getElementById('btnShareFromActivities');
    var btnMon = document.getElementById('btnShareFromMonitoring');
    if (btnAct) btnAct.addEventListener('click', function () { openShareExportModal('activities'); });
    if (btnMon) btnMon.addEventListener('click', function () { openShareExportModal('monitoring'); });

    var expModal = document.getElementById('shareExportModal');
    var btnCloseExp = document.getElementById('btnCloseShareExportModal');
    var btnCancelExp = document.getElementById('btnCancelShareExportModal');
    if (btnCloseExp) btnCloseExp.addEventListener('click', closeShareExportModal);
    if (btnCancelExp) btnCancelExp.addEventListener('click', closeShareExportModal);
    if (expModal) expModal.addEventListener('click', function (e) { if (e.target === expModal) closeShareExportModal(); });

    var incAct = document.getElementById('shareIncActivities');
    var incMon = document.getElementById('shareIncMonitoring');
    var incHist = document.getElementById('shareIncHistory');
    var actScope = document.getElementById('shareActScope');
    var noteEl = document.getElementById('shareSenderNote');

    if (incAct) {
      incAct.addEventListener('change', function () {
        document.getElementById('shareActScopeWrap').style.display = this.checked ? '' : 'none';
        refreshShareLinkPreview();
      });
    }
    if (incMon) {
      incMon.addEventListener('change', function () {
        document.getElementById('shareMonHistWrap').style.display = this.checked ? '' : 'none';
        refreshShareLinkPreview();
      });
    }
    if (incHist) incHist.addEventListener('change', refreshShareLinkPreview);
    if (actScope) actScope.addEventListener('change', refreshShareLinkPreview);
    if (noteEl) {
      var noteTimer = null;
      noteEl.addEventListener('input', function () {
        clearTimeout(noteTimer);
        noteTimer = setTimeout(refreshShareLinkPreview, 180);
      });
    }

    var btnCopy = document.getElementById('btnCopyShareLink');
    if (btnCopy) {
      btnCopy.addEventListener('click', function () {
        if (!lastShareUrl) return;
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(lastShareUrl).then(function () {
            showToast('Link copiado! Agora basta colar no WhatsApp ou e-mail.');
          }).catch(function () {
            var el = document.getElementById('shareGeneratedUrl');
            el.select();
            document.execCommand('copy');
            showToast('Link copiado!');
          });
        } else {
          var el2 = document.getElementById('shareGeneratedUrl');
          el2.select();
          document.execCommand('copy');
          showToast('Link copiado!');
        }
      });
    }

    var btnNative = document.getElementById('btnNativeShareLink');
    if (btnNative) {
      btnNative.addEventListener('click', function () {
        if (!lastShareUrl) return;
        var note = (document.getElementById('shareSenderNote').value || '').trim();
        var shareText = 'Dados SPAC' + (note ? (' — ' + note) : '') + '. Abra o link para importar:';
        if (navigator.share) {
          navigator.share({
            title: 'SPAC — Dados Compartilhados',
            text: shareText,
            url: lastShareUrl
          }).catch(function () {});
        } else {
          var waUrl = 'https://wa.me/?text=' + encodeURIComponent(shareText + ' ' + lastShareUrl);
          window.open(waUrl, '_blank', 'noopener');
        }
      });
    }

    var btnJson = document.getElementById('btnDownloadShareJson');
    if (btnJson) {
      btnJson.addEventListener('click', function () {
        if (!lastSharePayload) return;
        var fname = 'pacote_spac_' + getDefaultDate() + '.spac.json';
        var jsonStr = JSON.stringify(lastSharePayload, null, 2);
        try {
          if (navigator.canShare && typeof File !== 'undefined') {
            var fileObj = new File([jsonStr], fname, { type: 'application/json' });
            if (navigator.canShare({ files: [fileObj] })) {
              navigator.share({
                title: 'Pacote SPAC (.spac.json)',
                text: 'Importe este arquivo no SPAC (menu Backup/Importar).',
                files: [fileObj]
              }).catch(function () {
                downloadBlob(fname, jsonStr, 'application/json;charset=utf-8;');
              });
              return;
            }
          }
        } catch (e) {}
        downloadBlob(fname, jsonStr, 'application/json;charset=utf-8;');
        showToast('Pacote ' + fname + ' baixado! Envie o arquivo para a outra pessoa importar.');
      });
    }

    var impModal = document.getElementById('shareImportModal');
    var btnCloseImp = document.getElementById('btnCloseShareImportModal');
    var btnCancelImp = document.getElementById('btnCancelShareImportModal');
    if (btnCloseImp) btnCloseImp.addEventListener('click', closeShareImportModal);
    if (btnCancelImp) btnCancelImp.addEventListener('click', closeShareImportModal);
    if (impModal) impModal.addEventListener('click', function (e) { if (e.target === impModal) closeShareImportModal(); });

    var btnConfirmImp = document.getElementById('btnConfirmShareImport');
    if (btnConfirmImp) {
      btnConfirmImp.addEventListener('click', function () {
        if (!pendingImportPayload || !SE) return;
        var modeEl = impModal.querySelector('input[name="shareImportMode"]:checked');
        var mode = modeEl ? modeEl.value : 'merge';
        var res = SE.applyImportData({
          activities: stripEvalFromActivities(state.activities),
          monitoring: monitoringData
        }, pendingImportPayload, mode);

        state.activities = res.activities;
        saveActivities(state.activities);
        monitoringData = res.monitoring;
        saveMonitoringData();

        var st = res.stats;
        var parts = [];
        if (st.activitiesAdded || st.activitiesUpdated) {
          parts.push((st.activitiesAdded + st.activitiesUpdated) + ' atividade(s)');
        }
        if (st.beachesAdded || st.beachesUpdated) {
          parts.push((st.beachesAdded + st.beachesUpdated) + ' praia(s)');
        }
        if (st.plansAdded || st.plansUpdated) {
          parts.push((st.plansAdded + st.plansUpdated) + ' plano(s)');
        }
        if (st.historyAdded || st.historyUpdated) {
          parts.push((st.historyAdded + st.historyUpdated) + ' campanha(s)');
        }

        var hadAct = Array.isArray(pendingImportPayload.activities);
        var hadMon = Boolean(pendingImportPayload.monitoring);
        closeShareImportModal();
        evaluateAllActivities();
        updateMonitoringSidebarBadge();
        renderAll();
        if (hadMon && !hadAct) {
          setView('monitoring');
        } else if (hadAct) {
          setView('activities');
        }
        showToast('Importação concluída (' + (mode === 'replace' ? 'substituído' : 'mesclado') + '): ' + (parts.join(', ') || 'sem alterações') + '!');
      });
    }
  }

  init();
})();
