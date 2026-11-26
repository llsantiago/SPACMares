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

    var xDawn = xScale(TE.DAYLIGHT_START_MIN);
    var xDusk = xScale(TE.DAYLIGHT_END_MIN);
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

    // Current time marker ("Agora")
    if (currentTimeMin !== null && currentTimeMin >= 0 && currentTimeMin <= 1440) {
      var xNow = xScale(currentTimeMin);
      svg.appendChild(el('line', {
        x1: xNow, y1: margin.top, x2: xNow, y2: margin.top + plotH,
        stroke: '#dc2626', 'stroke-width': '1.6', 'stroke-dasharray': '3 3'
      }));
      svg.appendChild(el('text', {
        x: Math.min(margin.left + plotW - 22, Math.max(margin.left + 22, xNow)),
        y: margin.top + 12,
        'text-anchor': 'middle', class: 'chart-now-label'
      }, 'Agora ' + TE.minutesToTime(currentTimeMin)));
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

  return {
    renderDayTideChart: renderDayTideChart,
    renderComparisonChart: renderComparisonChart
  };
}));
