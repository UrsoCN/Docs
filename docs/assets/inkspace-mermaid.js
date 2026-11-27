/* Render diagrams with the same palette as the reading surface, including live switches. */
(function () {
  'use strict';

  var sources = new WeakMap();
  var queue = Promise.resolve();

  var SVG_NS = 'http://www.w3.org/2000/svg';

  function getXYPalette(dark) {
    // Index 0 (pine green) & 1 (amber gold) preserve the signature 1-bar + 1-line look;
    // indices 2..4 extend cleanly for multi-line charts.
    return dark
      ? ['#9bc8a6', '#d2b477', '#e07b72', '#7fa8c4', '#b391c2']
      : ['#32664f', '#8a692d', '#b54942', '#4a6b82', '#7c5c8a'];
  }

  function parsePoints(d) {
    var pts = [];
    var re = /[ML]\s*([-\d.]+)[,\s]+([-\d.]+)/g;
    var m;
    while ((m = re.exec(d || '')) !== null) {
      pts.push({ x: parseFloat(m[1]), y: parseFloat(m[2]) });
    }
    return pts;
  }

  // Convert a polyline into a smooth Catmull-Rom cubic Bezier path without overshoot.
  function smoothPath(pts) {
    if (pts.length < 3) {
      return pts.map(function (p, i) { return (i ? 'L' : 'M') + p.x + ',' + p.y; }).join('');
    }
    var t = 0.22;
    var out = ['M' + pts[0].x.toFixed(2) + ',' + pts[0].y.toFixed(2)];
    for (var i = 0; i < pts.length - 1; i++) {
      var p0 = pts[Math.max(0, i - 1)];
      var p1 = pts[i];
      var p2 = pts[i + 1];
      var p3 = Math.min(pts.length - 1, i + 2);
      var p3p = pts[p3];
      var cp1x = p1.x + (p2.x - p0.x) * t;
      var cp1y = p1.y + (p2.y - p0.y) * t;
      var cp2x = p2.x - (p3p.x - p1.x) * t;
      var cp2y = p2.y - (p3p.y - p1.y) * t;
      out.push(
        'C' + cp1x.toFixed(2) + ',' + cp1y.toFixed(2) +
        ' ' + cp2x.toFixed(2) + ',' + cp2y.toFixed(2) +
        ' ' + p2.x.toFixed(2) + ',' + p2.y.toFixed(2)
      );
    }
    return out.join('');
  }

  function svgEl(tag, attrs) {
    var el = document.createElementNS(SVG_NS, tag);
    Object.keys(attrs).forEach(function (k) { el.setAttribute(k, attrs[k]); });
    return el;
  }

  function getSeriesIndex(el, prefix, fallback) {
    var cls = el.getAttribute('class') || '';
    var re = new RegExp(prefix + '-(\\d+)');
    var m = cls.match(re);
    return m ? parseInt(m[1], 10) : fallback;
  }

  function nextFrame() {
    return new Promise(function (resolve) {
      requestAnimationFrame(function () { resolve(); });
    });
  }

  function polishXYCharts(nodes, dark) {
    var palette = getXYPalette(dark);
    var dotFill = dark ? '#121a17' : '#eeede5';
    var haloColor = dark ? '#1d2723' : '#efeee6';
    var gridColor = dark ? 'rgba(152, 170, 154, 0.22)' : 'rgba(105, 114, 104, 0.22)';
    var axisColor = dark ? '#415247' : '#c6ccc0';
    var labelColor = dark ? '#98aa9a' : '#5e685d';
    var titleColor = dark ? '#e6eadd' : '#202e26';

    nodes.forEach(function (node, idx) {
      var svg = node.querySelector('svg[aria-roledescription="xychart"]');
      if (!svg) return;

      var bg = svg.querySelector('rect.background');
      if (bg) bg.setAttribute('fill', 'transparent');

      var title = svg.querySelector('.chart-title text');
      if (title) {
        title.setAttribute('fill', titleColor);
        title.setAttribute('font-size', '16');
        title.setAttribute('font-weight', '600');
      }

      svg.querySelectorAll('.bottom-axis .label text, .left-axis .label text').forEach(function (t) {
        t.setAttribute('fill', labelColor);
        t.setAttribute('font-size', '12.5');
      });
      svg.querySelectorAll('.bottom-axis .title text, .left-axis .title text').forEach(function (t) {
        t.setAttribute('fill', labelColor);
        t.setAttribute('font-size', '13');
      });
      svg.querySelectorAll('.bottom-axis .axis-line path, .left-axis .axis-line path, .left-axis .axisl-line path, .bottom-axis .ticks path, .left-axis .ticks path').forEach(function (p) {
        p.setAttribute('stroke', axisColor);
        p.setAttribute('stroke-width', '1.2');
      });

      // Style native legend labels and line markers cleanly.
      svg.querySelectorAll('g.legend .label text').forEach(function (t) {
        t.setAttribute('fill', titleColor);
        t.setAttribute('font-size', '12.5');
      });
      svg.querySelectorAll('g.legend .markers path').forEach(function (p) {
        p.setAttribute('stroke-width', '2.4');
        p.setAttribute('stroke-linecap', 'round');
      });

      // Add subtle dot-grid backdrop inside the plot bounds.
      var plot = svg.querySelector('g.plot');
      var xLine = svg.querySelector('.bottom-axis .axis-line path');
      var yLine = svg.querySelector('.left-axis .axis-line path, .left-axis .axisl-line path');
      if (plot && xLine && yLine) {
        var xPts = parsePoints(xLine.getAttribute('d'));
        var yPts = parsePoints(yLine.getAttribute('d'));
        if (xPts.length >= 2 && yPts.length >= 2) {
          var defs = svg.querySelector('defs') || svg.insertBefore(svgEl('defs', {}), svg.firstChild);
          var patId = 'ink-xy-dots-' + idx + '-' + (dark ? 'd' : 'l');
          var pat = svgEl('pattern', { id: patId, width: '18', height: '18', patternUnits: 'userSpaceOnUse' });
          pat.appendChild(svgEl('circle', { cx: '9', cy: '9', r: '1', fill: gridColor }));
          defs.appendChild(pat);

          var gx = Math.min(xPts[0].x, xPts[1].x);
          var gw = Math.abs(xPts[1].x - xPts[0].x);
          var gy = Math.min(yPts[0].y, yPts[1].y);
          var gh = Math.abs(yPts[1].y - yPts[0].y);
          plot.insertBefore(svgEl('rect', { x: gx, y: gy, width: gw, height: gh, fill: 'url(#' + patId + ')' }), plot.firstChild);
        }
      }

      svg.querySelectorAll('g[class*="bar-plot-"]').forEach(function (grp, barIdx) {
        var seriesColor = palette[getSeriesIndex(grp, 'bar-plot', barIdx) % palette.length];
        grp.querySelectorAll('rect').forEach(function (r) {
          r.setAttribute('rx', '6');
          r.setAttribute('ry', '6');
          r.setAttribute('fill', seriesColor);
          r.setAttribute('fill-opacity', dark ? '0.16' : '0.14');
          r.setAttribute('stroke', seriesColor);
          r.setAttribute('stroke-width', '1.6');
        });
      });

      svg.querySelectorAll('g[class*="line-plot-"]').forEach(function (grp, lineIdx) {
        var seriesColor = palette[getSeriesIndex(grp, 'line-plot', lineIdx) % palette.length];
        if (grp.classList.contains('labels')) {
          grp.querySelectorAll('text').forEach(function (t) {
            t.setAttribute('fill', seriesColor);
            t.setAttribute('font-size', '11.5');
            t.setAttribute('font-weight', '600');
            t.setAttribute('dy', '-4');
            t.style.paintOrder = 'stroke';
            t.style.stroke = haloColor;
            t.style.strokeWidth = '3.5px';
            t.style.strokeLinejoin = 'round';
          });
          return;
        }
        var path = grp.querySelector('path');
        if (!path) return;
        var pts = parsePoints(path.getAttribute('d'));
        if (!pts.length) return;
        path.setAttribute('d', smoothPath(pts));
        path.setAttribute('stroke', seriesColor);
        path.setAttribute('stroke-width', '2.2');
        path.setAttribute('stroke-linecap', 'round');
        pts.forEach(function (p) {
          grp.appendChild(svgEl('circle', {
            cx: p.x,
            cy: p.y,
            r: '3.8',
            fill: dotFill,
            stroke: seriesColor,
            'stroke-width': '2'
          }));
        });
      });

      // Expand viewBox slightly if labels reach the edge (e.g. rightmost x-axis tick or legend).
      var main = svg.querySelector('g.main');
      if (main && typeof main.getBBox === 'function') {
        var box = main.getBBox();
        var pad = 12;
        var vbX = Math.min(0, Math.floor(box.x - pad));
        var vbY = Math.min(0, Math.floor(box.y - pad));
        var vbW = Math.ceil(Math.max(700, box.x + box.width + pad) - vbX);
        var vbH = Math.ceil(Math.max(500, box.y + box.height + pad) - vbY);
        svg.setAttribute('viewBox', vbX + ' ' + vbY + ' ' + vbW + ' ' + vbH);
        svg.style.maxWidth = vbW + 'px';
      }
    });
  }

  function renderDiagrams() {
    // Mermaid shares configuration globally. Serialize renders during rapid toggles or route switches.
    queue = queue.then(async function () {
      if (!window.mermaid) return;
      await nextFrame();
      var nodes = Array.from(document.querySelectorAll('#main .mermaid')).filter(function (node) {
        return node.isConnected;
      });
      if (!nodes.length) return;
      var dark = document.documentElement.dataset.theme === 'dark';
      var xyPalette = getXYPalette(dark);
      window.mermaid.initialize({
        startOnLoad: false,
        theme: 'base',
        xyChart: {
          showLegend: true,
          legendFontSize: 12.5
        },
        themeVariables: {
          darkMode: dark,
          background: dark ? '#1d2723' : '#efeee6',
          primaryColor: dark ? '#273f35' : '#dfeadf',
          primaryTextColor: dark ? '#dfe8de' : '#263a30',
          primaryBorderColor: dark ? '#8bb89c' : '#567a64',
          secondaryColor: dark ? '#393729' : '#f0e6cb',
          tertiaryColor: dark ? '#263a3e' : '#e0e9eb',
          lineColor: dark ? '#adbdae' : '#5a7061',
          textColor: dark ? '#dfe8de' : '#263a30',
          fontFamily: 'system-ui, "Noto Sans CJK SC", sans-serif',
          fontSize: '14px',
          xyChart: {
            titleColor: dark ? '#e6eadd' : '#202e26',
            legendTextColor: dark ? '#e6eadd' : '#202e26',
            plotColorPalette: xyPalette.join(', ')
          }
        }
      });
      for (var i = 0; i < nodes.length; i++) {
        var node = nodes[i];
        if (!node.isConnected) continue;
        if (!sources.has(node)) sources.set(node, node.textContent);
        node.removeAttribute('data-processed');
        node.textContent = sources.get(node);
        try {
          await window.mermaid.run({ nodes: [node] });
        } catch (err) {
          console.error('Mermaid node rendering failed:', err);
        }
      }
      polishXYCharts(nodes, dark);
    }).catch(function (error) {
      console.error('Mermaid rendering failed:', error);
    });
  }

  window.addEventListener('inkspace:themechange', renderDiagrams);
  window.addEventListener('inkspace:mermaidready', renderDiagrams);
  window.$docsify.plugins = (window.$docsify.plugins || []).concat(function (hook) {
    hook.afterEach(function (html) {
      var template = document.createElement('template');
      template.innerHTML = html;
      template.content.querySelectorAll('pre[data-lang="mermaid"]').forEach(function (pre) {
        var diagram = document.createElement('div');
        diagram.className = 'mermaid';
        diagram.textContent = pre.textContent;
        pre.replaceWith(diagram);
      });
      return template.innerHTML;
    });
    hook.doneEach(renderDiagrams);
  });
}());
