/* Compact read-only frontmatter metadata strip for Docsify (created / modified / tags) */
(function () {
  'use strict';

  function unquote(val) {
    var s = String(val || '').trim();
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
      return s.slice(1, -1).trim();
    }
    return s;
  }

  function parseFrontmatter(content) {
    if (typeof content !== 'string') return null;
    var match = content.match(/^---\s*\r?\n([\s\S]*?)\r?\n---(?:\s*\r?\n|$)/);
    if (!match) return null;

    var block = match[1];
    var lines = block.split(/\r?\n/);
    var meta = { created: '', modified: '', tags: [] };
    var activeListKey = null;

    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i];
      if (!line.trim() || line.trim().startsWith('#')) continue;

      var listMatch = line.match(/^\s*-\s+(.+)$/);
      if (listMatch && activeListKey === 'tags') {
        var item = unquote(listMatch[1]);
        if (item) meta.tags.push(item);
        continue;
      }

      var kvMatch = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
      if (!kvMatch) {
        activeListKey = null;
        continue;
      }

      var key = kvMatch[1].toLowerCase();
      var rawVal = kvMatch[2].trim();
      activeListKey = null;

      if (key === 'created' || key === 'date' || key === 'created_at') {
        if (!meta.created && rawVal) meta.created = unquote(rawVal);
      } else if (key === 'modified' || key === 'updated' || key === 'lastmod') {
        if (!meta.modified && rawVal) meta.modified = unquote(rawVal);
      } else if (key === 'tags' || key === 'tag') {
        if (!rawVal) {
          activeListKey = 'tags';
        } else if (rawVal.startsWith('[') && rawVal.endsWith(']')) {
          var parts = rawVal.slice(1, -1).split(',');
          for (var p = 0; p < parts.length; p += 1) {
            var t = unquote(parts[p]);
            if (t) meta.tags.push(t);
          }
        } else {
          var singleParts = rawVal.split(/[,\s]+/);
          for (var s = 0; s < singleParts.length; s += 1) {
            var st = unquote(singleParts[s]);
            if (st) meta.tags.push(st);
          }
        }
      }
    }

    if (!meta.created && !meta.modified && !meta.tags.length) return null;
    return meta;
  }

  function formatDate(raw) {
    var s = String(raw || '').trim();
    if (!s) return '';
    var m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (m) {
      var mm = m[2].length === 1 ? '0' + m[2] : m[2];
      var dd = m[3].length === 1 ? '0' + m[3] : m[3];
      return m[1] + '-' + mm + '-' + dd;
    }
    return s;
  }

  function buildMetaHtml(meta) {
    var parts = [];
    var created = formatDate(meta.created);
    var modified = formatDate(meta.modified);

    if (created) parts.push('<span class="ink-meta-item">创建 ' + escapeHtml(created) + '</span>');
    if (modified && modified !== created) {
      parts.push('<span class="ink-meta-item">更新 ' + escapeHtml(modified) + '</span>');
    } else if (modified && !created) {
      parts.push('<span class="ink-meta-item">更新 ' + escapeHtml(modified) + '</span>');
    }

    if (meta.tags && meta.tags.length) {
      var tagSpans = meta.tags.map(function (t) {
        return '<span class="ink-meta-tag">#' + escapeHtml(t) + '</span>';
      }).join('');
      parts.push('<span class="ink-meta-tags">' + tagSpans + '</span>');
    }

    if (!parts.length) return '';
    return '<div class="ink-note-meta" aria-label="笔记属性">' + parts.join('<span class="ink-meta-sep" aria-hidden="true">·</span>') + '</div>';
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  var pendingMetaHtml = '';

  function frontmatterMetaPlugin(hook) {
    hook.beforeEach(function (content) {
      var parsed = parseFrontmatter(content);
      pendingMetaHtml = parsed ? buildMetaHtml(parsed) : '';
      return content;
    });

    hook.afterEach(function (html) {
      if (!pendingMetaHtml) return html;
      var metaHtml = pendingMetaHtml;
      pendingMetaHtml = '';

      if (/<h1\b[^>]*>[\s\S]*?<\/h1>/i.test(html)) {
        return html.replace(/(<h1\b[^>]*>[\s\S]*?<\/h1>)/i, '$1\n' + metaHtml);
      }
      return metaHtml + '\n' + html;
    });
  }

  window.$docsify = window.$docsify || {};
  window.$docsify.plugins = [].concat(window.$docsify.plugins || [], frontmatterMetaPlugin);
}());
