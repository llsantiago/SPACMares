'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const TE = require('../js/tideEngine.js');
const AE = require('../js/analyticsEngine.js');
const EM = require('../js/exportManager.js');
const jsonPath = path.join(__dirname, '..', 'data', 'mares.json');
const tideData = JSON.parse(fs.readFileSync(jsonPath, 'utf8'));
const portIndices = TE.buildAllPortIndices(tideData);

let passed = 0;
function test(name, fn) {
  fn();
  passed++;
  console.log('[PASS]', name);
}

// 1. Integridade dos 3 portos (2026 + 2027)
test('Integridade dos dados extraídos (3 portos, 2026-2027, 730 dias, 2821 eventos)', () => {
  assert.strictEqual(tideData.ports.length, 3);
  assert.deepStrictEqual(tideData.years, [2026, 2027]);
  assert.strictEqual(tideData.minDate, '2026-01-01');
  assert.strictEqual(tideData.maxDate, '2027-12-31');

  for (const pid of ['areia_branca', 'natal', 'recife']) {
    const pIdx = portIndices[pid];
    assert.ok(pIdx, `Porto ausente: ${pid}`);
    assert.deepStrictEqual(pIdx.port.years, [2026, 2027]);
    assert.strictEqual(Object.keys(pIdx.daysMap).length, 730);
    assert.strictEqual(pIdx.events.length, 2821);
  }

  // Alturas negativas conhecidas em 2026 e 2027
  assert.ok(portIndices.areia_branca.daysMap['2026-04-17'].events.some(e => e.height === -0.04 && e.type === 'BM'));
  assert.strictEqual(portIndices.areia_branca.port.stats.minHeight, -0.13);
  assert.strictEqual(portIndices.natal.port.stats.minHeight, -0.06);
  assert.strictEqual(portIndices.recife.port.stats.minHeight, -0.03);
});

// 2. Aritmética pura de datas multi-ano sem desvio de fuso
test('Aritmética contínua de datas (2026 -> 2027) sem desvio de fuso', () => {
  const idx2026End = TE.dateToDayIndex('2026-12-31');
  const idx2027Start = TE.dateToDayIndex('2027-01-01');
  assert.strictEqual(idx2027Start - idx2026End, 1);
  assert.strictEqual(TE.dayIndexToDate(idx2026End), '2026-12-31');
  assert.strictEqual(TE.dayIndexToDate(idx2027Start), '2027-01-01');
  assert.strictEqual(TE.addDays('2026-12-31', 1, '2026-01-01', '2027-12-31'), '2027-01-01');
  assert.strictEqual(TE.addDays('2027-01-01', -1, '2026-01-01', '2027-12-31'), '2026-12-31');
  assert.strictEqual(TE.addDays('2027-02-28', 1, '2026-01-01', '2027-12-31'), '2027-03-01');
  assert.strictEqual(TE.getWeekdayPt('2026-11-26'), 'QUI');
  assert.strictEqual(TE.getWeekdayPt('2027-01-01'), 'SEX');
  assert.strictEqual(TE.minutesToTime(TE.timeToMinutes('14:35')), '14:35');
});

// 3. Interpolação cosseno exata nos extremos e continuidade na virada de ano
test('Interpolação exata nos extremos e continuidade na virada 2026 -> 2027', () => {
  const ab = portIndices.areia_branca;
  for (const ev of ab.events.slice(0, 40).concat(ab.events.slice(-40))) {
    const res = TE.interpolateAt(ab, ev.absMin);
    assert.ok(Math.abs(res.height - ev.height) < 1e-6, `Erro no extremo ${ev.date} ${ev.time}`);
    assert.ok(Math.abs(res.rateMph) < 1e-6, `Taxa não nula no extremo ${ev.date} ${ev.time}`);
    assert.strictEqual(res.phase, 'Estofo ' + ev.type);
  }

  // Continuidade entre 2026-12-31 23:55 e 2027-01-01 00:05
  const baseDec31 = TE.dateToDayIndex('2026-12-31') * 1440;
  const before = TE.interpolateAt(ab, baseDec31 + 1435);
  const midnight = TE.interpolateAt(ab, baseDec31 + 1440);
  const after = TE.interpolateAt(ab, baseDec31 + 1445);
  assert.ok(Math.abs(midnight.height - before.height) < 0.1);
  assert.ok(Math.abs(after.height - midnight.height) < 0.1);
});

// 4. Classificação viable / warning / conflict
test('Avaliação semafórica para regras below, above, slack e daylightOnly', () => {
  const ab = portIndices.areia_branca;
  const viableAct = {
    date: '2026-11-26',
    startTime: '10:30',
    endTime: '12:15',
    criteria: { condition: 'below', maxHeight: 0.90, daylightOnly: true, safetyMargin: 0.15 }
  };
  assert.strictEqual(TE.evaluateActivity(viableAct, ab).status, 'viable');

  const rec = portIndices.recife;
  const warnAct = {
    date: '2026-11-27',
    startTime: '11:25',
    endTime: '12:10',
    criteria: { condition: 'below', maxHeight: 0.50, daylightOnly: true, safetyMargin: 0.15 }
  };
  assert.strictEqual(TE.evaluateActivity(warnAct, rec).status, 'warning');

  const conflictAct = {
    date: '2026-11-26',
    startTime: '09:30',
    endTime: '12:00',
    criteria: { condition: 'above', minHeight: 1.80, daylightOnly: true, safetyMargin: 0.15 }
  };
  const cRes = TE.evaluateActivity(conflictAct, ab);
  assert.strictEqual(cRes.status, 'conflict');
  assert.ok(cRes.violationMinutes > 0);

  const nightAct = {
    date: '2026-11-26',
    startTime: '04:00',
    endTime: '06:00',
    criteria: { condition: 'above', minHeight: 2.00, daylightOnly: true, safetyMargin: 0.15 }
  };
  assert.strictEqual(TE.evaluateActivity(nightAct, ab).status, 'conflict');

  const slackAct = {
    date: '2026-11-26',
    startTime: '11:00',
    endTime: '11:55',
    criteria: { condition: 'slack', slackWindowMin: 45, trend: 'slack', daylightOnly: true, safetyMargin: 0.15 }
  };
  assert.strictEqual(TE.evaluateActivity(slackAct, ab).status, 'viable');
});

// 5. Planejador multi-dias cruzando 2026 -> 2027 e sugestão automática
test('Planejador de janelas operacionais cruzando 2026-12-28 a 2027-01-05', () => {
  const natal = portIndices.natal;
  const criteria = { condition: 'below', maxHeight: 0.85, daylightOnly: true, safetyMargin: 0.15 };
  const windows = TE.findOperationalWindows(natal, '2026-12-28', '2027-01-05', criteria, { minDurationMin: 120 });
  assert.ok(windows.some(w => w.date.startsWith('2026-')), 'Deveria encontrar janelas em dez/2026');
  assert.ok(windows.some(w => w.date.startsWith('2027-')), 'Deveria encontrar janelas em jan/2027');
  for (const w of windows) {
    assert.ok(w.durationMin >= 120);
    assert.ok(w.maxHeight <= 0.85 + 1e-6);
  }

  const slot = TE.suggestBestSlotForDay(natal, '2027-01-01', { condition: 'above', minHeight: 1.50, daylightOnly: true, safetyMargin: 0.15 }, 120);
  assert.ok(slot && slot.exactMatch, 'Deveria encontrar slot ideal em 01/01/2027 para Natal');
});

// 6. Seleção de sub-janela ótima para agendamento em lote
test('pickSubSlotInWindow respeita modos best, start e full', () => {
  const ab = portIndices.areia_branca;
  const criteria = { condition: 'below', maxHeight: 1.00, daylightOnly: true, safetyMargin: 0.15 };
  const wins = TE.findOperationalWindows(ab, '2026-11-26', '2026-11-26', criteria, { minDurationMin: 180 });
  assert.ok(wins.length >= 1, 'Deveria haver janela >= 180 min em 26/11 Areia Branca');
  const w = wins[0];

  const sFull = TE.pickSubSlotInWindow(ab, w, criteria, 120, 'full');
  assert.strictEqual(sFull.startMin, w.startMin);
  assert.strictEqual(sFull.endMin, w.endMin);

  const sStart = TE.pickSubSlotInWindow(ab, w, criteria, 120, 'start');
  assert.strictEqual(sStart.startMin, w.startMin);
  assert.strictEqual(sStart.endMin - sStart.startMin, 120);

  const sBest = TE.pickSubSlotInWindow(ab, w, criteria, 120, 'best');
  assert.ok(sBest.startMin >= w.startMin && sBest.endMin <= w.endMin);
  assert.strictEqual(sBest.endMin - sBest.startMin, 120);
  const evalBest = TE.evaluateActivity({ date: w.date, startTime: sBest.startTime, endTime: sBest.endTime, criteria }, ab);
  assert.strictEqual(evalBest.status, 'viable');
});

// 6b. Regressão: toda janela retornada por findOperationalWindows (e sub-janelas) nunca pode dar conflito em evaluateActivity
test('Consistência estrita entre findOperationalWindows e evaluateActivity (cenário Batimetria 26/11-10/12)', () => {
  const ab = portIndices.areia_branca;
  const batPreset = TE.getPresetById('batimetria');
  const criteria = batPreset.defaultCriteria;
  const wins = TE.findOperationalWindows(ab, '2026-11-26', '2026-12-10', criteria, { minDurationMin: 240 });
  assert.ok(wins.length > 0, 'Deveria encontrar janelas de batimetria');

  for (const w of wins) {
    for (const mode of ['full', 'start', 'best']) {
      const slot = TE.pickSubSlotInWindow(ab, w, criteria, 240, mode);
      const res = TE.evaluateActivity({
        date: w.date,
        startTime: slot.startTime,
        endTime: slot.endTime,
        criteria
      }, ab);
      assert.notStrictEqual(
        res.status,
        'conflict',
        `Janela ${w.date} ${slot.startTime}-${slot.endTime} (${mode}) gerou conflito: ${res.summary}`
      );
    }
  }
});

// 7. Exportação offline Excel (.xlsx) e HTML de impressão PDF
test('ExportManager gera XLSX válido (assinatura ZIP + conteúdo) e HTML de calendário PDF', () => {
  const ab = portIndices.areia_branca;
  const sampleActs = [
    {
      id: 'act_t1',
      title: 'Levantamento Topográfico Área Sul',
      category: 'Topografia',
      portId: 'areia_branca',
      date: '2026-11-26',
      startTime: '10:30',
      endTime: '12:30',
      team: 'Equipe Campo A',
      status: 'planejada',
      criteria: { condition: 'below', maxHeight: 0.90, daylightOnly: true, safetyMargin: 0.15 },
      checklist: [{ text: 'RTK calibrado', done: true }],
      notes: 'Teste acentuação çãõé'
    }
  ];
  sampleActs[0]._eval = TE.evaluateActivity(sampleActs[0], ab);

  const opts = {
    months: [{ year: 2026, month: 11 }],
    activities: sampleActs,
    portIndices: portIndices,
    portFilter: 'all',
    refPortId: 'areia_branca',
    includeTides: true,
    generatedLabel: '26/11/2026 11:15'
  };

  const xlsxBytes = EM.buildCalendarXlsxBytes(opts);
  assert.ok(xlsxBytes instanceof Uint8Array && xlsxBytes.length > 2000);
  // Assinatura ZIP PK\x03\x04
  assert.strictEqual(xlsxBytes[0], 0x50);
  assert.strictEqual(xlsxBytes[1], 0x4b);
  assert.strictEqual(xlsxBytes[2], 0x03);
  assert.strictEqual(xlsxBytes[3], 0x04);

  const printHtml = EM.buildCalendarPrintHtml(opts);
  assert.ok(printHtml.includes('Levantamento Topográfico Área Sul'));
  assert.ok(printHtml.includes('Novembro 2026'));
  assert.ok(printHtml.includes('pdf-cal-grid'));
  // Uma maré por linha no PDF (sem separador inline '•' entre extremos)
  assert.ok(printHtml.includes('PM 05:17 (3.41m)<br>BM 11:27 (0.41m)<br>PM 17:38 (3.57m)'));

  // Verifica que o XML do calendário no XLSX separa as marés por quebra de linha
  const xlsxStr = Buffer.from(xlsxBytes).toString('utf8');
  assert.ok(xlsxStr.includes('PM 05:17 (3.41m)\nBM 11:27 (0.41m)\nPM 17:38 (3.57m)'));
});

// 8. Integridade da série histórica meteo-oceanográfica 2026 (CPTEC WW3 + Open-Meteo)
test('Dados meteo-oceanográficos 2026 possuem cobertura desde 2026-01-01 e registros CPTEC WW3 válidos', () => {
  const meteoPath = path.join(__dirname, '..', 'data', 'meteo_2026.json');
  const meteoData = JSON.parse(fs.readFileSync(meteoPath, 'utf8'));
  assert.strictEqual(meteoData.year, 2026);
  assert.strictEqual(meteoData.ports.length, 4);
  assert.ok(meteoData.ww3RunsCount >= 250);

  for (const p of meteoData.ports) {
    assert.ok(p.stats.totalDays >= 330, `Esperados >= 330 dias em ${p.id}`);
    assert.ok(p.stats.cptecDays > 200, `Esperados > 200 dias CPTEC WW3 em ${p.id}`);
    assert.strictEqual(p.stats.minDate, '2026-01-01');
    const jan1 = p.days['2026-01-01'];
    assert.ok(jan1 && jan1.waveSource === 'CPTEC/INPE WW3');
    assert.ok(jan1.hsMax > 0 && jan1.hsMax < 10);
    assert.ok(jan1.windMax >= 0);
    assert.strictEqual(jan1.slots.length, 8);
  }
});

// 9. Motor analítico de monitoramento costeiro + exportação Excel 4 abas
test('AnalyticsEngine calcula estatísticas, rosas, matriz Hs x Tp, extremos, operabilidade e XLSX 4 abas', () => {
  const meteoPath = path.join(__dirname, '..', 'data', 'meteo_2026.json');
  const meteoData = JSON.parse(fs.readFileSync(meteoPath, 'utf8'));
  const meteoByPort = {};
  for (const p of meteoData.ports) meteoByPort[p.id] = p;

  const recs = AE.filterPeriodDays(portIndices.areia_branca, meteoByPort.areia_branca, {
    startDate: '2026-01-01',
    endDate: '2026-12-31',
    sourceFilter: 'all'
  });
  assert.ok(recs.length >= 330);

  const stats = AE.computeSummaryStats(recs);
  assert.ok(stats.hs.mean > 0 && stats.hs.p90 >= stats.hs.p50 && stats.hs.max >= stats.hs.p95);
  assert.ok(stats.byMonth.length >= 11);

  const wRose = AE.computeRoseData(recs, 'wave');
  assert.ok(wRose.totalSamples > 1000);
  const sumRosePct = wRose.sectors.reduce((acc, s) => acc + s.totalPct, 0);
  assert.ok(Math.abs(sumRosePct - 100) < 0.01);

  const mat = AE.computeHsTpMatrix(recs);
  assert.ok(mat.totalSamples > 1000);

  const extremes = AE.detectExtremeEvents(recs, { hsMin: 1.8, tideMode: 'sizigia' });
  assert.ok(Array.isArray(extremes));

  const op = AE.computeOperability(recs, portIndices.areia_branca, {
    maxHs: 1.5, maxWind: 30, tideCond: 'any', tideLimit: null, daylightOnly: true
  });
  assert.ok(op.totalSlots > 500 && op.operabilityPct >= 0 && op.operabilityPct <= 100);

  const xlsxBytes = EM.buildAnalyticsXlsxBytes({
    portName: 'Areia Branca (Termisa)',
    periodLabel: '01/01/2026 a 09/12/2026',
    stats, matrix: mat, extremes, operability: op,
    operabilityLabel: 'Batimetria'
  });
  assert.ok(xlsxBytes instanceof Uint8Array && xlsxBytes.length > 3000);
  assert.strictEqual(xlsxBytes[0], 0x50);
  assert.strictEqual(xlsxBytes[1], 0x4b);
});

// 10. Integridade do PWA (manifest, ícones PNG, Service Worker) e controles do Sidebar
test('Configuração PWA (manifest.webmanifest, sw.js, ícones PNG) e controles do sidebar são válidos', () => {
  const rootDir = path.join(__dirname, '..');
  const manifestPath = path.join(rootDir, 'manifest.webmanifest');
  const swPath = path.join(rootDir, 'sw.js');
  const htmlPath = path.join(rootDir, 'index.html');

  const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'));
  assert.strictEqual(manifest.short_name, 'SPAC');
  assert.strictEqual(manifest.display, 'standalone');
  assert.ok(Array.isArray(manifest.icons) && manifest.icons.length >= 3);

  for (const ic of manifest.icons) {
    const icFile = path.join(rootDir, ic.src);
    assert.ok(fs.existsSync(icFile), `Ícone ausente: ${ic.src}`);
    if (ic.type === 'image/png') {
      const buf = fs.readFileSync(icFile);
      assert.strictEqual(buf[0], 0x89);
      assert.strictEqual(buf[1], 0x50);
      assert.strictEqual(buf[2], 0x4e);
      assert.strictEqual(buf[3], 0x47);
      const w = buf.readUInt32BE(16);
      const h = buf.readUInt32BE(20);
      assert.strictEqual(`${w}x${h}`, ic.sizes);
    }
  }

  const swCode = fs.readFileSync(swPath, 'utf8');
  const assetMatches = swCode.match(/'\.\/[^']+'/g) || [];
  assert.ok(assetMatches.length >= 12);
  for (const raw of assetMatches) {
    const rel = raw.slice(1, -1).replace(/^\.\//, '').split('#')[0];
    if (!rel) continue; // './' or './#hash'
    assert.ok(fs.existsSync(path.join(rootDir, rel)), `Asset do SW ausente: ${rel}`);
  }

  const html = fs.readFileSync(htmlPath, 'utf8');
  assert.ok(html.includes('rel="manifest" href="manifest.webmanifest"'));
  assert.ok(html.includes('id="btnToggleSidebar"'));
  assert.ok(html.includes('id="btnCloseSidebar"'));
  assert.ok(html.includes('id="sidebarBackdrop"'));
  assert.ok(html.includes('id="btnInstallPwa"'));
});

// 11. Motor multi-fenômeno de Eventos Extremos + exportação Excel 3 abas
test('Eventos Extremos multi-fenômeno agrupa episódios, gera frequência mensal e XLSX 3 abas', () => {
  const meteoPath = path.join(__dirname, '..', 'data', 'meteo_2026.json');
  const meteoData = JSON.parse(fs.readFileSync(meteoPath, 'utf8'));
  const meteoByPort = {};
  for (const p of meteoData.ports) meteoByPort[p.id] = p;

  const recs = AE.filterPeriodDays(portIndices.areia_branca, meteoByPort.areia_branca, {
    startDate: '2026-01-01',
    endDate: '2026-12-31',
    sourceFilter: 'all'
  });
  const res = AE.analyzeMultiHazardExtremes(recs, {
    hsMin: 2.0, tpMin: 12.0, windMin: 35, gustMin: 50, rainMin: 25, tideMin: 3.30,
    refDate: '2026-12-05'
  });
  assert.ok(res.summary.totalDays > 0);
  assert.ok(res.episodes.length > 0 && res.episodes.length <= res.summary.totalDays);
  assert.ok(res.byMonth.length >= 11);
  assert.ok(Array.isArray(res.upcomingAlerts));

  const xlsxBytes = EM.buildExtremesXlsxBytes({
    portName: 'Areia Branca (Termisa)',
    periodLabel: '01/01/2026 a 10/12/2026',
    result: res
  });
  assert.ok(xlsxBytes instanceof Uint8Array && xlsxBytes.length > 2500);
  assert.strictEqual(xlsxBytes[0], 0x50);
  assert.strictEqual(xlsxBytes[1], 0x4b);
});

// 12. Astronomia (Sol + Lua) e Semáforo Combinado (Maré + Onda + Vento)
test('TideEngine calcula nascer/pôr do sol, fase da lua e semáforo combinado com fallback 2027', () => {
  const sun = TE.computeSunTimes('2026-12-08', 'natal');
  assert.ok(sun.sunriseMin >= 290 && sun.sunriseMin <= 340);
  assert.ok(sun.sunsetMin >= 1020 && sun.sunsetMin <= 1080);

  const moon = TE.computeMoonPhase('2026-12-08');
  assert.ok(moon.illuminationPct >= 0 && moon.illuminationPct <= 100);
  assert.ok(typeof moon.icon === 'string' && moon.icon.length > 0);

  const act2027 = {
    id: 't1', portId: 'natal', date: '2027-03-10', startTime: '08:00', endTime: '10:00',
    criteria: { condition: 'any', maxHs: 1.5, maxWind: 30 }
  };
  const evNoMeteo = TE.evaluateActivityWithMeteo(act2027, portIndices.natal, null);
  assert.strictEqual(evNoMeteo.status, 'viable');
  assert.strictEqual(evNoMeteo.meteoCheck.available, false);

  const evConflict = TE.evaluateActivityWithMeteo(act2027, portIndices.natal, {
    hsMax: 2.2, windMax: 20, slots: [{ time: '09:00', hs: 2.2, wind: 20 }]
  });
  assert.strictEqual(evConflict.status, 'conflict');
  assert.strictEqual(evConflict.meteoCheck.ok, false);
});

// 13. Módulo de Monitoramento Costeiro (Periodização por Praia + Excel 2 abas)
test('MonitoringEngine calcula vencimentos, janela sugerida de maré e gera XLSX 2 abas', () => {
  const ME = require('../js/monitoringEngine');
  const beaches = [{ id: 'b1', name: 'Ponta Negra', client: 'Contrato 2026', portId: 'natal', natalSector: 'natal_ponta_negra' }];
  const plans = [
    { id: 'p1', beachId: 'b1', presetId: 'topografia_praia', title: 'Topografia Mensal', periodicity: 'mensal', regimePreference: 'sizigia', durationMin: 120, startDate: '2026-11-01', lastExecutionDate: '2026-11-10' }
  ];
  const history = [{ id: 'h1', planId: 'p1', beachId: 'b1', beachName: 'Ponta Negra', planTitle: 'Topografia Mensal', date: '2026-11-10', notes: 'OK' }];
  const summary = ME.buildMonitoringSummary(beaches, plans, history, portIndices, '2026-12-08', '2026-01-01', '2027-12-31');
  assert.strictEqual(summary.kpis.totalBeaches, 1);
  assert.strictEqual(summary.kpis.totalPlans, 1);
  assert.strictEqual(summary.schedule[0].nextDueDate, '2026-12-10');
  assert.strictEqual(summary.schedule[0].status, 'vence_em_breve');
  assert.ok(summary.schedule[0].suggestedWindow && summary.schedule[0].suggestedWindow.date);

  const bytes = EM.buildMonitoringXlsxBytes({ refDate: '2026-12-08', schedule: summary.schedule, history });
  assert.ok(bytes instanceof Uint8Array && bytes.length > 2000);
  assert.strictEqual(bytes[0], 0x50);
  assert.strictEqual(bytes[1], 0x4b);
});

// 15. ShareEngine: compressão deflate-raw/Base64URL, round-trip de link, mesclagem e substituição
(async () => {
  const SE = require('../js/shareEngine.js');
  const payload = SE.buildSharePayload({
    note: 'Cronograma Semana 51',
    activities: [
      { id: 'act_1', title: 'Batimetria Canal', portId: 'natal', date: '2026-12-20', startTime: '07:00', endTime: '09:30', status: 'planejada' },
      { id: 'act_2', title: 'Topografia Praia', portId: 'natal', date: '2026-12-21', startTime: '08:00', endTime: '10:00', status: 'planejada' }
    ],
    monitoring: {
      beaches: [{ id: 'b_1', name: 'Praia Teste Norte', portId: 'natal' }],
      plans: [{ id: 'p_1', beachId: 'b_1', title: 'Perfilagem Mensal', periodicity: 'mensal', startDate: '2026-11-01', lastExecutionDate: '2026-11-15' }],
      history: [{ id: 'h_1', planId: 'p_1', beachId: 'b_1', date: '2026-12-15', notes: 'Campanha Dezembro' }]
    }
  });

  const enc = await SE.encodePayloadToToken(payload);
  assert.ok(enc.token.startsWith('z1.'), 'Token deveria usar compressão z1.');
  assert.ok(enc.encodedBytes < enc.rawBytes, 'Payload comprimido deve ser menor que o JSON bruto');

  const url = SE.buildShareUrl('https://llsantiago.github.io/SPACMares/#activities', enc.token);
  const hashPart = url.slice(url.indexOf('#'));
  const extracted = SE.extractImportTokenFromHash(hashPart);
  assert.strictEqual(extracted, enc.token);

  const decoded = await SE.decodeTokenToPayload(extracted);
  const sum = SE.summarizePayload(decoded);
  assert.strictEqual(sum.note, 'Cronograma Semana 51');
  assert.strictEqual(sum.activitiesCount, 2);
  assert.strictEqual(sum.beachesCount, 1);
  assert.strictEqual(sum.plansCount, 1);
  assert.strictEqual(sum.historyCount, 1);

  // Merge: mantém act_local, atualiza act_1, adiciona act_2 e recalcula lastExecutionDate de p_1
  const current = {
    activities: [
      { id: 'act_local', title: 'Tarefa Local Existente', portId: 'recife', date: '2026-12-19' },
      { id: 'act_1', title: 'Batimetria Antiga', portId: 'natal', date: '2026-12-20' }
    ],
    monitoring: { beaches: [], plans: [], history: [] }
  };
  const merged = SE.applyImportData(current, decoded, 'merge');
  assert.strictEqual(merged.activities.length, 3);
  assert.strictEqual(merged.activities.find(a => a.id === 'act_1').title, 'Batimetria Canal');
  assert.strictEqual(merged.activities.find(a => a.id === 'act_local').title, 'Tarefa Local Existente');
  assert.strictEqual(merged.monitoring.plans[0].lastExecutionDate, '2026-12-15');

  // Replace parcial (apenas atividades): substitui atividades e preserva monitoramento local
  const actsOnly = SE.buildSharePayload({ activities: [{ id: 'act_only', title: 'Nova OS', portId: 'natal', date: '2026-12-22' }] });
  const replaced = SE.applyImportData(merged, actsOnly, 'replace');
  assert.strictEqual(replaced.activities.length, 1);
  assert.strictEqual(replaced.activities[0].id, 'act_only');
  assert.strictEqual(replaced.monitoring.beaches.length, 1, 'Monitoramento não incluído no pacote deve ser preservado');

  // Token corrompido deve rejeitar
  let rejected = false;
  try { await SE.decodeTokenToPayload('z1.corrompido!!!'); } catch (e) { rejected = true; }
  assert.strictEqual(rejected, true);

  passed++;
  console.log('[PASS] ShareEngine gera link compactado z1., decodifica round-trip, mescla e substitui com segurança');
  console.log(`\nTodos os ${passed} blocos de testes passaram com sucesso!`);
})().catch((err) => {
  console.error(err);
  process.exit(1);
});
