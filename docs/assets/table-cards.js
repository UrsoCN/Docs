/* Docsify Table Cards / Grid toggle plugin for Inkspace */
(function () {
  'use strict';

  var STORAGE_KEY = 'urso-inkspace-table-mode';

  function isNarrowPortrait() {
    if (typeof window.matchMedia !== 'function') return false;
    return (
      window.matchMedia('(max-width: 768px)').matches ||
      window.matchMedia('(orientation: portrait) and (max-width: 900px)').matches
    );
  }

  function routeKey() {
    var hash = (window.location && window.location.hash) || '';
    return STORAGE_KEY + ':' + (hash.split('?')[0] || '#/');
  }

  function getSavedPreference() {
    try {
      var v = sessionStorage.getItem(routeKey()) || sessionStorage.getItem(STORAGE_KEY);
      if (v === 'cards' || v === 'grid') return v;
    } catch (_) {}
    return null;
  }

  function savePreference(mode) {
    try {
      sessionStorage.setItem(routeKey(), mode);
      sessionStorage.setItem(STORAGE_KEY, mode);
    } catch (_) {}
  }

  function getHeaders(table) {
    return Array.from(table.querySelectorAll('thead th')).map(function (th, i) {
      return (th.textContent || '').trim() || ('列 ' + (i + 1));
    });
  }

  function countValidRows(table) {
    var rows = Array.from(table.querySelectorAll('tbody tr'));
    var count = 0;
    rows.forEach(function (tr) {
      var cells = Array.from(tr.children);
      if (!cells.length) return;
      if (cells.some(function (td) { return td.colSpan > 1 || td.rowSpan > 1; })) return;
      count += 1;
    });
    return count;
  }

  function ensureCardsBuilt(table, cardsEl) {
    if (cardsEl.dataset.built === '1') return;

    var headers = getHeaders(table);
    var rows = Array.from(table.querySelectorAll('tbody tr'));
    var frag = document.createDocumentFragment();

    rows.forEach(function (tr) {
      var cells = Array.from(tr.children);
      if (!cells.length) return;
      if (cells.some(function (td) { return td.colSpan > 1 || td.rowSpan > 1; })) return;

      var card = document.createElement('div');
      card.className = 'ink-table-card';

      var titleEl = document.createElement('div');
      titleEl.className = 'ink-table-card-title';
      titleEl.innerHTML = cells[0].innerHTML;
      card.appendChild(titleEl);

      var bodyEl = document.createElement('div');
      bodyEl.className = 'ink-table-card-body';

      for (var i = 1; i < cells.length; i += 1) {
        var rowEl = document.createElement('div');
        rowEl.className = 'ink-table-row';

        var labelEl = document.createElement('div');
        labelEl.className = 'ink-table-label';
        labelEl.textContent = headers[i] || ('列 ' + (i + 1));

        var valEl = document.createElement('div');
        valEl.className = 'ink-table-val';
        valEl.innerHTML = cells[i].innerHTML;

        rowEl.appendChild(labelEl);
        rowEl.appendChild(valEl);
        bodyEl.appendChild(rowEl);
      }

      card.appendChild(bodyEl);
      frag.appendChild(card);
    });

    cardsEl.appendChild(frag);
    cardsEl.dataset.built = '1';
  }

  function enhanceTables() {
    var section = document.querySelector('.markdown-section');
    if (!section) return;

    var pref = getSavedPreference();
    var defaultMode = pref || (isNarrowPortrait() ? 'cards' : 'grid');

    Array.from(section.querySelectorAll('table')).forEach(function (table) {
      if (table.closest('.ink-table-wrap')) return;
      if (table.dataset.tableMode === 'grid-only') return;
      if (table.querySelector('[colspan], [rowspan]')) return;

      var colCount = table.querySelectorAll('thead th').length;
      if (colCount < 2) return;

      var rowCount = countValidRows(table);
      if (!rowCount) return;

      var wrap = document.createElement('div');
      wrap.className = 'ink-table-wrap';
      wrap.dataset.mode = defaultMode;

      var toolbar = document.createElement('div');
      toolbar.className = 'ink-table-toolbar';

      var seg = document.createElement('div');
      seg.className = 'ink-table-seg';
      seg.setAttribute('role', 'group');
      seg.setAttribute('aria-label', '表格视图切换');

      var btnCards = document.createElement('button');
      btnCards.type = 'button';
      btnCards.textContent = 'Cards';

      var btnGrid = document.createElement('button');
      btnGrid.type = 'button';
      btnGrid.textContent = 'Grid';

      var cardsEl = document.createElement('div');
      cardsEl.className = 'ink-table-cards';
      cardsEl.dataset.built = '0';

      function setMode(mode, persist) {
        if (mode === 'cards') {
          ensureCardsBuilt(table, cardsEl);
        }
        wrap.dataset.mode = mode;
        btnCards.setAttribute('aria-pressed', String(mode === 'cards'));
        btnGrid.setAttribute('aria-pressed', String(mode === 'grid'));
        if (persist) savePreference(mode);
      }

      btnCards.addEventListener('click', function () { setMode('cards', true); });
      btnGrid.addEventListener('click', function () { setMode('grid', true); });

      var meta = document.createElement('span');
      meta.className = 'ink-table-meta';
      meta.textContent = rowCount + ' rows';

      seg.appendChild(btnCards);
      seg.appendChild(btnGrid);
      toolbar.appendChild(seg);
      toolbar.appendChild(meta);

      var gridEl = document.createElement('div');
      gridEl.className = 'ink-table-grid';

      table.parentNode.insertBefore(wrap, table);
      gridEl.appendChild(table);
      wrap.appendChild(toolbar);
      wrap.appendChild(cardsEl);
      wrap.appendChild(gridEl);

      setMode(defaultMode, false);
    });
  }

  window.$docsify = window.$docsify || {};
  window.$docsify.plugins = [].concat(window.$docsify.plugins || [], function (hook) {
    hook.doneEach(function () {
      enhanceTables();
    });
  });

  window.InkspaceTableCards = { enhance: enhanceTables };
}());
