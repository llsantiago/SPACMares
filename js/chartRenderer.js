(function (root, factory) {
  if (typeof module === 'object' && module.exports) {
    module.exports = factory(root.TideEngine);
  } else {
    root.ChartRenderer = factory(root.TideEngine);
  }
}(typeof globalThis !== 'undefined' ? globalThis : this, function (TideEngine) {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';

  function el(tag, attrs, text) {
    var node = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      var keys = Object.keys(attrs);
      for (var i = 0; i < keys.length; i++) {
        node.setAttribute(keys[i], String(attrs[keys[i]]));
      }
    }
    if (text !== undefined && text !== null) {
      node.textContent = String(text);
    }
    return node;
  }

  function computeYBounds(values, meanLevel, criteria) {
    var minVal = Math.min.apply(null, values);
    var maxVal = Math.max.apply(null, values);
    if (typeof meanLevel === 'number') {
      minVal = Math.min(minVal, meanLevel);
      maxVal = Math.max(maxVal, meanLevel);
    }
    if (criteria) {
      if (criteria.maxHeight !== null && criteria.maxHeight !== undefined) {
        maxVal = Math.max(maxVal, criteria.maxHeight);
        minVal = Math.min(minVal, criteria.maxHeight);
      }
      if (criteria.minHeight !== null && criteria.minHeight !== undefined) {
        minVal = Math.min(minVal, criteria.minHeight);
        maxVal = Math.max(maxVal, criteria.minHeight);
      }
    }
    var pad = Math.max(0.25, (maxVal - minVal) * 0.14);
    var yMin = Math.floor((minVal - pad) * 10) / 10;
    var yMax = Math.ceil((maxVal + pad) * 10) / 10;
    if (yMax - yMin < 1.0) yMax = yMin + 1.0;
    return { yMin: yMin, yMax: yMax };
  }

  function renderDayTideChart(containerEl, opts) {
    if (!containerEl || !opts || !opts.portIndex) return;
    var TE = TideEngine || globalThis.TideEngine;
    var portIndex = opts.portIndex;
    var port = portIndex.port;
    var dateStr = opts.dateStr;
    var dayInfo = portIndex.daysMap[dateStr];
    var activities = opts.activities || [];
    var previewCriteria = opts.previewCriteria ? TE.normalizeCriteria(opts.previewCriteria) : null;
    var currentTimeMin = typeof opts.currentTimeMin === 'number' ? opts.currentTimeMin : null;
    var onSelectActivity = opts.onSelectActivity || null;

    containerEl.innerHTML = '';
    if (!dayInfo) {
      containerEl.innerHTML = '<div class="empty-state">Sem dados de maré para esta data.</div>';
      return;
    }

    var curve = TE.getDayCurve(portIndex, dateStr, 5);
    var heights = curve.map(function (p) { return p.height; });
    var bounds = computeYBounds(heights, port.meanLevel, previewCriteria);

    var W = 960;
    var H = 370;
    var topLaneH = activities.length > 0 ? Math.min(54, 18 + activities.length * 16) : 14;
    var margin = { top: topLaneH + 14, right: 24, bottom: 36, left: 52 };
    var plotW = W - margin.left - margin.right;
    var plotH = H - margin.top - margin.bottom;

    function xScale(min) {
      return margin.left + (min / 1440) * plotW;
    }

    function yScale(val) {
      return margin.top + ((bounds.yMax - val) / (bounds.yMax - bounds.yMin)) * plotH;
    }

    var wrapper = document.createElement('div');
    wrapper.className = 'chart-svg-wrap';

    var svg = el('svg', {
      viewBox: '0 0 ' + W + ' ' + H,
      class: 'tide-svg',
      role: 'img',
      'aria-label': 'Curva de maré de ' + port.shortName + ' em ' + TE.formatDateBr(dateStr)
    });

    // Defs: gradients & clipPath
    var defs = el('defs');
    var grad = el('linearGradient', { id: 'tideAreaGrad', x1: '0', y1: '0', x2: '0', y2: '1' });
    grad.appendChild(el('stop', { offset: '0%', 'stop-color': '#0284c7', 'stop-opacity': '0.32' }));
    grad.appendChild(el('stop', { offset: '100%', 'stop-color': '#0284c7', 'stop-opacity': '0.03' }));
    defs.appendChild(grad);

    var clip = el('clipPath', { id: 'plotClip' });
    clip.appendChild(el('rect', { x: margin.left, y: margin.top, width: plotW, height: plotH }));
    defs.appendChild(clip);
    svg.appendChild(defs);

    // Background & Night shading (00:00-05:30 and 17:30-24:00)
    svg.appendChild(el('rect', {
      x: margin.left, y: margin.top, width: plotW, height: plotH,
      fill: '#ffffff', stroke: '#cbd5e1', 'stroke-width': '1'
    }));

    var sunTimes = TE.computeSunTimes ? TE.computeSunTimes(dateStr, port.id) : { sunriseMin: TE.DAYLIGHT_START_MIN, sunsetMin: TE.DAYLIGHT_END_MIN };
    var xDawn = xScale(sunTimes.sunriseMin);
    var xDusk = xScale(sunTimes.sunsetMin);
    svg.appendChild(el('rect', {
      x: margin.left, y: margin.top, width: xDawn - margin.left, height: plotH,
      fill: '#0f172a', opacity: '0.045'
    }));
    svg.appendChild(el('rect', {
      x: xDusk, y: margin.top, width: margin.left + plotW - xDusk, height: plotH,
      fill: '#0f172a', opacity: '0.045'
    }));

    // Preview criteria feasible vertical bands
    if (previewCriteria && previewCriteria.condition !== 'any') {
      var bands = [];
      var inBand = false;
      var bStart = 0;
      var dayIdx = TE.dateToDayIndex(dateStr);
      var baseAbs = dayIdx * 1440;

      for (var m = 0; m <= 1440; m += 5) {
        var ok = false;
        if (m < 1440) {
          var smp = TE.interpolateAt(portIndex, baseAbs + m);
          ok = TE.checkSample(smp, previewCriteria, m, false).ok;
        }
        if (ok && !inBand) {
          inBand = true;
          bStart = m;
        } else if (!ok && inBand) {
          bands.push([bStart, m]);
          inBand = false;
        }
      }

      for (var b = 0; b < bands.length; b++) {
        var bx0 = xScale(bands[b][0]);
        var bx1 = xScale(bands[b][1]);
        svg.appendChild(el('rect', {
          x: bx0, y: margin.top, width: Math.max(1, bx1 - bx0), height: plotH,
          fill: '#10b981', opacity: '0.16'
        }));
      }
    }

    // Gridlines Y
    var yStep = (bounds.yMax - bounds.yMin) > 2.8 ? 0.5 : 0.4;
    var firstTick = Math.ceil(bounds.yMin / yStep) * yStep;
    for (var yv = firstTick; yv <= bounds.yMax + 1e-6; yv += yStep) {
      var yy = yScale(yv);
      if (yy < margin.top - 2 || yy > margin.top + plotH + 2) continue;
      svg.appendChild(el('line', {
        x1: margin.left, y1: yy, x2: margin.left + plotW, y2: yy,
        stroke: Math.abs(yv) < 1e-6 ? '#94a3b8' : '#e2e8f0',
        'stroke-width': Math.abs(yv) < 1e-6 ? '1.2' : '1'
      }));
      svg.appendChild(el('text', {
        x: margin.left - 8, y: yy + 4,
        'text-anchor': 'end', class: 'chart-axis-text'
      }, yv.toFixed(1) + ' m'));
    }

    // Gridlines X (every 2 hours)
    for (var hr = 0; hr <= 24; hr += 2) {
      var xm = xScale(hr * 60);
      svg.appendChild(el('line', {
        x1: xm, y1: margin.top, x2: xm, y2: margin.top + plotH,
        stroke: '#f1f5f9', 'stroke-width': '1'
      }));
      svg.appendChild(el('text', {
        x: xm, y: margin.top + plotH + 18,
        'text-anchor': 'middle', class: 'chart-axis-text'
      }, (hr < 10 ? '0' + hr : hr) + ':00'));
    }

    // Mean Level line (Nivel Medio)
    var yNM = yScale(port.meanLevel);
    svg.appendChild(el('line', {
      x1: margin.left, y1: yNM, x2: margin.left + plotW, y2: yNM,
      stroke: '#64748b', 'stroke-width': '1.2', 'stroke-dasharray': '5 4'
    }));
    svg.appendChild(el('text', {
      x: margin.left + 6, y: yNM - 5,
      class: 'chart-nm-label'
    }, 'NM ' + port.meanLevel.toFixed(2) + ' m'));

    // Preview criteria threshold lines
    if (previewCriteria) {
      if (previewCriteria.maxHeight !== null && previewCriteria.condition !== 'above') {
        var yMaxLim = yScale(previewCriteria.maxHeight);
        svg.appendChild(el('line', {
          x1: margin.left, y1: yMaxLim, x2: margin.left + plotW, y2: yMaxLim,
          stroke: '#059669', 'stroke-width': '1.5', 'stroke-dasharray': '6 3'
        }));
        svg.appendChild(el('text', {
          x: margin.left + plotW - 6, y: yMaxLim - 5,
          'text-anchor': 'end', class: 'chart-limit-label'
        }, 'H máx ≤ ' + previewCriteria.maxHeight.toFixed(2) + ' m'));
      }
      if (previewCriteria.minHeight !== null && previewCriteria.condition !== 'below') {
        var yMinLim = yScale(previewCriteria.minHeight);
        svg.appendChild(el('line', {
          x1: margin.left, y1: yMinLim, x2: margin.left + plotW, y2: yMinLim,
          stroke: '#0284c7', 'stroke-width': '1.5', 'stroke-dasharray': '6 3'
        }));
        svg.appendChild(el('text', {
          x: margin.left + plotW - 6, y: yMinLim - 5,
          'text-anchor': 'end', class: 'chart-limit-label-blue'
        }, 'H mín ≥ ' + previewCriteria.minHeight.toFixed(2) + ' m'));
      }
    }

    // Area and Curve Path
    var linePts = [];
    for (var i = 0; i < curve.length; i++) {
      linePts.push(xScale(curve[i].min).toFixed(1) + ',' + yScale(curve[i].height).toFixed(1));
    }
    var areaPath = 'M ' + xScale(0).toFixed(1) + ',' + (margin.top + plotH).toFixed(1) +
      ' L ' + linePts.join(' L ') +
      ' L ' + xScale(1440).toFixed(1) + ',' + (margin.top + plotH).toFixed(1) + ' Z';
    var linePath = 'M ' + linePts.join(' L ');

    svg.appendChild(el('path', {
      d: areaPath, fill: 'url(#tideAreaGrad)', 'clip-path': 'url(#plotClip)'
    }));
    svg.appendChild(el('path', {
      d: linePath, fill: 'none', stroke: '#0369a1', 'stroke-width': '2.6',
      'stroke-linejoin': 'round', 'clip-path': 'url(#plotClip)'
    }));

    // Scheduled Activities bars above plot
    for (var a = 0; a < activities.length; a++) {
      var act = activities[a];
      var evalRes = act._eval || TE.evaluateActivity(act, portIndex);
      var sMin = TE.timeToMinutes(act.startTime);
      var eMin = TE.timeToMinutes(act.endTime);
      var ax = xScale(sMin);
      var aw = Math.max(10, xScale(eMin) - ax);
      var ay = 8 + a * 16;
      var barColor = evalRes.status === 'viable' ? '#10b981' : (evalRes.status === 'warning' ? '#f59e0b' : '#ef4444');

      // Translucent vertical span inside plot
      svg.appendChild(el('rect', {
        x: ax, y: margin.top, width: aw, height: plotH,
        fill: barColor, opacity: '0.07'
      }));

      var gAct = el('g', { class: 'chart-activity-bar', style: 'cursor:pointer' });
      gAct.appendChild(el('rect', {
        x: ax, y: ay, width: aw, height: 13, rx: '3',
        fill: barColor, opacity: '0.92'
      }));
      var labelText = act.title.length > 26 ? act.title.slice(0, 24) + '…' : act.title;
      if (aw > 55) {
        gAct.appendChild(el('text', {
          x: ax + 5, y: ay + 9.5,
          class: 'chart-act-text'
        }, labelText));
      }
      gAct.appendChild(el('title', {}, act.title + ' (' + act.startTime + '–' + act.endTime + ') • ' + evalRes.statusLabel));
      if (onSelectActivity) {
        (function (activityId) {
          gAct.addEventListener('click', function () {
            onSelectActivity(activityId);
          });
        })(act.id);
      }
      svg.appendChild(gAct);
    }

    // Extrema markers (PM / BM)
    for (var e = 0; e < dayInfo.events.length; e++) {
      var ev = dayInfo.events[e];
      var ex = xScale(ev.minutes);
      var ey = yScale(ev.height);
      var isPM = ev.type === 'PM';
      var markerColor = isPM ? '#0284c7' : '#0f766e';

      svg.appendChild(el('circle', {
        cx: ex, cy: ey, r: '5',
        fill: '#ffffff', stroke: markerColor, 'stroke-width': '2.5'
      }));

      var labelY = isPM ? Math.max(margin.top + 14, ey - 10) : Math.min(margin.top + plotH - 8, ey + 17);
      var anchor = ex < margin.left + 48 ? 'start' : (ex > margin.left + plotW - 48 ? 'end' : 'middle');

      svg.appendChild(el('text', {
        x: ex, y: labelY, 'text-anchor': anchor,
        class: isPM ? 'chart-pm-label' : 'chart-bm-label'
      }, ev.type + ' ' + ev.height.toFixed(2) + 'm (' + ev.time + ')'));
    }

    // Current time marker ("Agora") with interpolated tide height
    if (currentTimeMin !== null && currentTimeMin >= 0 && currentTimeMin <= 1440) {
      var xNow = xScale(currentTimeMin);
      var nowSample = TE.interpolateAt(portIndex, TE.dateToDayIndex(dateStr) * 1440 + currentTimeMin);
      var yNow = yScale(nowSample.height);
      var nowText = 'Agora ' + TE.minutesToTime(currentTimeMin) + ' • ' + nowSample.height.toFixed(2) + ' m';
      var pillW = Math.max(118, nowText.length * 6.4 + 14);
      var pillX = Math.min(margin.left + plotW - pillW / 2 - 2, Math.max(margin.left + pillW / 2 + 2, xNow));

      svg.appendChild(el('line', {
        x1: xNow, y1: margin.top + 18, x2: xNow, y2: margin.top + plotH,
        stroke: '#dc2626', 'stroke-width': '1.6', 'stroke-dasharray': '3 3'
      }));
      svg.appendChild(el('circle', {
        cx: xNow, cy: yNow, r: '4.5',
        fill: '#dc2626', stroke: '#ffffff', 'stroke-width': '2'
      }));
      svg.appendChild(el('rect', {
        x: pillX - pillW / 2, y: margin.top + 1,
        width: pillW, height: 18, rx: '9',
        fill: 'rgba(255, 255, 255, 0.92)', stroke: '#fca5a5', 'stroke-width': '1'
      }));
      svg.appendChild(el('text', {
        x: pillX,
        y: margin.top + 13.5,
        'text-anchor': 'middle', class: 'chart-now-label'
      }, nowText));
    }

    // Interactive Crosshair
    var crossGroup = el('g', { style: 'display:none; pointer-events:none;' });
    var crossLine = el('line', {
      x1: 0, y1: margin.top, x2: 0, y2: margin.top + plotH,
      stroke: '#334155', 'stroke-width': '1', 'stroke-dasharray': '3 2'
    });
    var crossDot = el('circle', {
      cx: 0, cy: 0, r: '4.5', fill: '#0b1f3a', stroke: '#ffffff', 'stroke-width': '2'
    });
    crossGroup.appendChild(crossLine);
    crossGroup.appendChild(crossDot);
    svg.appendChild(crossGroup);

    var tooltip = document.createElement('div');
    tooltip.className = 'chart-tooltip';
    tooltip.style.display = 'none';

    var overlay = el('rect', {
      x: margin.left, y: margin.top, width: plotW, height: plotH,
      fill: 'transparent', style: 'cursor:crosshair'
    });

    var dayIdxBase = TE.dateToDayIndex(dateStr) * 1440;

    function handleMove(clientX) {
      var rect = svg.getBoundingClientRect();
      if (!rect.width) return;
      var svgX = ((clientX - rect.left) / rect.width) * W;
      var clampedX = Math.max(margin.left, Math.min(margin.left + plotW, svgX));
      var minFloat = ((clampedX - margin.left) / plotW) * 1440;
      var minSnap = Math.round(minFloat / 5) * 5;
      var res = TE.interpolateAt(portIndex, dayIdxBase + minSnap);

      var cx = xScale(minSnap);
      var cy = yScale(res.height);
      crossGroup.style.display = 'block';
      crossLine.setAttribute('x1', cx);
      crossLine.setAttribute('x2', cx);
      crossDot.setAttribute('cx', cx);
      crossDot.setAttribute('cy', cy);

      var signRate = res.rateMph >= 0 ? '+' : '';
      tooltip.innerHTML =
        '<div class="tt-time">' + TE.minutesToTime(minSnap) + ' <span class="tt-phase">' + res.phase + '</span></div>' +
        '<div class="tt-val">Altura: <strong>' + res.height.toFixed(2) + ' m</strong></div>' +
        '<div class="tt-rate">Variação: ' + signRate + res.rateMph.toFixed(2) + ' m/h</div>';
      tooltip.style.display = 'block';

      var pctX = (cx / W) * 100;
      tooltip.style.left = (pctX > 72 ? pctX - 22 : pctX + 2) + '%';
      tooltip.style.top = '16px';
    }

    overlay.addEventListener('mousemove', function (ev) {
      handleMove(ev.clientX);
    });
    overlay.addEventListener('mouseleave', function () {
      crossGroup.style.display = 'none';
      tooltip.style.display = 'none';
    });
    overlay.addEventListener('touchmove', function (ev) {
      if (ev.touches && ev.touches[0]) {
        handleMove(ev.touches[0].clientX);
      }
    }, { passive: true });

    svg.appendChild(overlay);
    wrapper.appendChild(svg);
    wrapper.appendChild(tooltip);
    containerEl.appendChild(wrapper);
  }

  function renderComparisonChart(containerEl, portIndicesMap, dateStr) {
    if (!containerEl) return;
    var TE = TideEngine || globalThis.TideEngine;
    var portIds = Object.keys(portIndicesMap);
    var colors = {
      areia_branca: '#0284c7',
      natal: '#0d9488',
      recife: '#d97706'
    };

    containerEl.innerHTML = '';
    var allHeights = [];
    var curves = {};

    for (var i = 0; i < portIds.length; i++) {
      var pid = portIds[i];
      var c = TE.getDayCurve(portIndicesMap[pid], dateStr, 10);
      curves[pid] = c;
      for (var j = 0; j < c.length; j++) {
        allHeights.push(c[j].height);
      }
    }

    var bounds = computeYBounds(allHeights, null, null);
    var W = 960;
    var H = 310;
    var margin = { top: 22, right: 24, bottom: 34, left: 52 };
    var plotW = W - margin.left - margin.right;
    var plotH = H - margin.top - margin.bottom;

    function xScale(min) { return margin.left + (min / 1440) * plotW; }
    function yScale(val) { return margin.top + ((bounds.yMax - val) / (bounds.yMax - bounds.yMin)) * plotH; }

    var wrapper = document.createElement('div');
    wrapper.className = 'chart-svg-wrap';
    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'tide-svg' });

    svg.appendChild(el('rect', {
      x: margin.left, y: margin.top, width: plotW, height: plotH,
      fill: '#ffffff', stroke: '#cbd5e1', 'stroke-width': '1'
    }));

    var yStep = 0.5;
    for (var yv = Math.ceil(bounds.yMin / yStep) * yStep; yv <= bounds.yMax + 1e-6; yv += yStep) {
      var yy = yScale(yv);
      if (yy < margin.top - 2 || yy > margin.top + plotH + 2) continue;
      svg.appendChild(el('line', {
        x1: margin.left, y1: yy, x2: margin.left + plotW, y2: yy,
        stroke: '#e2e8f0', 'stroke-width': '1'
      }));
      svg.appendChild(el('text', {
        x: margin.left - 8, y: yy + 4, 'text-anchor': 'end', class: 'chart-axis-text'
      }, yv.toFixed(1) + ' m'));
    }

    for (var hr = 0; hr <= 24; hr += 2) {
      var xm = xScale(hr * 60);
      svg.appendChild(el('line', {
        x1: xm, y1: margin.top, x2: xm, y2: margin.top + plotH,
        stroke: '#f1f5f9', 'stroke-width': '1'
      }));
      svg.appendChild(el('text', {
        x: xm, y: margin.top + plotH + 18, 'text-anchor': 'middle', class: 'chart-axis-text'
      }, (hr < 10 ? '0' + hr : hr) + ':00'));
    }

    for (var p = 0; p < portIds.length; p++) {
      var id = portIds[p];
      var crv = curves[id];
      var pts = crv.map(function (pt) {
        return xScale(pt.min).toFixed(1) + ',' + yScale(pt.height).toFixed(1);
      });
      svg.appendChild(el('path', {
        d: 'M ' + pts.join(' L '),
        fill: 'none',
        stroke: colors[id] || '#334155',
        'stroke-width': '2.4'
      }));
    }

    var crossLine = el('line', {
      x1: 0, y1: margin.top, x2: 0, y2: margin.top + plotH,
      stroke: '#334155', 'stroke-width': '1', 'stroke-dasharray': '3 2', style: 'display:none'
    });
    svg.appendChild(crossLine);

    var tooltip = document.createElement('div');
    tooltip.className = 'chart-tooltip';
    tooltip.style.display = 'none';

    var overlay = el('rect', {
      x: margin.left, y: margin.top, width: plotW, height: plotH,
      fill: 'transparent', style: 'cursor:crosshair'
    });

    var dayBase = TE.dateToDayIndex(dateStr) * 1440;
    overlay.addEventListener('mousemove', function (ev) {
      var rect = svg.getBoundingClientRect();
      if (!rect.width) return;
      var svgX = ((ev.clientX - rect.left) / rect.width) * W;
      var clampedX = Math.max(margin.left, Math.min(margin.left + plotW, svgX));
      var minSnap = Math.round((((clampedX - margin.left) / plotW) * 1440) / 10) * 10;

      crossLine.style.display = 'block';
      crossLine.setAttribute('x1', xScale(minSnap));
      crossLine.setAttribute('x2', xScale(minSnap));

      var html = '<div class="tt-time">' + TE.minutesToTime(minSnap) + '</div>';
      for (var k = 0; k < portIds.length; k++) {
        var pid = portIds[k];
        var pIdx = portIndicesMap[pid];
        var val = TE.interpolateAt(pIdx, dayBase + minSnap);
        html += '<div class="tt-val" style="color:' + (colors[pid] || '#0f172a') + '">' +
          pIdx.port.shortName + ': <strong>' + val.height.toFixed(2) + ' m</strong></div>';
      }
      tooltip.innerHTML = html;
      tooltip.style.display = 'block';
      var pctX = (xScale(minSnap) / W) * 100;
      tooltip.style.left = (pctX > 70 ? pctX - 24 : pctX + 2) + '%';
      tooltip.style.top = '12px';
    });
    overlay.addEventListener('mouseleave', function () {
      crossLine.style.display = 'none';
      tooltip.style.display = 'none';
    });

    svg.appendChild(overlay);
    wrapper.appendChild(svg);
    wrapper.appendChild(tooltip);
    containerEl.appendChild(wrapper);
  }

  function renderTimeSeriesChart(containerEl, records, activeSeries) {
    if (!containerEl) return;
    var TE = TideEngine || globalThis.TideEngine;
    containerEl.innerHTML = '';
    if (!records || !records.length) {
      containerEl.innerHTML = '<div class="empty-state">Sem dados no período selecionado.</div>';
      return;
    }

    var cfg = activeSeries || { hs: true, tp: false, wind: true, tideRange: false };
    var W = 960;
    var H = 300;
    var margin = { top: 22, right: 54, bottom: 36, left: 52 };
    var plotW = W - margin.left - margin.right;
    var plotH = H - margin.top - margin.bottom;

    var leftMax = 0.5;
    var rightMax = 10;
    for (var i = 0; i < records.length; i++) {
      var md = records[i].meteoDay;
      var td = records[i].tideDay;
      if (cfg.hs && md && md.hsMax != null && md.hsMax > leftMax) leftMax = md.hsMax;
      if (cfg.tideRange && td && td.range != null && td.range > leftMax) leftMax = td.range;
      if (cfg.wind && md && md.windMax != null && md.windMax > rightMax) rightMax = md.windMax;
      if (cfg.tp && md && md.tpMean != null && md.tpMean > rightMax) rightMax = md.tpMean;
    }
    leftMax = Math.ceil((leftMax * 1.15) * 2) / 2;
    rightMax = Math.ceil((rightMax * 1.15) / 5) * 5;

    function xScale(idx) {
      if (records.length <= 1) return margin.left + plotW / 2;
      return margin.left + (idx / (records.length - 1)) * plotW;
    }
    function yLeft(val) { return margin.top + ((leftMax - val) / leftMax) * plotH; }
    function yRight(val) { return margin.top + ((rightMax - val) / rightMax) * plotH; }

    var wrapper = document.createElement('div');
    wrapper.className = 'chart-svg-wrap';
    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'tide-svg' });

    svg.appendChild(el('rect', {
      x: margin.left, y: margin.top, width: plotW, height: plotH,
      fill: '#ffffff', stroke: '#cbd5e1', 'stroke-width': '1'
    }));

    // Y gridlines (5 steps)
    for (var g = 0; g <= 4; g++) {
      var frac = g / 4;
      var yy = margin.top + frac * plotH;
      svg.appendChild(el('line', {
        x1: margin.left, y1: yy, x2: margin.left + plotW, y2: yy,
        stroke: '#e2e8f0', 'stroke-width': '1'
      }));
      svg.appendChild(el('text', {
        x: margin.left - 8, y: yy + 4, 'text-anchor': 'end', class: 'chart-axis-text'
      }, ((1 - frac) * leftMax).toFixed(1) + 'm'));
      if (cfg.wind || cfg.tp) {
        svg.appendChild(el('text', {
          x: margin.left + plotW + 8, y: yy + 4, 'text-anchor': 'start', class: 'chart-axis-text'
        }, Math.round((1 - frac) * rightMax)));
      }
    }

    // X ticks (~6 labels)
    var tickCount = Math.min(7, records.length);
    for (var tk = 0; tk < tickCount; tk++) {
      var idx = tickCount === 1 ? 0 : Math.round((tk / (tickCount - 1)) * (records.length - 1));
      var tx = xScale(idx);
      svg.appendChild(el('text', {
        x: tx, y: margin.top + plotH + 18, 'text-anchor': 'middle', class: 'chart-axis-text'
      }, TE.formatDateBr(records[idx].date).slice(0, 5)));
    }

    function drawLine(getter, yFn, color, width, dash) {
      var segs = [];
      var cur = [];
      for (var k = 0; k < records.length; k++) {
        var v = getter(records[k]);
        if (typeof v === 'number' && !isNaN(v)) {
          cur.push(xScale(k).toFixed(1) + ',' + yFn(v).toFixed(1));
        } else if (cur.length) {
          segs.push(cur);
          cur = [];
        }
      }
      if (cur.length) segs.push(cur);
      for (var s = 0; s < segs.length; s++) {
        var attrs = { d: 'M ' + segs[s].join(' L '), fill: 'none', stroke: color, 'stroke-width': String(width) };
        if (dash) attrs['stroke-dasharray'] = dash;
        svg.appendChild(el('path', attrs));
      }
    }

    if (cfg.tideRange) drawLine(function (r) { return r.tideDay ? r.tideDay.range : null; }, yLeft, '#0d9488', 1.6, '4 3');
    if (cfg.wind) drawLine(function (r) { return r.meteoDay ? r.meteoDay.windMax : null; }, yRight, '#f59e0b', 1.8);
    if (cfg.tp) drawLine(function (r) { return r.meteoDay ? r.meteoDay.tpMean : null; }, yRight, '#7c3aed', 1.8, '3 2');
    if (cfg.hs) drawLine(function (r) { return r.meteoDay ? r.meteoDay.hsMax : null; }, yLeft, '#0284c7', 2.4);

    var crossLine = el('line', {
      x1: 0, y1: margin.top, x2: 0, y2: margin.top + plotH,
      stroke: '#334155', 'stroke-width': '1', 'stroke-dasharray': '3 2', style: 'display:none'
    });
    svg.appendChild(crossLine);

    var tooltip = document.createElement('div');
    tooltip.className = 'chart-tooltip';
    tooltip.style.display = 'none';

    var overlay = el('rect', {
      x: margin.left, y: margin.top, width: plotW, height: plotH,
      fill: 'transparent', style: 'cursor:crosshair'
    });

    overlay.addEventListener('mousemove', function (ev) {
      var rect = svg.getBoundingClientRect();
      if (!rect.width) return;
      var svgX = ((ev.clientX - rect.left) / rect.width) * W;
      var clamped = Math.max(margin.left, Math.min(margin.left + plotW, svgX));
      var rIdx = records.length <= 1 ? 0 : Math.round(((clamped - margin.left) / plotW) * (records.length - 1));
      var rec = records[rIdx];
      var cx = xScale(rIdx);
      crossLine.style.display = 'block';
      crossLine.setAttribute('x1', cx);
      crossLine.setAttribute('x2', cx);

      var md = rec.meteoDay || {};
      var td = rec.tideDay || {};
      tooltip.innerHTML =
        '<div class="tt-time">' + TE.formatDateBr(rec.date) + '</div>' +
        '<div class="tt-val" style="color:#38bdf8">Hs Máx: <strong>' + (md.hsMax != null ? md.hsMax.toFixed(2) + ' m' : '—') + '</strong></div>' +
        '<div class="tt-val" style="color:#c4b5fd">Tp Méd: <strong>' + (md.tpMean != null ? md.tpMean.toFixed(1) + ' s' : '—') + '</strong></div>' +
        '<div class="tt-val" style="color:#fcd34d">Vento Máx: <strong>' + (md.windMax != null ? md.windMax.toFixed(1) + ' km/h' : '—') + '</strong></div>' +
        '<div class="tt-val" style="color:#5eead4">Amp. Maré: <strong>' + (td.range != null ? td.range.toFixed(2) + ' m' : '—') + '</strong></div>';
      tooltip.style.display = 'block';
      var pctX = (cx / W) * 100;
      tooltip.style.left = (pctX > 70 ? pctX - 24 : pctX + 2) + '%';
      tooltip.style.top = '12px';
    });
    overlay.addEventListener('mouseleave', function () {
      crossLine.style.display = 'none';
      tooltip.style.display = 'none';
    });

    svg.appendChild(overlay);
    wrapper.appendChild(svg);
    wrapper.appendChild(tooltip);
    containerEl.appendChild(wrapper);
  }

  function renderPolarRoseChart(containerEl, roseData) {
    if (!containerEl) return;
    containerEl.innerHTML = '';
    if (!roseData || !roseData.totalSamples) {
      containerEl.innerHTML = '<div class="empty-state">Sem registros direcionais no período.</div>';
      return;
    }

    var size = 320;
    var cx = size / 2;
    var cy = size / 2;
    var maxR = 116;
    var maxPct = Math.max(10, Math.ceil(roseData.maxSectorPct / 10) * 10);

    var wrapper = document.createElement('div');
    wrapper.className = 'rose-wrap';
    var svg = el('svg', { viewBox: '0 0 ' + size + ' ' + size, class: 'rose-svg' });

    // Concentric rings
    var rings = 4;
    for (var r = 1; r <= rings; r++) {
      var rad = (r / rings) * maxR;
      svg.appendChild(el('circle', {
        cx: cx, cy: cy, r: rad, fill: 'none', stroke: '#e2e8f0', 'stroke-width': '1'
      }));
      svg.appendChild(el('text', {
        x: cx + 3, y: cy - rad + 10, class: 'chart-axis-text'
      }, Math.round((r / rings) * maxPct) + '%'));
    }

    // 8 radial axes + N/E/S/W labels
    var cardinals = ['N', 'NE', 'E', 'SE', 'S', 'SW', 'W', 'NW'];
    for (var a = 0; a < 8; a++) {
      var ang = (a * 45 - 90) * (Math.PI / 180);
      svg.appendChild(el('line', {
        x1: cx, y1: cy, x2: cx + Math.cos(ang) * maxR, y2: cy + Math.sin(ang) * maxR,
        stroke: '#f1f5f9', 'stroke-width': '1'
      }));
      var lx = cx + Math.cos(ang) * (maxR + 16);
      var ly = cy + Math.sin(ang) * (maxR + 16) + 4;
      svg.appendChild(el('text', {
        x: lx, y: ly, 'text-anchor': 'middle', class: 'chart-axis-text',
        style: 'font-weight:700;fill:#334155'
      }, cardinals[a]));
    }

    // Stacked petals for 16 sectors
    var halfAngle = (22.5 * 0.42) * (Math.PI / 180);
    for (var s = 0; s < roseData.sectors.length; s++) {
      var sec = roseData.sectors[s];
      if (sec.totalPct <= 0) continue;
      var centerAng = (s * 22.5 - 90) * (Math.PI / 180);
      var a0 = centerAng - halfAngle;
      var a1 = centerAng + halfAngle;
      var cumPct = 0;

      for (var b = 0; b < sec.binsPct.length; b++) {
        var bp = sec.binsPct[b];
        if (bp <= 0) continue;
        var r0 = (cumPct / maxPct) * maxR;
        var r1 = ((cumPct + bp) / maxPct) * maxR;
        cumPct += bp;

        var x00 = cx + Math.cos(a0) * r0;
        var y00 = cy + Math.sin(a0) * r0;
        var x10 = cx + Math.cos(a0) * r1;
        var y10 = cy + Math.sin(a0) * r1;
        var x11 = cx + Math.cos(a1) * r1;
        var y11 = cy + Math.sin(a1) * r1;
        var x01 = cx + Math.cos(a1) * r0;
        var y01 = cy + Math.sin(a1) * r0;

        var dPath = 'M ' + x00.toFixed(1) + ',' + y00.toFixed(1) +
          ' L ' + x10.toFixed(1) + ',' + y10.toFixed(1) +
          ' A ' + r1.toFixed(1) + ',' + r1.toFixed(1) + ' 0 0,1 ' + x11.toFixed(1) + ',' + y11.toFixed(1) +
          ' L ' + x01.toFixed(1) + ',' + y01.toFixed(1) +
          (r0 > 0.5 ? (' A ' + r0.toFixed(1) + ',' + r0.toFixed(1) + ' 0 0,0 ' + x00.toFixed(1) + ',' + y00.toFixed(1)) : '') +
          ' Z';

        var petal = el('path', {
          d: dPath,
          fill: roseData.binsMeta[b].color,
          stroke: '#ffffff',
          'stroke-width': '0.6',
          opacity: '0.92'
        });
        petal.appendChild(el('title', {}, sec.dir + ' • ' + roseData.binsMeta[b].label + ': ' + bp.toFixed(1) + '% (Total setor: ' + sec.totalPct.toFixed(1) + '%)'));
        svg.appendChild(petal);
      }
    }

    wrapper.appendChild(svg);

    var leg = document.createElement('div');
    leg.className = 'rose-legend';
    leg.innerHTML = roseData.binsMeta.map(function (bm) {
      return '<span><i class="dot" style="background:' + bm.color + '"></i> ' + bm.label + '</span>';
    }).join('');
    wrapper.appendChild(leg);
    containerEl.appendChild(wrapper);
  }

  function renderOperabilityChart(containerEl, byMonth) {
    if (!containerEl) return;
    containerEl.innerHTML = '';
    if (!byMonth || !byMonth.length) {
      containerEl.innerHTML = '<div class="empty-state">Sem dados suficientes para operabilidade.</div>';
      return;
    }

    var W = 920;
    var H = 240;
    var margin = { top: 20, right: 20, bottom: 34, left: 46 };
    var plotW = W - margin.left - margin.right;
    var plotH = H - margin.top - margin.bottom;

    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'tide-svg' });
    svg.appendChild(el('rect', {
      x: margin.left, y: margin.top, width: plotW, height: plotH,
      fill: '#ffffff', stroke: '#cbd5e1', 'stroke-width': '1'
    }));

    for (var p = 0; p <= 100; p += 25) {
      var yy = margin.top + ((100 - p) / 100) * plotH;
      svg.appendChild(el('line', {
        x1: margin.left, y1: yy, x2: margin.left + plotW, y2: yy,
        stroke: '#e2e8f0', 'stroke-width': '1'
      }));
      svg.appendChild(el('text', {
        x: margin.left - 8, y: yy + 4, 'text-anchor': 'end', class: 'chart-axis-text'
      }, p + '%'));
    }

    var slotW = plotW / byMonth.length;
    var barW = Math.min(48, slotW * 0.62);

    for (var i = 0; i < byMonth.length; i++) {
      var m = byMonth[i];
      var bx = margin.left + i * slotW + (slotW - barW) / 2;
      var opH = (m.operabilityPct / 100) * plotH;
      var dtH = plotH - opH;

      // Downtime (top part)
      var dtRect = el('rect', {
        x: bx, y: margin.top, width: barW, height: Math.max(0, dtH),
        fill: '#fecaca', stroke: '#ef4444', 'stroke-width': '0.8'
      });
      dtRect.appendChild(el('title', {}, m.monthKey + ' • Inoperabilidade: ' + m.downtimePct.toFixed(1) + '%'));
      svg.appendChild(dtRect);

      // Operable (bottom part)
      var opRect = el('rect', {
        x: bx, y: margin.top + dtH, width: barW, height: Math.max(0, opH),
        fill: '#10b981', opacity: '0.88'
      });
      opRect.appendChild(el('title', {}, m.monthKey + ' • Operável: ' + m.operabilityPct.toFixed(1) + '% (' + m.okSlots + '/' + m.totalSlots + ' janelas 3h)'));
      svg.appendChild(opRect);

      svg.appendChild(el('text', {
        x: bx + barW / 2, y: Math.max(margin.top + 12, margin.top + dtH + 13),
        'text-anchor': 'middle', class: 'chart-act-text',
        style: opH < 18 ? 'fill:#0f172a' : 'fill:#ffffff'
      }, Math.round(m.operabilityPct) + '%'));

      svg.appendChild(el('text', {
        x: bx + barW / 2, y: margin.top + plotH + 18,
        'text-anchor': 'middle', class: 'chart-axis-text'
      }, m.monthKey.slice(5) + '/' + m.monthKey.slice(2, 4)));
    }

    containerEl.appendChild(svg);
  }

  function renderExtremesMonthlyChart(containerEl, byMonth) {
    if (!containerEl) return;
    containerEl.innerHTML = '';
    if (!byMonth || !byMonth.length) {
      containerEl.innerHTML = '<div class="empty-state">Sem dados mensais no período selecionado.</div>';
      return;
    }

    var W = 860;
    var H = 225;
    var margin = { top: 22, right: 20, bottom: 38, left: 46 };
    var plotW = W - margin.left - margin.right;
    var plotH = H - margin.top - margin.bottom;

    var maxDays = 1;
    for (var i = 0; i < byMonth.length; i++) {
      if (byMonth[i].totalDays > maxDays) maxDays = byMonth[i].totalDays;
    }
    var yMax = Math.max(4, Math.ceil(maxDays / 2) * 2);

    var svg = el('svg', { viewBox: '0 0 ' + W + ' ' + H, class: 'tide-svg' });

    for (var g = 0; g <= 4; g++) {
      var val = Math.round((yMax * g) / 4);
      var gy = margin.top + plotH - (val / yMax) * plotH;
      svg.appendChild(el('line', { x1: margin.left, y1: gy, x2: margin.left + plotW, y2: gy, class: 'chart-grid' }));
      svg.appendChild(el('text', { x: margin.left - 8, y: gy + 4, 'text-anchor': 'end', class: 'chart-axis-text' }, String(val)));
    }

    var slotW = plotW / byMonth.length;
    var barW = Math.min(44, slotW * 0.62);

    for (var mIdx = 0; mIdx < byMonth.length; mIdx++) {
      var m = byMonth[mIdx];
      var bx = margin.left + mIdx * slotW + (slotW - barW) / 2;
      var curY = margin.top + plotH;

      var segs = [
        { key: 'critico', val: m.critico || 0, color: '#dc2626', label: 'Crítico' },
        { key: 'alto', val: m.alto || 0, color: '#f59e0b', label: 'Alto' },
        { key: 'moderado', val: m.moderado || 0, color: '#0284c7', label: 'Moderado' }
      ];

      for (var s = 0; s < segs.length; s++) {
        if (segs[s].val <= 0) continue;
        var sh = (segs[s].val / yMax) * plotH;
        curY -= sh;
        var rect = el('rect', {
          x: bx, y: curY, width: barW, height: Math.max(2, sh),
          rx: s === segs.length - 1 ? 3 : 0,
          fill: segs[s].color, opacity: '0.9'
        });
        rect.appendChild(el('title', {}, m.monthKey + ' • ' + segs[s].label + ': ' + segs[s].val + ' dia(s) (Total: ' + m.totalDays + ')'));
        svg.appendChild(rect);
      }

      if (m.totalDays > 0) {
        svg.appendChild(el('text', {
          x: bx + barW / 2, y: Math.max(margin.top + 10, curY - 5),
          'text-anchor': 'middle', class: 'chart-act-text', style: 'fill:#0f172a'
        }, String(m.totalDays)));
      }

      svg.appendChild(el('text', {
        x: bx + barW / 2, y: margin.top + plotH + 18,
        'text-anchor': 'middle', class: 'chart-axis-text'
      }, m.monthKey.slice(5) + '/' + m.monthKey.slice(2, 4)));
    }

    containerEl.appendChild(svg);
  }

  return {
    renderDayTideChart: renderDayTideChart,
    renderComparisonChart: renderComparisonChart,
    renderTimeSeriesChart: renderTimeSeriesChart,
    renderPolarRoseChart: renderPolarRoseChart,
    renderOperabilityChart: renderOperabilityChart,
    renderExtremesMonthlyChart: renderExtremesMonthlyChart
  };
}));
