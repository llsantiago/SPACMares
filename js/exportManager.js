(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(require('./tideEngine.js'));
  } else {
    root.ExportManager = factory(root.TideEngine);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (TideEngine) {
  'use strict';

  // ---- UTF-8 & CRC32 & ZIP (STORE) ----
  var CRC_TABLE = (function () {
    var tbl = new Uint32Array(256);
    for (var n = 0; n < 256; n++) {
      var c = n;
      for (var k = 0; k < 8; k++) {
        c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      }
      tbl[n] = c >>> 0;
    }
    return tbl;
  }());

  function crc32(bytes) {
    var c = 0xffffffff;
    for (var i = 0; i < bytes.length; i++) {
      c = CRC_TABLE[(c ^ bytes[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }

  function encodeUtf8(str) {
    if (typeof TextEncoder !== 'undefined') {
      return new TextEncoder().encode(str);
    }
    var utf8 = unescape(encodeURIComponent(str));
    var out = new Uint8Array(utf8.length);
    for (var i = 0; i < utf8.length; i++) {
      out[i] = utf8.charCodeAt(i);
    }
    return out;
  }

  function writeU16(buf, off, val) {
    buf[off] = val & 0xff;
    buf[off + 1] = (val >>> 8) & 0xff;
  }

  function writeU32(buf, off, val) {
    buf[off] = val & 0xff;
    buf[off + 1] = (val >>> 8) & 0xff;
    buf[off + 2] = (val >>> 16) & 0xff;
    buf[off + 3] = (val >>> 24) & 0xff;
  }

  function getDosDateTime(dateObj) {
    var d = dateObj || new Date();
    var yr = Math.max(1980, d.getFullYear());
    var dosDate = ((yr - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();
    var dosTime = (d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1);
    return { dosDate: dosDate, dosTime: dosTime };
  }

  function buildZipStore(entries) {
    var dt = getDosDateTime(new Date());
    var localParts = [];
    var centralParts = [];
    var offset = 0;

    for (var i = 0; i < entries.length; i++) {
      var ent = entries[i];
      var nameBytes = encodeUtf8(ent.name);
      var dataBytes = ent.bytes;
      var crc = crc32(dataBytes);

      var lh = new Uint8Array(30 + nameBytes.length);
      writeU32(lh, 0, 0x04034b50);
      writeU16(lh, 4, 20);
      writeU16(lh, 6, 0x0800); // UTF-8 flag
      writeU16(lh, 8, 0);      // STORE
      writeU16(lh, 10, dt.dosTime);
      writeU16(lh, 12, dt.dosDate);
      writeU32(lh, 14, crc);
      writeU32(lh, 18, dataBytes.length);
      writeU32(lh, 22, dataBytes.length);
      writeU16(lh, 26, nameBytes.length);
      writeU16(lh, 28, 0);
      lh.set(nameBytes, 30);

      localParts.push(lh, dataBytes);

      var ch = new Uint8Array(46 + nameBytes.length);
      writeU32(ch, 0, 0x02014b50);
      writeU16(ch, 4, 20);
      writeU16(ch, 6, 20);
      writeU16(ch, 8, 0x0800); // UTF-8 flag
      writeU16(ch, 10, 0);      // STORE
      writeU16(ch, 12, dt.dosTime);
      writeU16(ch, 14, dt.dosDate);
      writeU32(ch, 16, crc);
      writeU32(ch, 20, dataBytes.length);
      writeU32(ch, 24, dataBytes.length);
      writeU16(ch, 28, nameBytes.length);
      writeU16(ch, 30, 0);
      writeU16(ch, 32, 0);
      writeU16(ch, 34, 0);
      writeU16(ch, 36, 0);
      writeU32(ch, 38, 0);
      writeU32(ch, 42, offset);
      ch.set(nameBytes, 46);

      centralParts.push(ch);
      offset += lh.length + dataBytes.length;
    }

    var centralSize = 0;
    for (var j = 0; j < centralParts.length; j++) centralSize += centralParts[j].length;

    var eocd = new Uint8Array(22);
    writeU32(eocd, 0, 0x06054b50);
    writeU16(eocd, 4, 0);
    writeU16(eocd, 6, 0);
    writeU16(eocd, 8, entries.length);
    writeU16(eocd, 10, entries.length);
    writeU32(eocd, 12, centralSize);
    writeU32(eocd, 16, offset);
    writeU16(eocd, 20, 0);

    var totalLen = offset + centralSize + eocd.length;
    var out = new Uint8Array(totalLen);
    var pos = 0;
    for (var p = 0; p < localParts.length; p++) {
      out.set(localParts[p], pos);
      pos += localParts[p].length;
    }
    for (var q = 0; q < centralParts.length; q++) {
      out.set(centralParts[q], pos);
      pos += centralParts[q].length;
    }
    out.set(eocd, pos);
    return out;
  }

  // ---- XML Helpers ----
  function xmlEscape(str) {
    var clean = String(str == null ? '' : str).replace(/[\x00-\x08\x0B\x0C\x0E-\x1F]/g, '');
    return clean
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&apos;');
  }

  function htmlEscape(str) {
    return String(str == null ? '' : str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function colLetter(colIdx1Based) {
    var s = '';
    var n = colIdx1Based;
    while (n > 0) {
      var r = (n - 1) % 26;
      s = String.fromCharCode(65 + r) + s;
      n = Math.floor((n - 1) / 26);
    }
    return s;
  }

  function cellRef(row1, col1) {
    return colLetter(col1) + String(row1);
  }

  function strCell(row1, col1, value, styleIdx) {
    return '<c r="' + cellRef(row1, col1) + '" s="' + (styleIdx || 0) + '" t="inlineStr"><is><t xml:space="preserve">' + xmlEscape(value) + '</t></is></c>';
  }

  function numCell(row1, col1, value, styleIdx) {
    if (typeof value !== 'number' || isNaN(value)) {
      return strCell(row1, col1, '', styleIdx);
    }
    return '<c r="' + cellRef(row1, col1) + '" s="' + (styleIdx || 0) + '"><v>' + value + '</v></c>';
  }

  function buildStylesXml() {
    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      '<numFmts count="1">' +
        '<numFmt numFmtId="164" formatCode="0.00"/>' +
      '</numFmts>' +
      '<fonts count="8">' +
        '<font><sz val="10"/><color rgb="FF0F172A"/><name val="Calibri"/></font>' +
        '<font><b/><sz val="10"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>' +
        '<font><b/><sz val="13"/><color rgb="FF0B1F3A"/><name val="Calibri"/></font>' +
        '<font><b/><sz val="10"/><color rgb="FF0B1F3A"/><name val="Calibri"/></font>' +
        '<font><sz val="9"/><color rgb="FF475569"/><name val="Calibri"/></font>' +
        '<font><b/><sz val="10"/><color rgb="FF065F46"/><name val="Calibri"/></font>' +
        '<font><b/><sz val="10"/><color rgb="FF92400E"/><name val="Calibri"/></font>' +
        '<font><b/><sz val="10"/><color rgb="FF991B1B"/><name val="Calibri"/></font>' +
      '</fonts>' +
      '<fills count="9">' +
        '<fill><patternFill patternType="none"/></fill>' +
        '<fill><patternFill patternType="gray125"/></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FF0B1F3A"/></patternFill></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FFE0F2FE"/></patternFill></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FFF8FAFC"/></patternFill></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FFECFDF5"/></patternFill></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FFFFFBEB"/></patternFill></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FFFEF2F2"/></patternFill></fill>' +
        '<fill><patternFill patternType="solid"><fgColor rgb="FFE2E8F0"/></patternFill></fill>' +
      '</fills>' +
      '<borders count="2">' +
        '<border><left/><right/><top/><bottom/><diagonal/></border>' +
        '<border>' +
          '<left style="thin"><color rgb="FFCBD5E1"/></left>' +
          '<right style="thin"><color rgb="FFCBD5E1"/></right>' +
          '<top style="thin"><color rgb="FFCBD5E1"/></top>' +
          '<bottom style="thin"><color rgb="FFCBD5E1"/></bottom>' +
          '<diagonal/>' +
        '</border>' +
      '</borders>' +
      '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
      '<cellXfs count="15">' +
        /* 0 */ '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
        /* 1 */ '<xf numFmtId="0" fontId="2" fillId="3" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>' +
        /* 2 */ '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>' +
        /* 3 */ '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>' +
        /* 4 */ '<xf numFmtId="164" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="right" vertical="center"/></xf>' +
        /* 5 */ '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center" wrapText="1"/></xf>' +
        /* 6 */ '<xf numFmtId="0" fontId="4" fillId="4" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>' +
        /* 7 */ '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyFont="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>' +
        /* 8 */ '<xf numFmtId="0" fontId="5" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>' +
        /* 9 */ '<xf numFmtId="0" fontId="6" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>' +
        /* 10 */ '<xf numFmtId="0" fontId="7" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="top" wrapText="1"/></xf>' +
        /* 11 */ '<xf numFmtId="0" fontId="5" fillId="5" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
        /* 12 */ '<xf numFmtId="0" fontId="6" fillId="6" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
        /* 13 */ '<xf numFmtId="0" fontId="7" fillId="7" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="center" vertical="center"/></xf>' +
        /* 14 */ '<xf numFmtId="0" fontId="4" fillId="8" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1" applyAlignment="1"><alignment horizontal="left" vertical="center" wrapText="1"/></xf>' +
      '</cellXfs>' +
      '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
      '</styleSheet>';
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function statusLabelPt(status) {
    var map = {
      planejada: 'Planejada',
      em_andamento: 'Em andamento',
      concluida: 'Concluída',
      cancelada: 'Cancelada'
    };
    return map[status] || status || 'Planejada';
  }

  function regimeLabelPt(regime) {
    var map = { sizigia: 'Sizígia', quadratura: 'Quadratura', intermediaria: 'Intermediária' };
    return map[regime] || regime || '';
  }

  function describeCriteriaShort(raw) {
    var TE = TideEngine || globalThis.TideEngine;
    var c = TE.normalizeCriteria(raw);
    var parts = [];
    if (c.condition === 'below' && c.maxHeight !== null) parts.push('H <= ' + c.maxHeight.toFixed(2) + ' m');
    else if (c.condition === 'above' && c.minHeight !== null) parts.push('H >= ' + c.minHeight.toFixed(2) + ' m');
    else if (c.condition === 'between') {
      parts.push((c.minHeight !== null ? c.minHeight.toFixed(2) : '-inf') + ' <= H <= ' + (c.maxHeight !== null ? c.maxHeight.toFixed(2) : '+inf') + ' m');
    } else if (c.condition === 'slack') {
      parts.push('Estofo +/-' + c.slackWindowMin + ' min');
    } else {
      parts.push('Altura livre');
    }
    if (c.trend === 'rising') parts.push('Enchente');
    if (c.trend === 'falling') parts.push('Vazante');
    if (c.daylightOnly) parts.push('Diurno');
    return parts.join(' | ');
  }

  function buildDayActivitiesMap(activities) {
    var map = {};
    for (var i = 0; i < activities.length; i++) {
      var a = activities[i];
      if (!map[a.date]) map[a.date] = [];
      map[a.date].push(a);
    }
    var TE = TideEngine || globalThis.TideEngine;
    Object.keys(map).forEach(function (d) {
      map[d].sort(function (x, y) {
        return TE.timeToMinutes(x.startTime) - TE.timeToMinutes(y.startTime);
      });
    });
    return map;
  }

  function getWorstViabilityStyle(dayActs) {
    if (!dayActs || dayActs.length === 0) return 7; // normal white
    var hasWarn = false;
    for (var i = 0; i < dayActs.length; i++) {
      var st = dayActs[i]._eval ? dayActs[i]._eval.status : 'viable';
      if (st === 'conflict') return 10;
      if (st === 'warning') hasWarn = true;
    }
    return hasWarn ? 9 : 8;
  }

  function formatTideLines(dayInfo) {
    if (!dayInfo || !dayInfo.events || !dayInfo.events.length) return [];
    return dayInfo.events.map(function (ev) {
      return ev.type + ' ' + ev.time + ' (' + ev.height.toFixed(2) + 'm)';
    });
  }

  function buildWorksheetXml(colsWidths, rowsXml, merges, freezeRow) {
    var colsXml = '<cols>';
    for (var c = 0; c < colsWidths.length; c++) {
      colsXml += '<col min="' + (c + 1) + '" max="' + (c + 1) + '" width="' + colsWidths[c] + '" customWidth="1"/>';
    }
    colsXml += '</cols>';

    var sheetViews = freezeRow
      ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="' + freezeRow + '" topLeftCell="A' + (freezeRow + 1) + '" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>'
      : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>';

    var mergesXml = '';
    if (merges && merges.length > 0) {
      mergesXml = '<mergeCells count="' + merges.length + '">';
      for (var m = 0; m < merges.length; m++) {
        mergesXml += '<mergeCell ref="' + merges[m] + '"/>';
      }
      mergesXml += '</mergeCells>';
    }

    return '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
      sheetViews +
      colsXml +
      '<sheetData>' + rowsXml.join('') + '</sheetData>' +
      mergesXml +
      '<pageSetup orientation="landscape" paperSize="9"/>' +
      '</worksheet>';
  }

  // ---- Build Calendar Sheet (Sheet 1) ----
  function buildCalendarSheetXml(opts) {
    var TE = TideEngine || globalThis.TideEngine;
    var months = opts.months || [];
    var portIndices = opts.portIndices;
    var refPortId = opts.refPortId;
    var refPortIdx = portIndices[refPortId] || portIndices[Object.keys(portIndices)[0]];
    var byDate = buildDayActivitiesMap(opts.activities || []);
    var includeTides = opts.includeTides !== false;

    var rowsXml = [];
    var merges = [];
    var row = 1;

    var portScopeLabel = opts.portFilter === 'all' ? 'Todos os Portos' : refPortIdx.port.shortName;
    rowsXml.push('<row r="' + row + '" ht="26" customHeight="1">' + strCell(row, 1, 'SPAC — Calendário de Atividades e Marés (' + portScopeLabel + ')', 1) +
      strCell(row, 2, '', 1) + strCell(row, 3, '', 1) + strCell(row, 4, '', 1) + strCell(row, 5, '', 1) + strCell(row, 6, '', 1) + strCell(row, 7, '', 1) + '</row>');
    merges.push('A' + row + ':G' + row);
    row++;

    var subTxt = 'Legenda de cores: Verde = Atividades Viáveis | Âmbar = Atenção (margem de segurança) | Vermelho = Conflito de Maré' +
      (includeTides ? ' • Marés de referência: ' + refPortIdx.port.shortName : '');
    rowsXml.push('<row r="' + row + '" ht="20" customHeight="1">' + strCell(row, 1, subTxt, 14) +
      strCell(row, 2, '', 14) + strCell(row, 3, '', 14) + strCell(row, 4, '', 14) + strCell(row, 5, '', 14) + strCell(row, 6, '', 14) + strCell(row, 7, '', 14) + '</row>');
    merges.push('A' + row + ':G' + row);
    row++;

    for (var mi = 0; mi < months.length; mi++) {
      var ym = months[mi];
      var monthTitle = TE.MONTH_NAMES_PT[ym.month - 1].toUpperCase() + ' / ' + ym.year;
      rowsXml.push('<row r="' + row + '" ht="24" customHeight="1">' + strCell(row, 1, monthTitle, 1) +
        strCell(row, 2, '', 1) + strCell(row, 3, '', 1) + strCell(row, 4, '', 1) + strCell(row, 5, '', 1) + strCell(row, 6, '', 1) + strCell(row, 7, '', 1) + '</row>');
      merges.push('A' + row + ':G' + row);
      row++;

      var hdrCells = '';
      for (var wd = 0; wd < 7; wd++) {
        hdrCells += strCell(row, wd + 1, TE.WEEKDAYS_PT[wd], 2);
      }
      rowsXml.push('<row r="' + row + '" ht="20" customHeight="1">' + hdrCells + '</row>');
      row++;

      var dim = TE.daysInMonth(ym.year, ym.month);
      var firstStr = ym.year + '-' + pad2(ym.month) + '-01';
      var firstDow = TE.WEEKDAYS_PT.indexOf(TE.getWeekdayPt(firstStr));
      var totalSlots = Math.ceil((firstDow + dim) / 7) * 7;

      for (var slot = 0; slot < totalSlots; slot += 7) {
        var weekCells = '';
        var maxLinesInWeek = 4;

        for (var col = 0; col < 7; col++) {
          var dayNum = (slot + col) - firstDow + 1;
          if (dayNum < 1 || dayNum > dim) {
            weekCells += strCell(row, col + 1, '', 6);
            continue;
          }
          var dStr = ym.year + '-' + pad2(ym.month) + '-' + pad2(dayNum);
          var dayInfo = refPortIdx.daysMap[dStr];
          var dayActs = byDate[dStr] || [];
          var styleIdx = getWorstViabilityStyle(dayActs);

          var lines = [];
          var headerLine = 'Dia ' + pad2(dayNum);
          if (includeTides && dayInfo) {
            headerLine += ' • ' + regimeLabelPt(dayInfo.regime) + ' (Δ ' + dayInfo.range.toFixed(2) + 'm)';
          }
          lines.push(headerLine);

          if (includeTides && dayInfo) {
            var tideLines = formatTideLines(dayInfo);
            for (var tl = 0; tl < tideLines.length; tl++) {
              lines.push(tideLines[tl]);
            }
          }

          for (var a = 0; a < dayActs.length; a++) {
            var act = dayActs[a];
            var pShort = (portIndices[act.portId] && portIndices[act.portId].port.shortName) || act.portId;
            var evalSt = act._eval ? act._eval.statusLabel : '';
            var actLine = '• ' + act.startTime + '-' + act.endTime + ' ' + act.title;
            if (opts.portFilter === 'all') actLine += ' [' + pShort + ']';
            if (evalSt) actLine += ' (' + evalSt + ')';
            lines.push(actLine);
          }

          if (lines.length > maxLinesInWeek) maxLinesInWeek = lines.length;
          weekCells += strCell(row, col + 1, lines.join('\n'), styleIdx);
        }

        var rowHeight = Math.max(76, Math.min(220, maxLinesInWeek * 15 + 12));
        rowsXml.push('<row r="' + row + '" ht="' + rowHeight + '" customHeight="1">' + weekCells + '</row>');
        row++;
      }

      // Blank separator row between months
      rowsXml.push('<row r="' + row + '" ht="10" customHeight="1"></row>');
      row++;
    }

    return buildWorksheetXml([26, 26, 26, 26, 26, 26, 26], rowsXml, merges, 0);
  }

  // ---- Build Activities Sheet (Sheet 2) ----
  function buildActivitiesSheetXml(opts) {
    var TE = TideEngine || globalThis.TideEngine;
    var portIndices = opts.portIndices;
    var acts = (opts.activities || []).slice().sort(function (a, b) {
      return (a.date + a.startTime).localeCompare(b.date + b.startTime);
    });

    var headers = [
      'Data', 'Dia', 'Início', 'Término', 'Duração', 'Porto', 'Atividade / OS',
      'Categoria', 'Equipe / Responsável', 'Status', 'Viabilidade', 'Maré Mín (m)',
      'Maré Máx (m)', 'Critério', 'Checklist', 'Diagnóstico de Maré', 'Notas'
    ];

    var rowsXml = [];
    var merges = [];
    var row = 1;

    var titleCells = strCell(row, 1, 'SPAC — Relatório de Atividades & Ordens de Serviço (' + acts.length + ' registro(s))', 1);
    for (var hc = 2; hc <= headers.length; hc++) titleCells += strCell(row, hc, '', 1);
    rowsXml.push('<row r="' + row + '" ht="24" customHeight="1">' + titleCells + '</row>');
    merges.push('A1:' + colLetter(headers.length) + '1');
    row++;

    var hdrXml = '';
    for (var i = 0; i < headers.length; i++) hdrXml += strCell(row, i + 1, headers[i], 2);
    rowsXml.push('<row r="' + row + '" ht="22" customHeight="1">' + hdrXml + '</row>');
    row++;

    for (var j = 0; j < acts.length; j++) {
      var a = acts[j];
      var pIdx = portIndices[a.portId];
      var pName = pIdx ? pIdx.port.shortName : a.portId;
      var ev = a._eval || (pIdx ? TE.evaluateActivity(a, pIdx) : { status: 'viable', statusLabel: 'Viável', minHeight: 0, maxHeight: 0, summary: '' });
      var vStyle = ev.status === 'viable' ? 11 : (ev.status === 'warning' ? 12 : 13);
      var dur = TE.timeToMinutes(a.endTime) - TE.timeToMinutes(a.startTime);
      var ck = a.checklist || [];
      var ckDone = ck.filter(function (x) { return x.done; }).length;
      var ckStr = ck.length ? (ckDone + '/' + ck.length) : '0/0';

      var cells = [
        strCell(row, 1, TE.formatDateBr(a.date), 5),
        strCell(row, 2, TE.getWeekdayPt(a.date), 5),
        strCell(row, 3, a.startTime, 5),
        strCell(row, 4, a.endTime, 5),
        strCell(row, 5, TE.formatDuration(dur), 5),
        strCell(row, 6, pName, 3),
        strCell(row, 7, a.title, 3),
        strCell(row, 8, a.category || '', 3),
        strCell(row, 9, a.team || '', 3),
        strCell(row, 10, statusLabelPt(a.status), 5),
        strCell(row, 11, ev.statusLabel, vStyle),
        numCell(row, 12, Number(ev.minHeight.toFixed(2)), 4),
        numCell(row, 13, Number(ev.maxHeight.toFixed(2)), 4),
        strCell(row, 14, describeCriteriaShort(a.criteria), 3),
        strCell(row, 15, ckStr, 5),
        strCell(row, 16, ev.summary || '', 3),
        strCell(row, 17, a.notes || '', 3)
      ];
      rowsXml.push('<row r="' + row + '" ht="24" customHeight="1">' + cells.join('') + '</row>');
      row++;
    }

    var widths = [12, 7, 9, 9, 10, 22, 34, 16, 24, 14, 13, 13, 13, 28, 10, 40, 32];
    return buildWorksheetXml(widths, rowsXml, merges, 2);
  }

  // ---- Build Tide Reference Sheet (Sheet 3) ----
  function buildTideSheetXml(opts) {
    var TE = TideEngine || globalThis.TideEngine;
    var months = opts.months || [];
    var portIndices = opts.portIndices;
    var targetPortIds = opts.portFilter === 'all' ? Object.keys(portIndices) : [opts.refPortId];

    var headers = ['Data', 'Dia', 'Porto', '1º Extremo', '2º Extremo', '3º Extremo', '4º Extremo', 'Mín (m)', 'Máx (m)', 'Amplitude (m)', 'Regime'];
    var rowsXml = [];
    var merges = [];
    var row = 1;

    var titleCells = strCell(row, 1, 'SPAC — Tábua Oficial DHN de Referência no Período', 1);
    for (var hc = 2; hc <= headers.length; hc++) titleCells += strCell(row, hc, '', 1);
    rowsXml.push('<row r="' + row + '" ht="24" customHeight="1">' + titleCells + '</row>');
    merges.push('A1:' + colLetter(headers.length) + '1');
    row++;

    var hdrXml = '';
    for (var h = 0; h < headers.length; h++) hdrXml += strCell(row, h + 1, headers[h], 2);
    rowsXml.push('<row r="' + row + '" ht="22" customHeight="1">' + hdrXml + '</row>');
    row++;

    for (var p = 0; p < targetPortIds.length; p++) {
      var pIdx = portIndices[targetPortIds[p]];
      if (!pIdx) continue;
      for (var mi = 0; mi < months.length; mi++) {
        var ym = months[mi];
        var dim = TE.daysInMonth(ym.year, ym.month);
        for (var d = 1; d <= dim; d++) {
          var dStr = ym.year + '-' + pad2(ym.month) + '-' + pad2(d);
          var di = pIdx.daysMap[dStr];
          if (!di) continue;
          var evStrs = [];
          for (var e = 0; e < 4; e++) {
            var ev = di.events[e];
            evStrs.push(ev ? (ev.type + ' ' + ev.time + ' (' + ev.height.toFixed(2) + 'm)') : '');
          }
          var cells = [
            strCell(row, 1, TE.formatDateBr(dStr), 5),
            strCell(row, 2, di.weekday, 5),
            strCell(row, 3, pIdx.port.shortName, 3),
            strCell(row, 4, evStrs[0], 5),
            strCell(row, 5, evStrs[1], 5),
            strCell(row, 6, evStrs[2], 5),
            strCell(row, 7, evStrs[3], 5),
            numCell(row, 8, di.min, 4),
            numCell(row, 9, di.max, 4),
            numCell(row, 10, di.range, 4),
            strCell(row, 11, regimeLabelPt(di.regime), 5)
          ];
          rowsXml.push('<row r="' + row + '" ht="19" customHeight="1">' + cells.join('') + '</row>');
          row++;
        }
      }
    }

    var widths = [12, 7, 24, 18, 18, 18, 18, 10, 10, 13, 14];
    return buildWorksheetXml(widths, rowsXml, merges, 2);
  }

  function buildCalendarXlsxBytes(opts) {
    var contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '</Types>';

    var rootRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>';

    var workbookXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<sheets>' +
          '<sheet name="Calendario" sheetId="1" r:id="rId1"/>' +
          '<sheet name="Atividades_OS" sheetId="2" r:id="rId2"/>' +
          '<sheet name="Tabua_Mares" sheetId="3" r:id="rId3"/>' +
        '</sheets>' +
      '</workbook>';

    var workbookRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>' +
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>' +
        '<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '</Relationships>';

    var entries = [
      { name: '[Content_Types].xml', bytes: encodeUtf8(contentTypes) },
      { name: '_rels/.rels', bytes: encodeUtf8(rootRels) },
      { name: 'xl/workbook.xml', bytes: encodeUtf8(workbookXml) },
      { name: 'xl/_rels/workbook.xml.rels', bytes: encodeUtf8(workbookRels) },
      { name: 'xl/styles.xml', bytes: encodeUtf8(buildStylesXml()) },
      { name: 'xl/worksheets/sheet1.xml', bytes: encodeUtf8(buildCalendarSheetXml(opts)) },
      { name: 'xl/worksheets/sheet2.xml', bytes: encodeUtf8(buildActivitiesSheetXml(opts)) },
      { name: 'xl/worksheets/sheet3.xml', bytes: encodeUtf8(buildTideSheetXml(opts)) }
    ];

    return buildZipStore(entries);
  }

  function downloadCalendarXlsx(opts, filename) {
    var bytes = buildCalendarXlsxBytes(opts);
    var blob = new Blob([bytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename || 'calendario_atividades_spac.xlsx';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  // ---- Build Printable PDF Calendar HTML ----
  function buildCalendarPrintHtml(opts) {
    var TE = TideEngine || globalThis.TideEngine;
    var months = opts.months || [];
    var portIndices = opts.portIndices;
    var refPortIdx = portIndices[opts.refPortId] || portIndices[Object.keys(portIndices)[0]];
    var acts = (opts.activities || []).slice().sort(function (a, b) {
      return (a.date + a.startTime).localeCompare(b.date + b.startTime);
    });
    var byDate = buildDayActivitiesMap(acts);
    var includeTides = opts.includeTides !== false;

    var viableCount = acts.filter(function (a) { return a._eval && a._eval.status === 'viable'; }).length;
    var warnCount = acts.filter(function (a) { return a._eval && a._eval.status === 'warning'; }).length;
    var conflictCount = acts.filter(function (a) { return a._eval && a._eval.status === 'conflict'; }).length;
    var portLabel = opts.portFilter === 'all' ? 'Todos os Portos' : refPortIdx.port.shortName;

    var html = [];
    for (var mi = 0; mi < months.length; mi++) {
      var ym = months[mi];
      var monthTitle = TE.MONTH_NAMES_PT[ym.month - 1] + ' ' + ym.year;
      var dim = TE.daysInMonth(ym.year, ym.month);
      var firstStr = ym.year + '-' + pad2(ym.month) + '-01';
      var firstDow = TE.WEEKDAYS_PT.indexOf(TE.getWeekdayPt(firstStr));
      var totalSlots = Math.ceil((firstDow + dim) / 7) * 7;

      html.push('<div class="pdf-month-page">');
      html.push(
        '<div class="pdf-header">' +
          '<div>' +
            '<div class="pdf-title">SPAC — Calendário de Atividades Costeiras • ' + htmlEscape(monthTitle) + '</div>' +
            '<div class="pdf-sub">Escopo: ' + htmlEscape(portLabel) +
              (includeTides ? ' • Marés de referência: ' + htmlEscape(refPortIdx.port.shortName) : '') +
              ' • Emitido em ' + htmlEscape(opts.generatedLabel || '') + '</div>' +
          '</div>' +
          '<div class="pdf-kpis">' +
            '<span class="pdf-kpi">Total: <strong>' + acts.length + '</strong></span>' +
            '<span class="pdf-kpi viable">Viáveis: <strong>' + viableCount + '</strong></span>' +
            '<span class="pdf-kpi warning">Atenção: <strong>' + warnCount + '</strong></span>' +
            '<span class="pdf-kpi conflict">Conflito: <strong>' + conflictCount + '</strong></span>' +
          '</div>' +
        '</div>'
      );

      html.push('<div class="pdf-cal-grid">');
      for (var w = 0; w < 7; w++) {
        html.push('<div class="pdf-cal-head">' + TE.WEEKDAYS_PT[w] + '</div>');
      }

      for (var slot = 0; slot < totalSlots; slot++) {
        var dayNum = slot - firstDow + 1;
        if (dayNum < 1 || dayNum > dim) {
          html.push('<div class="pdf-cal-cell empty"></div>');
          continue;
        }
        var dStr = ym.year + '-' + pad2(ym.month) + '-' + pad2(dayNum);
        var dayInfo = refPortIdx.daysMap[dStr];
        var dayActs = byDate[dStr] || [];

        html.push('<div class="pdf-cal-cell">');
        html.push('<div class="pdf-day-top"><span class="pdf-day-num">' + pad2(dayNum) + '</span>');
        if (includeTides && dayInfo) {
          html.push('<span class="pdf-regime ' + dayInfo.regime + '">' + htmlEscape(regimeLabelPt(dayInfo.regime)) + '</span>');
        }
        html.push('</div>');

        if (includeTides && dayInfo) {
          var tideHtmlLines = formatTideLines(dayInfo).map(htmlEscape);
          html.push('<div class="pdf-tide-line">' + tideHtmlLines.join('<br>') + '</div>');
        }

        for (var a = 0; a < dayActs.length; a++) {
          var act = dayActs[a];
          var st = act._eval ? act._eval.status : 'viable';
          var pShort = (portIndices[act.portId] && portIndices[act.portId].port.shortName) || act.portId;
          html.push(
            '<div class="pdf-act-item ' + st + '">' +
              '<div class="pdf-act-time">' + htmlEscape(act.startTime + '–' + act.endTime) +
                (opts.portFilter === 'all' ? ' • ' + htmlEscape(pShort) : '') + '</div>' +
              '<div class="pdf-act-title">' + htmlEscape(act.title) + '</div>' +
            '</div>'
          );
        }
        html.push('</div>');
      }

      html.push('</div>'); // pdf-cal-grid
      html.push('</div>'); // pdf-month-page
    }

    // Summary table page
    if (acts.length > 0) {
      html.push('<div class="pdf-summary-page">');
      html.push('<div class="pdf-header"><div><div class="pdf-title">SPAC — Detalhamento de Atividades &amp; OS (' + acts.length + ')</div>' +
        '<div class="pdf-sub">Escopo: ' + htmlEscape(portLabel) + '</div></div></div>');
      html.push('<table class="pdf-table"><thead><tr>' +
        '<th>Data</th><th>Horário</th><th>Porto</th><th>Atividade / OS</th><th>Equipe</th><th>Status</th><th>Viabilidade</th><th>Maré</th><th>Diagnóstico</th>' +
        '</tr></thead><tbody>');
      for (var k = 0; k < acts.length; k++) {
        var it = acts[k];
        var pn = (portIndices[it.portId] && portIndices[it.portId].port.shortName) || it.portId;
        var ev = it._eval || { status: 'viable', statusLabel: 'Viável', minHeight: 0, maxHeight: 0, summary: '' };
        html.push(
          '<tr>' +
            '<td>' + htmlEscape(TE.formatDateBr(it.date)) + '</td>' +
            '<td>' + htmlEscape(it.startTime + '–' + it.endTime) + '</td>' +
            '<td>' + htmlEscape(pn) + '</td>' +
            '<td><strong>' + htmlEscape(it.title) + '</strong><br><small>' + htmlEscape(it.category || '') + '</small></td>' +
            '<td>' + htmlEscape(it.team || '—') + '</td>' +
            '<td>' + htmlEscape(statusLabelPt(it.status)) + '</td>' +
            '<td><span class="pdf-badge ' + ev.status + '">' + htmlEscape(ev.statusLabel) + '</span></td>' +
            '<td>' + ev.minHeight.toFixed(2) + '–' + ev.maxHeight.toFixed(2) + ' m</td>' +
            '<td>' + htmlEscape(ev.summary) + '</td>' +
          '</tr>'
        );
      }
      html.push('</tbody></table></div>');
    }

    return html.join('');
  }

  function printCalendarPdf(opts, rootEl) {
    if (!rootEl) return;
    rootEl.innerHTML = buildCalendarPrintHtml(opts);
    document.body.classList.add('print-calendar-mode');

    var cleaned = false;
    function cleanup() {
      if (cleaned) return;
      cleaned = true;
      document.body.classList.remove('print-calendar-mode');
      rootEl.innerHTML = '';
      window.removeEventListener('afterprint', cleanup);
    }

    window.addEventListener('afterprint', cleanup);
    setTimeout(function () {
      window.print();
      setTimeout(cleanup, 1500);
    }, 60);
  }

  return {
    buildZipStore: buildZipStore,
    buildCalendarXlsxBytes: buildCalendarXlsxBytes,
    downloadCalendarXlsx: downloadCalendarXlsx,
    buildCalendarPrintHtml: buildCalendarPrintHtml,
    printCalendarPdf: printCalendarPdf
  };
}));
