'use strict';

const assert = require('assert');
const fs = require('fs');
const path = require('path');

const TE = require('../js/tideEngine.js');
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

console.log(`\nTodos os ${passed} blocos de testes passaram com sucesso!`);
