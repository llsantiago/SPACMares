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

  // ---- Analytics Excel (.xlsx) Export ----
  function buildAnalyticsSummarySheetXml(opts) {
    var stats = opts.stats;
    var headers = ['Mês', 'Dias', 'Hs Méd (m)', 'Hs P50 (m)', 'Hs P90 (m)', 'Hs P95 (m)', 'Hs Máx (m)', 'Tp Méd (s)', 'Vento Máx (km/h)', 'Chuva Total (mm)', 'Amp. Maré Máx (m)'];
    var rowsXml = [];
    var merges = [];
    var row = 1;

    var titleCells = strCell(row, 1, 'SPAC — Análise de Monitoramento Costeiro (' + opts.portName + ' • ' + opts.periodLabel + ')', 1);
    for (var hc = 2; hc <= headers.length; hc++) titleCells += strCell(row, hc, '', 1);
    rowsXml.push('<row r="' + row + '" ht="24" customHeight="1">' + titleCells + '</row>');
    merges.push('A1:' + colLetter(headers.length) + '1');
    row++;

    var hdrXml = '';
    for (var h = 0; h < headers.length; h++) hdrXml += strCell(row, h + 1, headers[h], 2);
    rowsXml.push('<row r="' + row + '" ht="22" customHeight="1">' + hdrXml + '</row>');
    row++;

    function pushRow(label, days, hs, tp, wind, rain, tr, isTotal) {
      var stTxt = isTotal ? 14 : 5;
      var cells = [
        strCell(row, 1, label, stTxt),
        numCell(row, 2, days, 5),
        hs.mean != null ? numCell(row, 3, Number(hs.mean.toFixed(2)), 4) : strCell(row, 3, '-', 5),
        hs.p50 != null ? numCell(row, 4, Number(hs.p50.toFixed(2)), 4) : strCell(row, 4, '-', 5),
        hs.p90 != null ? numCell(row, 5, Number(hs.p90.toFixed(2)), 4) : strCell(row, 5, '-', 5),
        hs.p95 != null ? numCell(row, 6, Number(hs.p95.toFixed(2)), 4) : strCell(row, 6, '-', 5),
        hs.max != null ? numCell(row, 7, Number(hs.max.toFixed(2)), 4) : strCell(row, 7, '-', 5),
        tp.mean != null ? numCell(row, 8, Number(tp.mean.toFixed(1)), 4) : strCell(row, 8, '-', 5),
        wind.max != null ? numCell(row, 9, Number(wind.max.toFixed(1)), 4) : strCell(row, 9, '-', 5),
        rain != null ? numCell(row, 10, Number(rain.toFixed(1)), 4) : strCell(row, 10, '-', 5),
        tr.max != null ? numCell(row, 11, Number(tr.max.toFixed(2)), 4) : strCell(row, 11, '-', 5)
      ];
      rowsXml.push('<row r="' + row + '" ht="20" customHeight="1">' + cells.join('') + '</row>');
      row++;
    }

    (stats.byMonth || []).forEach(function (m) {
      pushRow(m.monthKey, m.days, m.hs, m.tp, m.wind, m.rainTotal, m.tideRange, false);
    });
    pushRow('PERÍODO TOTAL', stats.totalDays, stats.hs, stats.tp, stats.wind, stats.rainTotal, stats.tideRange, true);

    return buildWorksheetXml([16, 8, 12, 12, 12, 12, 12, 12, 16, 16, 17], rowsXml, merges, 2);
  }

  function buildAnalyticsMatrixSheetXml(opts) {
    var mat = opts.matrix;
    var cols = mat.tpBins.length + 2;
    var rowsXml = [];
    var merges = [];
    var row = 1;

    var tCells = strCell(row, 1, 'Matriz de Ocorrência Conjunta Hs × Tp (%) — ' + opts.portName + ' (N = ' + mat.totalSamples + ' registros)', 1);
    for (var hc = 2; hc <= cols; hc++) tCells += strCell(row, hc, '', 1);
    rowsXml.push('<row r="' + row + '" ht="24" customHeight="1">' + tCells + '</row>');
    merges.push('A1:' + colLetter(cols) + '1');
    row++;

    var hdr = strCell(row, 1, 'Hs \\ Tp', 2);
    for (var c = 0; c < mat.tpBins.length; c++) hdr += strCell(row, c + 2, mat.tpBins[c].label, 2);
    hdr += strCell(row, cols, 'Total (%)', 2);
    rowsXml.push('<row r="' + row + '" ht="22" customHeight="1">' + hdr + '</row>');
    row++;

    for (var r = 0; r < mat.hsBins.length; r++) {
      var line = strCell(row, 1, mat.hsBins[r].label, 5);
      var rowSum = 0;
      for (var c2 = 0; c2 < mat.tpBins.length; c2++) {
        var pct = mat.pcts[r][c2];
        rowSum += pct;
        var st = pct >= 10 ? 11 : (pct >= 4 ? 12 : 4);
        line += pct > 0 ? numCell(row, c2 + 2, Number(pct.toFixed(2)), st) : strCell(row, c2 + 2, '-', 5);
      }
      line += numCell(row, cols, Number(rowSum.toFixed(2)), 4);
      rowsXml.push('<row r="' + row + '" ht="20" customHeight="1">' + line + '</row>');
      row++;
    }

    var widths = [16];
    for (var w = 0; w < mat.tpBins.length; w++) widths.push(11);
    widths.push(12);
    return buildWorksheetXml(widths, rowsXml, merges, 2);
  }

  function buildAnalyticsExtremesSheetXml(opts) {
    var TE = TideEngine || globalThis.TideEngine;
    var events = opts.extremes || [];
    var headers = ['Data', 'Dia', 'Hs Máx (m)', 'Tp Méd (s)', 'Dir. Onda', 'Vento Máx (km/h)', 'Maré Máx (m)', 'Amplitude (m)', 'Regime', 'Risco', 'Fonte Ondas'];
    var rowsXml = [];
    var merges = [];
    var row = 1;

    var tCells = strCell(row, 1, 'Eventos Extremos / Risco de Ressaca — ' + opts.portName + ' (' + events.length + ' evento(s))', 1);
    for (var hc = 2; hc <= headers.length; hc++) tCells += strCell(row, hc, '', 1);
    rowsXml.push('<row r="' + row + '" ht="24" customHeight="1">' + tCells + '</row>');
    merges.push('A1:' + colLetter(headers.length) + '1');
    row++;

    var hdr = '';
    for (var i = 0; i < headers.length; i++) hdr += strCell(row, i + 1, headers[i], 2);
    rowsXml.push('<row r="' + row + '" ht="22" customHeight="1">' + hdr + '</row>');
    row++;

    events.forEach(function (ev) {
      var rStyle = ev.riskLevel === 'critico' ? 13 : (ev.riskLevel === 'alto' ? 12 : 11);
      var cells = [
        strCell(row, 1, TE.formatDateBr(ev.date), 5),
        strCell(row, 2, ev.weekday || '', 5),
        numCell(row, 3, Number(ev.hsMax.toFixed(2)), 4),
        ev.tpMean != null ? numCell(row, 4, Number(ev.tpMean.toFixed(1)), 4) : strCell(row, 4, '-', 5),
        strCell(row, 5, ev.waveDirDom || '-', 5),
        ev.windMax != null ? numCell(row, 6, Number(ev.windMax.toFixed(1)), 4) : strCell(row, 6, '-', 5),
        ev.tideMax != null ? numCell(row, 7, Number(ev.tideMax.toFixed(2)), 4) : strCell(row, 7, '-', 5),
        ev.tideRange != null ? numCell(row, 8, Number(ev.tideRange.toFixed(2)), 4) : strCell(row, 8, '-', 5),
        strCell(row, 9, regimeLabelPt(ev.regime), 5),
        strCell(row, 10, ev.riskLevel.toUpperCase(), rStyle),
        strCell(row, 11, ev.waveSource || '', 3)
      ];
      rowsXml.push('<row r="' + row + '" ht="20" customHeight="1">' + cells.join('') + '</row>');
      row++;
    });

    return buildWorksheetXml([12, 7, 12, 12, 11, 16, 13, 13, 14, 12, 26], rowsXml, merges, 2);
  }

  function buildAnalyticsOperabilitySheetXml(opts) {
    var op = opts.operability;
    var headers = ['Mês', 'Janelas 3h Analisadas', 'Operável (%)', 'Inoperabilidade (%)', 'Parada por Onda (%)', 'Parada por Vento (%)', 'Parada por Maré (%)'];
    var rowsXml = [];
    var merges = [];
    var row = 1;

    var tCells = strCell(row, 1, 'Operabilidade & Inoperabilidade — ' + opts.portName + ' (' + (opts.operabilityLabel || '') + ')', 1);
    for (var hc = 2; hc <= headers.length; hc++) tCells += strCell(row, hc, '', 1);
    rowsXml.push('<row r="' + row + '" ht="24" customHeight="1">' + tCells + '</row>');
    merges.push('A1:' + colLetter(headers.length) + '1');
    row++;

    var hdr = '';
    for (var i = 0; i < headers.length; i++) hdr += strCell(row, i + 1, headers[i], 2);
    rowsXml.push('<row r="' + row + '" ht="22" customHeight="1">' + hdr + '</row>');
    row++;

    (op.byMonth || []).forEach(function (m) {
      var st = m.operabilityPct >= 70 ? 11 : (m.operabilityPct >= 40 ? 12 : 13);
      var cells = [
        strCell(row, 1, m.monthKey, 5),
        numCell(row, 2, m.totalSlots, 5),
        numCell(row, 3, Number(m.operabilityPct.toFixed(1)), st),
        numCell(row, 4, Number(m.downtimePct.toFixed(1)), 4),
        numCell(row, 5, Number(m.failWavePct.toFixed(1)), 4),
        numCell(row, 6, Number(m.failWindPct.toFixed(1)), 4),
        numCell(row, 7, Number(m.failTidePct.toFixed(1)), 4)
      ];
      rowsXml.push('<row r="' + row + '" ht="20" customHeight="1">' + cells.join('') + '</row>');
      row++;
    });

    var totCells = [
      strCell(row, 1, 'PERÍODO TOTAL', 14),
      numCell(row, 2, op.totalSlots, 5),
      numCell(row, 3, Number(op.operabilityPct.toFixed(1)), 11),
      numCell(row, 4, Number(op.downtimePct.toFixed(1)), 4),
      numCell(row, 5, Number(op.failWavePct.toFixed(1)), 4),
      numCell(row, 6, Number(op.failWindPct.toFixed(1)), 4),
      numCell(row, 7, Number(op.failTidePct.toFixed(1)), 4)
    ];
    rowsXml.push('<row r="' + row + '" ht="21" customHeight="1">' + totCells.join('') + '</row>');

    return buildWorksheetXml([16, 20, 14, 14, 20, 20, 20], rowsXml, merges, 2);
  }

  function buildAnalyticsXlsxBytes(opts) {
    var contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet4.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '</Types>';

    var rootRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>';

    var workbookXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<sheets>' +
          '<sheet name="Resumo_Mensal" sheetId="1" r:id="rId1"/>' +
          '<sheet name="Matriz_Hs_Tp" sheetId="2" r:id="rId2"/>' +
          '<sheet name="Eventos_Extremos" sheetId="3" r:id="rId3"/>' +
          '<sheet name="Operabilidade" sheetId="4" r:id="rId4"/>' +
        '</sheets>' +
      '</workbook>';

    var workbookRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>' +
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>' +
        '<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet4.xml"/>' +
        '<Relationship Id="rId5" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '</Relationships>';

    return buildZipStore([
      { name: '[Content_Types].xml', bytes: encodeUtf8(contentTypes) },
      { name: '_rels/.rels', bytes: encodeUtf8(rootRels) },
      { name: 'xl/workbook.xml', bytes: encodeUtf8(workbookXml) },
      { name: 'xl/_rels/workbook.xml.rels', bytes: encodeUtf8(workbookRels) },
      { name: 'xl/styles.xml', bytes: encodeUtf8(buildStylesXml()) },
      { name: 'xl/worksheets/sheet1.xml', bytes: encodeUtf8(buildAnalyticsSummarySheetXml(opts)) },
      { name: 'xl/worksheets/sheet2.xml', bytes: encodeUtf8(buildAnalyticsMatrixSheetXml(opts)) },
      { name: 'xl/worksheets/sheet3.xml', bytes: encodeUtf8(buildAnalyticsExtremesSheetXml(opts)) },
      { name: 'xl/worksheets/sheet4.xml', bytes: encodeUtf8(buildAnalyticsOperabilitySheetXml(opts)) }
    ]);
  }

  function downloadAnalyticsXlsx(opts, filename) {
    var bytes = buildAnalyticsXlsxBytes(opts);
    var blob = new Blob([bytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename || 'analise_monitoramento_costeiro_spac.xlsx';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  /* =====================================================================
     EXTREME EVENTS DEDICATED EXCEL EXPORT (3 SHEETS: EPISODIOS, DIAS, MENSAL)
     ===================================================================== */
  var HAZARD_LABELS = {
    ressaca: 'Ressaca',
    swell: 'Swell',
    vento: 'Vento/Rajada',
    chuva: 'Chuva Intensa',
    mare: 'Maré Extrema'
  };

  function formatHazardsList(list) {
    return (list || []).map(function (id) { return HAZARD_LABELS[id] || id; }).join(' + ');
  }

  function buildExtremesEpisodesSheetXml(opts) {
    var rowsXml = [];
    var merges = [];
    var row = 1;
    var headers = ['Episódio', 'Início', 'Fim', 'Duração (dias)', 'Dia Pico', 'Severidade', 'Fenômenos', 'Hs Pico (m)', 'Tp Pico (s)', 'Vento Pico (km/h)', 'Rajada Pico (km/h)', 'Chuva Acum. (mm)', 'Maré Pico (m)'];

    var tCells = strCell(row, 1, 'Episódios de Eventos Extremos — ' + opts.portName + ' (' + opts.periodLabel + ')', 1);
    for (var c = 2; c <= headers.length; c++) tCells += strCell(row, c, '', 1);
    rowsXml.push('<row r="' + row + '" ht="26" customHeight="1">' + tCells + '</row>');
    merges.push('A1:' + colLetter(headers.length) + '1');
    row++;

    var hCells = headers.map(function (h, i) { return strCell(row, i + 1, h, 3); });
    rowsXml.push('<row r="' + row + '" ht="22" customHeight="1">' + hCells.join('') + '</row>');
    row++;

    var eps = opts.result.episodes || [];
    for (var i = 0; i < eps.length; i++) {
      var ep = eps[i];
      var cells = [
        numCell(row, 1, i + 1, 4),
        strCell(row, 2, ep.startDate, 4),
        strCell(row, 3, ep.endDate, 4),
        numCell(row, 4, ep.durationDays, 4),
        strCell(row, 5, ep.peakDate, 4),
        strCell(row, 6, ep.maxSeverity.toUpperCase(), 4),
        strCell(row, 7, formatHazardsList(ep.hazards), 4),
        ep.hsPeak != null ? numCell(row, 8, Number(ep.hsPeak.toFixed(2)), 4) : strCell(row, 8, '-', 4),
        ep.tpPeak != null ? numCell(row, 9, Number(ep.tpPeak.toFixed(1)), 4) : strCell(row, 9, '-', 4),
        ep.windPeak != null ? numCell(row, 10, Number(ep.windPeak.toFixed(1)), 4) : strCell(row, 10, '-', 4),
        ep.gustPeak != null ? numCell(row, 11, Number(ep.gustPeak.toFixed(1)), 4) : strCell(row, 11, '-', 4),
        numCell(row, 12, Number((ep.rainTotal || 0).toFixed(1)), 4),
        ep.tidePeak != null ? numCell(row, 13, Number(ep.tidePeak.toFixed(2)), 4) : strCell(row, 13, '-', 4)
      ];
      rowsXml.push('<row r="' + row + '" ht="19" customHeight="1">' + cells.join('') + '</row>');
      row++;
    }
    return buildWorksheetXml([11, 13, 13, 14, 13, 13, 28, 12, 12, 16, 16, 16, 14], rowsXml, merges, 2);
  }

  function buildExtremesDaysSheetXml(opts) {
    var rowsXml = [];
    var merges = [];
    var row = 1;
    var headers = ['Data', 'Dia', 'Severidade', 'Fenômenos', 'Hs Máx (m)', 'Tp Méd (s)', 'Dir. Onda', 'Vento Máx (km/h)', 'Rajada (km/h)', 'Chuva (mm)', 'Maré Máx (m)', 'Regime'];

    var tCells = strCell(row, 1, 'Dias com Eventos Extremos — ' + opts.portName + ' (' + opts.periodLabel + ')', 1);
    for (var c = 2; c <= headers.length; c++) tCells += strCell(row, c, '', 1);
    rowsXml.push('<row r="' + row + '" ht="26" customHeight="1">' + tCells + '</row>');
    merges.push('A1:' + colLetter(headers.length) + '1');
    row++;

    var hCells = headers.map(function (h, i) { return strCell(row, i + 1, h, 3); });
    rowsXml.push('<row r="' + row + '" ht="22" customHeight="1">' + hCells.join('') + '</row>');
    row++;

    var days = opts.result.days || [];
    for (var i = 0; i < days.length; i++) {
      var d = days[i];
      var cells = [
        strCell(row, 1, d.date, 4),
        strCell(row, 2, d.weekday || '-', 4),
        strCell(row, 3, d.severity.toUpperCase(), 4),
        strCell(row, 4, formatHazardsList(d.hazards), 4),
        d.hsMax != null ? numCell(row, 5, Number(d.hsMax.toFixed(2)), 4) : strCell(row, 5, '-', 4),
        d.tpMean != null ? numCell(row, 6, Number(d.tpMean.toFixed(1)), 4) : strCell(row, 6, '-', 4),
        strCell(row, 7, d.waveDirDom || '-', 4),
        d.windMax != null ? numCell(row, 8, Number(d.windMax.toFixed(1)), 4) : strCell(row, 8, '-', 4),
        d.gustMax != null ? numCell(row, 9, Number(d.gustMax.toFixed(1)), 4) : strCell(row, 9, '-', 4),
        d.rainMm != null ? numCell(row, 10, Number(d.rainMm.toFixed(1)), 4) : strCell(row, 10, '-', 4),
        d.tideMax != null ? numCell(row, 11, Number(d.tideMax.toFixed(2)), 4) : strCell(row, 11, '-', 4),
        strCell(row, 12, d.regime || '-', 4)
      ];
      rowsXml.push('<row r="' + row + '" ht="19" customHeight="1">' + cells.join('') + '</row>');
      row++;
    }
    return buildWorksheetXml([13, 8, 12, 28, 12, 12, 11, 16, 14, 12, 13, 14], rowsXml, merges, 2);
  }

  function buildExtremesMonthlySheetXml(opts) {
    var rowsXml = [];
    var merges = [];
    var row = 1;
    var headers = ['Mês', 'Total Dias Extremos', 'Crítico', 'Alto', 'Moderado', 'Ressaca', 'Swell', 'Vento/Rajada', 'Chuva', 'Maré Extrema'];

    var tCells = strCell(row, 1, 'Frequência Mensal de Eventos Extremos — ' + opts.portName, 1);
    for (var c = 2; c <= headers.length; c++) tCells += strCell(row, c, '', 1);
    rowsXml.push('<row r="' + row + '" ht="26" customHeight="1">' + tCells + '</row>');
    merges.push('A1:' + colLetter(headers.length) + '1');
    row++;

    var hCells = headers.map(function (h, i) { return strCell(row, i + 1, h, 3); });
    rowsXml.push('<row r="' + row + '" ht="22" customHeight="1">' + hCells.join('') + '</row>');
    row++;

    var byMonth = opts.result.byMonth || [];
    for (var i = 0; i < byMonth.length; i++) {
      var m = byMonth[i];
      var cells = [
        strCell(row, 1, m.monthKey, 4),
        numCell(row, 2, m.totalDays, 4),
        numCell(row, 3, m.critico, 4),
        numCell(row, 4, m.alto, 4),
        numCell(row, 5, m.moderado, 4),
        numCell(row, 6, m.byType.ressaca, 4),
        numCell(row, 7, m.byType.swell, 4),
        numCell(row, 8, m.byType.vento, 4),
        numCell(row, 9, m.byType.chuva, 4),
        numCell(row, 10, m.byType.mare, 4)
      ];
      rowsXml.push('<row r="' + row + '" ht="19" customHeight="1">' + cells.join('') + '</row>');
      row++;
    }
    return buildWorksheetXml([13, 18, 11, 11, 12, 12, 11, 14, 11, 14], rowsXml, merges, 2);
  }

  function buildExtremesXlsxBytes(opts) {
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
          '<sheet name="Episodios" sheetId="1" r:id="rId1"/>' +
          '<sheet name="Dias_Extremos" sheetId="2" r:id="rId2"/>' +
          '<sheet name="Resumo_Mensal" sheetId="3" r:id="rId3"/>' +
        '</sheets>' +
      '</workbook>';

    var workbookRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>' +
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>' +
        '<Relationship Id="rId4" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '</Relationships>';

    return buildZipStore([
      { name: '[Content_Types].xml', bytes: encodeUtf8(contentTypes) },
      { name: '_rels/.rels', bytes: encodeUtf8(rootRels) },
      { name: 'xl/workbook.xml', bytes: encodeUtf8(workbookXml) },
      { name: 'xl/_rels/workbook.xml.rels', bytes: encodeUtf8(workbookRels) },
      { name: 'xl/styles.xml', bytes: encodeUtf8(buildStylesXml()) },
      { name: 'xl/worksheets/sheet1.xml', bytes: encodeUtf8(buildExtremesEpisodesSheetXml(opts)) },
      { name: 'xl/worksheets/sheet2.xml', bytes: encodeUtf8(buildExtremesDaysSheetXml(opts)) },
      { name: 'xl/worksheets/sheet3.xml', bytes: encodeUtf8(buildExtremesMonthlySheetXml(opts)) }
    ]);
  }

  function downloadExtremesXlsx(opts, filename) {
    var bytes = buildExtremesXlsxBytes(opts);
    var blob = new Blob([bytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename || 'eventos_extremos_spac.xlsx';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  function printExecutiveReportPdf(opts) {
    var title = opts.title || 'SPAC — Relatório Executivo de Monitoramento Costeiro';
    var subtitle = opts.subtitle || '';
    var kpis = opts.kpis || [];
    var sections = opts.sections || [];
    var nowStr = new Date().toLocaleString('pt-BR');

    var kpiHtml = kpis.map(function (k) {
      return '<div class="rep-kpi"><div class="rep-kpi-lbl">' + htmlEscape(k.label) + '</div><div class="rep-kpi-val">' + htmlEscape(k.value) + '</div><div class="rep-kpi-sub">' + htmlEscape(k.sub || '') + '</div></div>';
    }).join('');

    var secHtml = sections.map(function (s) {
      return '<section class="rep-sec"><h2>' + htmlEscape(s.title) + '</h2>' + (s.desc ? '<p class="rep-sec-desc">' + htmlEscape(s.desc) + '</p>' : '') + s.html + '</section>';
    }).join('');

    var html =
      '<!DOCTYPE html><html lang="pt-BR"><head><meta charset="UTF-8"><title>' + htmlEscape(title) + '</title>' +
      '<style>' +
        '@page{size:A4 portrait;margin:12mm}' +
        'body{font-family:"IBM Plex Sans","Segoe UI",system-ui,sans-serif;color:#161616;margin:0;padding:0;font-size:11.5px;line-height:1.45}' +
        '.rep-head{display:flex;justify-content:space-between;align-items:flex-end;border-bottom:2px solid #0f62fe;padding-bottom:10px;margin-bottom:14px}' +
        '.rep-head h1{margin:0;font-size:18px;color:#161616;font-weight:600}' +
        '.rep-head p{margin:3px 0 0;color:#525252;font-size:12px}' +
        '.rep-meta{text-align:right;font-size:10.5px;color:#6f6f6f}' +
        '.rep-kpis{display:grid;grid-template-columns:repeat(4,1fr);gap:10px;margin-bottom:16px}' +
        '.rep-kpi{background:#f4f4f4;border-radius:0;padding:10px 12px;border:1px solid #e0e0e0;border-top:2px solid #0f62fe}' +
        '.rep-kpi-lbl{font-size:9.5px;text-transform:uppercase;font-weight:600;color:#525252;letter-spacing:0.05em}' +
        '.rep-kpi-val{font-family:"IBM Plex Mono",monospace;font-size:16.5px;font-weight:600;color:#161616;margin-top:3px}' +
        '.rep-kpi-sub{font-size:10px;color:#6f6f6f;margin-top:2px}' +
        '.rep-sec{margin-bottom:16px;page-break-inside:avoid}' +
        '.rep-sec h2{font-size:13.5px;color:#161616;margin:0 0 4px;border-bottom:1px solid #e0e0e0;padding-bottom:4px;font-weight:600}' +
        '.rep-sec-desc{margin:0 0 8px;color:#525252;font-size:10.5px}' +
        'table{width:100%;border-collapse:collapse;font-size:10px}' +
        'th,td{border:1px solid #e0e0e0;padding:5px 7px;text-align:left}' +
        'th{background:#e0e0e0;font-weight:600;color:#161616;text-transform:uppercase;font-size:9.5px}' +
        'svg{max-width:100%;height:auto;display:block;margin:6px auto}' +
        '.rep-grid-2{display:grid;grid-template-columns:1fr 1fr;gap:12px;margin-top:8px}' +
        '.rep-rose-card{border:1px solid #e0e0e0;border-radius:0;padding:8px 10px;background:#ffffff;page-break-inside:avoid}' +
        '.rep-rose-title{font-size:11px;font-weight:600;color:#161616;margin:0 0 2px;text-align:center}' +
        '.rep-rose-sub{font-size:9.5px;color:#525252;margin:0 0 4px;text-align:center}' +
        '.rep-rose-empty{text-align:center;color:#6f6f6f;font-size:10px;padding:28px 8px}' +
        '.rep-foot{margin-top:16px;padding-top:8px;border-top:1px solid #e0e0e0;font-size:9.5px;color:#525252;display:flex;justify-content:space-between}' +
      '</style></head><body>' +
        '<div class="rep-head"><div><h1>' + htmlEscape(title) + '</h1><p>' + htmlEscape(subtitle) + '</p></div><div class="rep-meta"><strong>SPAC — Monitoramento Costeiro</strong><br>Gerado em ' + htmlEscape(nowStr) + '</div></div>' +
        '<div class="rep-kpis">' + kpiHtml + '</div>' +
        secHtml +
        '<div class="rep-foot"><span>SPAC — Sistema de Planejamento de Atividades Costeiras</span><span>Fontes: DHN / Marinha do Brasil &amp; CPTEC/INPE WW3</span></div>' +
      '</body></html>';

    // Hidden iframe printing (avoids popup blockers and works in PWA standalone mode)
    try {
      var prevFrame = document.getElementById('spacPdfPrintIframe');
      if (prevFrame && prevFrame.parentNode) prevFrame.parentNode.removeChild(prevFrame);
      var iframe = document.createElement('iframe');
      iframe.id = 'spacPdfPrintIframe';
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      iframe.style.visibility = 'hidden';
      document.body.appendChild(iframe);
      var doc = iframe.contentWindow.document;
      doc.open();
      doc.write(html);
      doc.close();
      setTimeout(function () {
        try {
          iframe.contentWindow.focus();
          iframe.contentWindow.print();
        } catch (err) {
          var blob = new Blob([html], { type: 'text/html;charset=utf-8' });
          var url = URL.createObjectURL(blob);
          var a = document.createElement('a');
          a.href = url;
          a.download = (opts.filename || 'relatorio_executivo_spac') + '.html';
          document.body.appendChild(a);
          a.click();
          document.body.removeChild(a);
          URL.revokeObjectURL(url);
        }
      }, 250);
      return true;
    } catch (e) {
      var blob2 = new Blob([html], { type: 'text/html;charset=utf-8' });
      var url2 = URL.createObjectURL(blob2);
      var a2 = document.createElement('a');
      a2.href = url2;
      a2.download = (opts.filename || 'relatorio_executivo_spac') + '.html';
      document.body.appendChild(a2);
      a2.click();
      document.body.removeChild(a2);
      URL.revokeObjectURL(url2);
      return false;
    }
  }

  /* =====================================================================
     COASTAL MONITORING (BEACH PERIODIZATION) EXCEL EXPORT (2 SHEETS)
     ===================================================================== */
  function buildMonitoringPlansSheetXml(opts) {
    var rowsXml = [];
    var merges = [];
    var row = 1;
    var headers = ['Praia / Trecho', 'Contrato / Cliente', 'Porto DHN', 'Atividade', 'Periodicidade', 'Regime Pref.', 'Última Execução', 'Próx. Vencimento', 'Status', 'Janela Sugerida', 'Campanhas Realizadas'];

    var tCells = strCell(row, 1, 'Monitoramento Costeiro — Planos de Periodização por Praia (' + (opts.refDate || '') + ')', 1);
    for (var c = 2; c <= headers.length; c++) tCells += strCell(row, c, '', 1);
    rowsXml.push('<row r="' + row + '" ht="26" customHeight="1">' + tCells + '</row>');
    merges.push('A1:' + colLetter(headers.length) + '1');
    row++;

    var hCells = headers.map(function (h, i) { return strCell(row, i + 1, h, 3); });
    rowsXml.push('<row r="' + row + '" ht="22" customHeight="1">' + hCells.join('') + '</row>');
    row++;

    var list = opts.schedule || [];
    for (var i = 0; i < list.length; i++) {
      var item = list[i];
      var sw = item.suggestedWindow;
      var winTxt = sw ? (sw.date + ' ' + sw.startTime + '-' + sw.endTime + ' (' + sw.regime + ')') : '-';
      var cells = [
        strCell(row, 1, item.beach.name, 4),
        strCell(row, 2, item.beach.client || '-', 4),
        strCell(row, 3, item.portName || item.beach.portId, 4),
        strCell(row, 4, item.plan.title, 4),
        strCell(row, 5, item.periodicityLabel || (item.intervalDays + 'd'), 4),
        strCell(row, 6, item.plan.regimePreference || 'any', 4),
        strCell(row, 7, item.plan.lastExecutionDate || 'Nunca', 4),
        strCell(row, 8, item.nextDueDate, 4),
        strCell(row, 9, item.statusLabel, 4),
        strCell(row, 10, winTxt, 4),
        numCell(row, 11, item.execCount || 0, 4)
      ];
      rowsXml.push('<row r="' + row + '" ht="19" customHeight="1">' + cells.join('') + '</row>');
      row++;
    }
    return buildWorksheetXml([24, 20, 18, 26, 18, 13, 14, 15, 16, 28, 16], rowsXml, merges, 2);
  }

  function buildMonitoringHistorySheetXml(opts) {
    var rowsXml = [];
    var merges = [];
    var row = 1;
    var headers = ['Data Execução', 'Praia / Trecho', 'Atividade', 'Observações'];

    var tCells = strCell(row, 1, 'Monitoramento Costeiro — Histórico de Campanhas Executadas', 1);
    for (var c = 2; c <= headers.length; c++) tCells += strCell(row, c, '', 1);
    rowsXml.push('<row r="' + row + '" ht="26" customHeight="1">' + tCells + '</row>');
    merges.push('A1:' + colLetter(headers.length) + '1');
    row++;

    var hCells = headers.map(function (h, i) { return strCell(row, i + 1, h, 3); });
    rowsXml.push('<row r="' + row + '" ht="22" customHeight="1">' + hCells.join('') + '</row>');
    row++;

    var hist = opts.history || [];
    for (var i = 0; i < hist.length; i++) {
      var h = hist[i];
      var cells = [
        strCell(row, 1, h.date, 4),
        strCell(row, 2, h.beachName || '-', 4),
        strCell(row, 3, h.planTitle || '-', 4),
        strCell(row, 4, h.notes || '-', 4)
      ];
      rowsXml.push('<row r="' + row + '" ht="19" customHeight="1">' + cells.join('') + '</row>');
      row++;
    }
    return buildWorksheetXml([15, 24, 28, 42], rowsXml, merges, 2);
  }

  function buildMonitoringXlsxBytes(opts) {
    var contentTypes = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
      '</Types>';

    var rootRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
      '</Relationships>';

    var workbookXml = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        '<sheets>' +
          '<sheet name="Planos_por_Praia" sheetId="1" r:id="rId1"/>' +
          '<sheet name="Historico_Campanhas" sheetId="2" r:id="rId2"/>' +
        '</sheets>' +
      '</workbook>';

    var workbookRels = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' +
      '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
        '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>' +
        '<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
      '</Relationships>';

    return buildZipStore([
      { name: '[Content_Types].xml', bytes: encodeUtf8(contentTypes) },
      { name: '_rels/.rels', bytes: encodeUtf8(rootRels) },
      { name: 'xl/workbook.xml', bytes: encodeUtf8(workbookXml) },
      { name: 'xl/_rels/workbook.xml.rels', bytes: encodeUtf8(workbookRels) },
      { name: 'xl/styles.xml', bytes: encodeUtf8(buildStylesXml()) },
      { name: 'xl/worksheets/sheet1.xml', bytes: encodeUtf8(buildMonitoringPlansSheetXml(opts)) },
      { name: 'xl/worksheets/sheet2.xml', bytes: encodeUtf8(buildMonitoringHistorySheetXml(opts)) }
    ]);
  }

  function downloadMonitoringXlsx(opts, filename) {
    var bytes = buildMonitoringXlsxBytes(opts);
    var blob = new Blob([bytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    });
    var url = URL.createObjectURL(blob);
    var a = document.createElement('a');
    a.href = url;
    a.download = filename || 'monitoramento_costeiro_praias_spac.xlsx';
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  }

  return {
    buildZipStore: buildZipStore,
    buildCalendarXlsxBytes: buildCalendarXlsxBytes,
    downloadCalendarXlsx: downloadCalendarXlsx,
    buildCalendarPrintHtml: buildCalendarPrintHtml,
    printCalendarPdf: printCalendarPdf,
    buildAnalyticsXlsxBytes: buildAnalyticsXlsxBytes,
    downloadAnalyticsXlsx: downloadAnalyticsXlsx,
    buildExtremesXlsxBytes: buildExtremesXlsxBytes,
    downloadExtremesXlsx: downloadExtremesXlsx,
    buildMonitoringXlsxBytes: buildMonitoringXlsxBytes,
    downloadMonitoringXlsx: downloadMonitoringXlsx,
    printExecutiveReportPdf: printExecutiveReportPdf
  };
}));
