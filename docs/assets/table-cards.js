/* Docsify Table Cards / Grid toggle plugin for Inkspace (lazy card construction) */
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

  function getSavedPreference() {
    try {
      var v = sessionStorage.getItem(STORAGE_KEY);
      if (v === 'cards' || v === 'grid') return v;
    } catch (_) {}
    return null;
  }

  function savePreference(mode) {
    try {
      sessionStorage.setItem(STORAGE_KEY, mode);
    } catch (_) {}
  }

  function countValidRows(table) {
    var rows = table.querySelectorAll('tbody tr');
    var count = 0;
    for (var r = 0; r < rows.length; r += 1) {
      var tr = rows[r];
      var cells = tr.children;
      if (!cells || !cells.length) continue;
      var hasSpan = false;
      for (var c = 0; c < cells.length; c += 1) {
        if (cells[c].colSpan > 1 || cells[c].rowSpan > 1) {
          hasSpan = true;
          break;
        }
      }
      if (!hasSpan) count += 1;
    }
    return count;
  }

  function populateCardsView(table, cardsEl) {
    if (cardsEl.dataset.built === '1') return cardsEl.childElementCount;

    var ths = table.querySelectorAll('thead th');
    var headers = new Array(ths.length);
    for (var h = 0; h < ths.length; h += 1) {
      headers[h] = (ths[h].textContent || '').trim() || ('列 ' + (h + 1));
    }

    var rows = table.querySelectorAll('tbody tr');
    var frag = document.createDocumentFragment();
    var builtCount = 0;

    for (var r = 0; r < rows.length; r += 1) {
      var tr = rows[r];
      var cells = tr.children;
      if (!cells || !cells.length) continue;

      var hasSpan = false;
      for (var c = 0; c < cells.length; c += 1) {
        if (cells[c].colSpan > 1 || cells[c].rowSpan > 1) {
          hasSpan = true;
          break;
        }
      }
      if (hasSpan) continue;

      var card = document.createElement('div');
      card.className = 'ink-table-card';

      var titleEl = document.createElement('div');
      titleEl.className = 'ink-table-card-title';
      titleEl.innerHTML = cells[0].innerHTML;
      card.appendChild(titleEl);

      if (cells.length > 1) {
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
      }

      frag.appendChild(card);
      builtCount += 1;
    }

    cardsEl.appendChild(frag);
    cardsEl.dataset.built = '1';
    return builtCount;
  }

  function enhanceTables() {
    var section = document.querySelector('.markdown-section');
    if (!section) return;

    var pref = getSavedPreference();
    var defaultMode = pref || (isNarrowPortrait() ? 'cards' : 'grid');

    var tables = section.querySelectorAll('table');
    for (var t = 0; t < tables.length; t += 1) {
      var table = tables[t];
      if (table.closest('.ink-table-wrap')) continue;
      if (table.dataset.tableMode === 'grid-only') continue;
      if (table.querySelector('[colspan], [rowspan]')) continue;

      var colCount = table.querySelectorAll('thead th').length;
      if (colCount < 2) continue;

      var rowCount = countValidRows(table);
      if (!rowCount) continue;

      var wrap = document.createElement('div');
      wrap.className = 'ink-table-wrap';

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

      var gridEl = document.createElement('div');
      gridEl.className = 'ink-table-grid';

      (function (tbl, cardsContainer, wrapEl, bCards, bGrid) {
        function setMode(mode, persist) {
          if (mode === 'cards' && cardsContainer.dataset.built !== '1') {
            populateCardsView(tbl, cardsContainer);
          }
          wrapEl.dataset.mode = mode;
          bCards.setAttribute('aria-pressed', String(mode === 'cards'));
          bGrid.setAttribute('aria-pressed', String(mode === 'grid'));
          if (persist) savePreference(mode);
        }

        bCards.addEventListener('click', function () { setMode('cards', true); });
        bGrid.addEventListener('click', function () { setMode('grid', true); });

        table.parentNode.insertBefore(wrapEl, tbl);
        gridEl.appendChild(tbl);
        wrapEl.appendChild(toolbar);
        wrapEl.appendChild(cardsContainer);
        wrapEl.appendChild(gridEl);

        setMode(defaultMode, false);
      })(table, cardsEl, wrap, btnCards, btnGrid);

      var meta = document.createElement('span');
      meta.className = 'ink-table-meta';
      meta.textContent = rowCount + ' rows';

      seg.appendChild(btnCards);
      seg.appendChild(btnGrid);
      toolbar.appendChild(seg);
      toolbar.appendChild(meta);
    }
  }

  window.$docsify = window.$docsify || {};
  window.$docsify.plugins = [].concat(window.$docsify.plugins || [], function (hook) {
    hook.doneEach(function () {
      enhanceTables();
    });
  });

  window.InkspaceTableCards = { enhance: enhanceTables };
}());
