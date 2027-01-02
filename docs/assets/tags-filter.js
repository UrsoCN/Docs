/* Interactive multi-tag filter view for Docsify (#/tags?tag=...) */
(function () {
  'use strict';

  var NAMESPACE_META = [
    { key: 'type', label: '类型', code: 'type/' },
    { key: 'lang', label: '语言', code: 'lang/' },
    { key: 'topic', label: '主题', code: 'topic/' },
    { key: 'status', label: '状态', code: 'status/' },
  ];

  var cachedIndexPromise = null;

  function fetchTagsIndex() {
    if (!cachedIndexPromise) {
      var url = new URL('assets/tags-index.json', window.location.href).href;
      cachedIndexPromise = fetch(url).then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      }).catch(function (err) {
        cachedIndexPromise = null;
        throw err;
      });
    }
    return cachedIndexPromise;
  }

  function parseHashState() {
    var hash = window.location.hash || '';
    var qIdx = hash.indexOf('?');
    var tags = [];
    var sortBy = 'modified';
    if (qIdx === -1) return { tags: tags, sortBy: sortBy };

    var query = hash.slice(qIdx + 1);
    var params = new URLSearchParams(query);
    var rawTagParams = params.getAll('tag');
    var seen = Object.create(null);

    rawTagParams.forEach(function (val) {
      val.split(',').forEach(function (part) {
        var cleaned = part.trim().replace(/^#+/, '');
        if (cleaned && !seen[cleaned]) {
          seen[cleaned] = true;
          tags.push(cleaned);
        }
      });
    });

    if (params.get('sort') === 'created') {
      sortBy = 'created';
    }
    return { tags: tags, sortBy: sortBy };
  }

  function syncHashState(tags, sortBy) {
    var parts = [];
    if (tags.length) {
      parts.push('tag=' + tags.map(encodeURIComponent).join(','));
    }
    if (sortBy === 'created') {
      parts.push('sort=created');
    }
    var nextHash = '#/tags' + (parts.length ? '?' + parts.join('&') : '');
    if (window.location.hash !== nextHash) {
      try {
        window.history.replaceState(null, '', nextHash);
      } catch (_) {
        window.location.hash = nextHash;
      }
    }
  }

  function encodeNoteHref(relPath) {
    var withoutMd = String(relPath || '').replace(/\.md$/i, '');
    return '#/' + withoutMd.split('/').map(encodeURIComponent).join('/');
  }

  function splitTag(tag) {
    var idx = tag.indexOf('/');
    if (idx === -1) return { ns: 'other', name: tag };
    return { ns: tag.slice(0, idx), name: tag.slice(idx + 1) };
  }

  function buildNamespaceGroups(notes) {
    var totals = Object.create(null);
    notes.forEach(function (note) {
      (note.tags || []).forEach(function (tag) {
        totals[tag] = (totals[tag] || 0) + 1;
      });
    });

    var byNs = Object.create(null);
    Object.keys(totals).forEach(function (tag) {
      var parts = splitTag(tag);
      if (!byNs[parts.ns]) byNs[parts.ns] = [];
      byNs[parts.ns].push({ tag: tag, name: parts.name, total: totals[tag] });
    });

    Object.keys(byNs).forEach(function (ns) {
      byNs[ns].sort(function (a, b) {
        if (b.total !== a.total) return b.total - a.total;
        return a.name.localeCompare(b.name, 'en');
      });
    });

    var groups = [];
    var known = Object.create(null);
    NAMESPACE_META.forEach(function (meta) {
      known[meta.key] = true;
      if (byNs[meta.key] && byNs[meta.key].length) {
        groups.push({ key: meta.key, label: meta.label, code: meta.code, items: byNs[meta.key] });
      }
    });
    Object.keys(byNs).sort().forEach(function (ns) {
      if (!known[ns] && byNs[ns].length) {
        groups.push({ key: ns, label: '其他', code: ns === 'other' ? '' : ns + '/', items: byNs[ns] });
      }
    });
    return groups;
  }

  function sortNotes(notes, sortBy) {
    return notes.slice().sort(function (a, b) {
      var aPrimary = sortBy === 'created' ? (a.created || a.modified || '') : (a.modified || a.created || '');
      var bPrimary = sortBy === 'created' ? (b.created || b.modified || '') : (b.modified || b.created || '');
      if (aPrimary !== bPrimary) return bPrimary.localeCompare(aPrimary);
      var aSecondary = sortBy === 'created' ? (a.modified || '') : (a.created || '');
      var bSecondary = sortBy === 'created' ? (b.modified || '') : (b.created || '');
      if (aSecondary !== bSecondary) return bSecondary.localeCompare(aSecondary);
      return a.title.localeCompare(b.title, 'zh-Hans-CN');
    });
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined) node.textContent = text;
    return node;
  }

  function renderTagsApp(container, data) {
    var notes = Array.isArray(data && data.notes) ? data.notes : [];
    var groups = buildNamespaceGroups(notes);
    var state = parseHashState();

    function toggleTag(tag) {
      var idx = state.tags.indexOf(tag);
      if (idx === -1) {
        state.tags.push(tag);
      } else {
        state.tags.splice(idx, 1);
      }
      syncHashState(state.tags, state.sortBy);
      render();
    }

    function clearTags() {
      if (!state.tags.length) return;
      state.tags = [];
      syncHashState(state.tags, state.sortBy);
      render();
    }

    function setSort(nextSort) {
      if (state.sortBy === nextSort) return;
      state.sortBy = nextSort;
      syncHashState(state.tags, state.sortBy);
      render();
    }

    function render() {
      var selectedSet = Object.create(null);
      state.tags.forEach(function (t) { selectedSet[t] = true; });

      var matched = notes.filter(function (note) {
        if (!state.tags.length) return true;
        var noteTags = note.tags || [];
        for (var i = 0; i < state.tags.length; i += 1) {
          if (noteTags.indexOf(state.tags[i]) === -1) return false;
        }
        return true;
      });

      var coCounts = Object.create(null);
      matched.forEach(function (note) {
        (note.tags || []).forEach(function (t) {
          coCounts[t] = (coCounts[t] || 0) + 1;
        });
      });

      var sortedMatched = sortNotes(matched, state.sortBy);

      var frag = document.createDocumentFragment();

      // 1. Tag groups panel (only show tags that appear in the current match set or are active)
      var panel = el('section', 'ink-tags-panel');
      panel.setAttribute('aria-label', '按标签筛选');
      var visibleGroupCount = 0;

      groups.forEach(function (group) {
        var visibleItems = [];
        group.items.forEach(function (item) {
          var isActive = Boolean(selectedSet[item.tag]);
          var count = state.tags.length ? (coCounts[item.tag] || 0) : item.total;
          if (isActive || count > 0) {
            visibleItems.push({ item: item, isActive: isActive, count: count });
          }
        });
        if (!visibleItems.length) return;

        var row = el('div', 'ink-tags-group');
        var heading = el('div', 'ink-tags-group-label');
        heading.appendChild(el('span', 'ink-tags-group-title', group.label));
        if (group.code) {
          heading.appendChild(el('span', 'ink-tags-group-code', group.code));
        }
        row.appendChild(heading);

        var list = el('div', 'ink-tags-pills');
        visibleItems.forEach(function (entry) {
          var btn = el('button', 'ink-tag-pill');
          btn.type = 'button';
          btn.title = '#' + entry.item.tag;
          btn.setAttribute('aria-pressed', String(entry.isActive));
          if (entry.isActive) btn.classList.add('is-active');

          btn.appendChild(el('span', 'ink-tag-pill-name', entry.item.name));
          btn.appendChild(el('span', 'ink-tag-pill-count', String(entry.count)));
          btn.addEventListener('click', function () { toggleTag(entry.item.tag); });
          list.appendChild(btn);
        });

        row.appendChild(list);
        panel.appendChild(row);
        visibleGroupCount += 1;
      });

      if (visibleGroupCount > 0) {
        frag.appendChild(panel);
      }

      // 2. Active filter & sort toolbar
      var bar = el('div', 'ink-tags-bar');
      var barLeft = el('div', 'ink-tags-bar-left');

      var summaryText = state.tags.length
        ? '匹配 ' + sortedMatched.length + ' / ' + notes.length + ' 篇笔记'
        : '全部 ' + notes.length + ' 篇已标注笔记';
      barLeft.appendChild(el('span', 'ink-tags-summary', summaryText));

      if (state.tags.length) {
        var activeWrap = el('div', 'ink-tags-active');
        state.tags.forEach(function (tag) {
          var chip = el('button', 'ink-tag-active-chip');
          chip.type = 'button';
          chip.title = '移除 #' + tag;
          chip.appendChild(document.createTextNode('#' + tag + ' '));
          chip.appendChild(el('span', 'ink-tag-chip-x', '×'));
          chip.addEventListener('click', function () { toggleTag(tag); });
          activeWrap.appendChild(chip);
        });

        var clearBtn = el('button', 'ink-tags-clear', '清除筛选');
        clearBtn.type = 'button';
        clearBtn.addEventListener('click', clearTags);
        activeWrap.appendChild(clearBtn);
        barLeft.appendChild(activeWrap);
      }

      bar.appendChild(barLeft);

      var sortGroup = el('div', 'ink-tags-sort');
      sortGroup.setAttribute('role', 'group');
      sortGroup.setAttribute('aria-label', '排序方式');

      var btnMod = el('button', 'ink-tags-sort-btn', '按更新');
      btnMod.type = 'button';
      btnMod.setAttribute('aria-pressed', String(state.sortBy === 'modified'));
      btnMod.addEventListener('click', function () { setSort('modified'); });

      var btnCre = el('button', 'ink-tags-sort-btn', '按创建');
      btnCre.type = 'button';
      btnCre.setAttribute('aria-pressed', String(state.sortBy === 'created'));
      btnCre.addEventListener('click', function () { setSort('created'); });

      sortGroup.appendChild(btnMod);
      sortGroup.appendChild(btnCre);
      bar.appendChild(sortGroup);
      frag.appendChild(bar);

      // 3. Results list
      var results = el('div', 'ink-tags-results');
      if (!sortedMatched.length) {
        var empty = el('div', 'ink-tags-empty');
        empty.appendChild(el('p', '', '没有同时包含所选标签的笔记。'));
        var resetBtn = el('button', 'ink-tags-reset-btn', '查看全部笔记');
        resetBtn.type = 'button';
        resetBtn.addEventListener('click', clearTags);
        empty.appendChild(resetBtn);
        results.appendChild(empty);
      } else {
        var ul = el('ul', 'ink-tags-list');
        sortedMatched.forEach(function (note) {
          var li = el('li', 'ink-tags-item');
          var dateVal = state.sortBy === 'created'
            ? (note.created || note.modified || '----.--.--')
            : (note.modified || note.created || '----.--.--');
          var dateEl = el('time', 'ink-tags-date', dateVal);
          if (/^\d{4}-\d{2}-\d{2}$/.test(dateVal)) {
            dateEl.setAttribute('datetime', dateVal);
          }
          li.appendChild(dateEl);

          var main = el('div', 'ink-tags-item-main');
          var link = el('a', 'ink-tags-item-title', note.title);
          link.href = encodeNoteHref(note.path);
          main.appendChild(link);

          var sub = el('div', 'ink-tags-item-meta');
          if (note.topic) {
            sub.appendChild(el('span', 'ink-tags-item-topic', note.topic));
          }
          (note.tags || []).forEach(function (tag) {
            var inlineTag = el('button', 'ink-tags-item-tag', '#' + tag);
            inlineTag.type = 'button';
            if (selectedSet[tag]) inlineTag.classList.add('is-active');
            inlineTag.addEventListener('click', function () { toggleTag(tag); });
            sub.appendChild(inlineTag);
          });
          main.appendChild(sub);

          li.appendChild(main);
          ul.appendChild(li);
        });
        results.appendChild(ul);
      }

      frag.appendChild(results);

      container.textContent = '';
      container.appendChild(frag);
    }

    container._inkTagsSync = function () {
      state = parseHashState();
      render();
    };

    render();
  }

  function mountIfPresent() {
    var container = document.getElementById('ink-tags-app');
    if (!container) return;

    fetchTagsIndex().then(function (data) {
      var live = document.getElementById('ink-tags-app');
      if (!live) return;
      renderTagsApp(live, data);
    }).catch(function () {
      var live = document.getElementById('ink-tags-app');
      if (!live) return;
      live.textContent = '';
      var err = el('p', 'ink-tags-status', '标签索引加载失败，请刷新重试。');
      live.appendChild(err);
    });
  }

  function syncNavLinkState() {
    var navLink = document.querySelector('.inkspace-tags-link');
    if (!navLink) return;
    var isTagsRoute = /^#\/tags(?:[?#\/]|$)/i.test(window.location.hash || '');
    navLink.classList.toggle('is-active', isTagsRoute);
    if (isTagsRoute) navLink.setAttribute('aria-current', 'page');
    else navLink.removeAttribute('aria-current');
  }

  window.addEventListener('hashchange', function () {
    syncNavLinkState();
    var container = document.getElementById('ink-tags-app');
    if (container && typeof container._inkTagsSync === 'function') {
      container._inkTagsSync();
    }
  });

  window.$docsify = window.$docsify || {};
  window.$docsify.plugins = [].concat(window.$docsify.plugins || [], function (hook) {
    hook.doneEach(function () {
      syncNavLinkState();
      mountIfPresent();
    });
  });
}());
