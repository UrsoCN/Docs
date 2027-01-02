/* Compact read-only frontmatter metadata strip for Docsify (created / modified / tags).
 * Consumes `vm.frontmatter` populated by Docsify's official `front-matter` plugin,
 * with a fallback raw-YAML parser if `front-matter` is not loaded.
 */
(function () {
  'use strict';

  function unquote(val) {
    var s = String(val == null ? '' : val).trim();
    if ((s.startsWith('"') && s.endsWith('"')) || (s.startsWith("'") && s.endsWith("'"))) {
      return s.slice(1, -1).trim();
    }
    return s;
  }

  function stripInlineComment(val) {
    var inSingle = false;
    var inDouble = false;
    for (var i = 0; i < val.length; i += 1) {
      var ch = val[i];
      if (ch === "'" && !inDouble) {
        inSingle = !inSingle;
      } else if (ch === '"' && !inSingle) {
        inDouble = !inDouble;
      } else if (ch === '#' && !inSingle && !inDouble && (i === 0 || /\s/.test(val[i - 1]))) {
        return val.slice(0, i).trim();
      }
    }
    return val.trim();
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function formatDate(raw) {
    if (raw == null || raw === '') return '';
    if (raw instanceof Date) {
      if (isNaN(raw.getTime())) return '';
      // Date-only YAML values (e.g. 2022-03-04) parse to UTC midnight in JS;
      // format those in UTC to avoid off-by-one shifts in negative timezones.
      var isUtcMidnight =
        raw.getUTCHours() === 0 &&
        raw.getUTCMinutes() === 0 &&
        raw.getUTCSeconds() === 0 &&
        raw.getUTCMilliseconds() === 0;
      if (isUtcMidnight) {
        return raw.getUTCFullYear() + '-' + pad2(raw.getUTCMonth() + 1) + '-' + pad2(raw.getUTCDate());
      }
      return raw.getFullYear() + '-' + pad2(raw.getMonth() + 1) + '-' + pad2(raw.getDate());
    }
    var s = unquote(raw);
    if (!s) return '';
    var m = s.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})/);
    if (m) {
      return m[1] + '-' + pad2(Number(m[2])) + '-' + pad2(Number(m[3]));
    }
    return s;
  }

  function normalizeTags(raw) {
    var items = [];
    if (Array.isArray(raw)) {
      items = raw;
    } else if (typeof raw === 'string') {
      var trimmed = raw.trim();
      if (trimmed.startsWith('[') && trimmed.endsWith(']')) {
        items = trimmed.slice(1, -1).split(',');
      } else if (trimmed) {
        items = trimmed.split(/[,\s]+/);
      }
    }
    var seen = Object.create(null);
    var out = [];
    for (var i = 0; i < items.length; i += 1) {
      var tag = unquote(items[i]).replace(/^#+/, '').trim();
      if (tag && !seen[tag]) {
        seen[tag] = true;
        out.push(tag);
      }
    }
    return out;
  }

  function extractFromAttributes(attrs) {
    if (!attrs || typeof attrs !== 'object') return null;
    var lowered = Object.create(null);
    var keys = Object.keys(attrs);
    for (var i = 0; i < keys.length; i += 1) {
      lowered[keys[i].toLowerCase()] = attrs[keys[i]];
    }

    var createdRaw = lowered.created !== undefined ? lowered.created
      : (lowered.date !== undefined ? lowered.date : lowered.created_at);
    var modifiedRaw = lowered.modified !== undefined ? lowered.modified
      : (lowered.updated !== undefined ? lowered.updated : lowered.lastmod);
    var tagsRaw = lowered.tags !== undefined ? lowered.tags : lowered.tag;

    var meta = {
      created: formatDate(createdRaw),
      modified: formatDate(modifiedRaw),
      tags: normalizeTags(tagsRaw)
    };
    if (!meta.created && !meta.modified && !meta.tags.length) return null;
    return meta;
  }

  function parseRawFrontmatter(content) {
    if (typeof content !== 'string') return null;
    var match = content.match(/^\ufeff?---[ \t]*\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)[ \t]*(?:\r?\n|$)/);
    if (!match) return null;

    var lines = match[1].split(/\r?\n/);
    var attrs = Object.create(null);
    var activeListKey = null;

    for (var i = 0; i < lines.length; i += 1) {
      var line = lines[i];
      if (!line.trim() || line.trim().startsWith('#')) continue;

      var listMatch = line.match(/^\s*-\s+(.+)$/);
      if (listMatch && activeListKey) {
        var item = unquote(stripInlineComment(listMatch[1]));
        if (item) attrs[activeListKey].push(item);
        continue;
      }

      var kvMatch = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
      if (!kvMatch) {
        activeListKey = null;
        continue;
      }

      var key = kvMatch[1].toLowerCase();
      var rawVal = stripInlineComment(kvMatch[2]);
      activeListKey = null;

      if (!rawVal) {
        if (key === 'tags' || key === 'tag') {
          attrs[key] = attrs[key] || [];
          activeListKey = key;
        }
      } else {
        attrs[key] = rawVal;
      }
    }

    return {
      meta: extractFromAttributes(attrs),
      body: content.slice(match[0].length)
    };
  }

  function escapeHtml(str) {
    return String(str)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function renderDateItem(label, value) {
    var safe = escapeHtml(value);
    var valueHtml = /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? '<time datetime="' + safe + '">' + safe + '</time>'
      : safe;
    return '<span class="ink-meta-item">' + label + ' ' + valueHtml + '</span>';
  }

  function buildMetaHtml(meta) {
    var parts = [];
    if (meta.created) {
      parts.push(renderDateItem('创建', meta.created));
    }
    if (meta.modified && meta.modified !== meta.created) {
      parts.push(renderDateItem('更新', meta.modified));
    }

    if (meta.tags && meta.tags.length) {
      var tagLinks = meta.tags.map(function (t) {
        var href = '#/tags?tag=' + encodeURIComponent(t);
        var safeTag = escapeHtml(t);
        return '<a class="ink-meta-tag" href="' + escapeHtml(href) + '" title="筛选 #' + safeTag + '">#' + safeTag + '</a>';
      }).join('');
      parts.push('<span class="ink-meta-tags">' + tagLinks + '</span>');
    }

    if (!parts.length) return '';
    return '<div class="ink-note-meta" role="group" aria-label="笔记属性">' +
      parts.join('<span class="ink-meta-sep" aria-hidden="true">·</span>') +
      '</div>';
  }

  function injectMetaHtml(html, metaHtml) {
    if (!metaHtml) return html;
    var template = document.createElement('template');
    template.innerHTML = html;

    var metaTemplate = document.createElement('template');
    metaTemplate.innerHTML = metaHtml;
    var metaNode = metaTemplate.content.firstElementChild;
    if (!metaNode) return html;

    // Insert right after the first top-level H1 (avoiding H1s nested in quotes/callouts).
    var topH1 = null;
    var children = template.content.children;
    for (var i = 0; i < children.length; i += 1) {
      if (children[i].tagName === 'H1') {
        topH1 = children[i];
        break;
      }
    }

    if (topH1) {
      topH1.after(metaNode);
    } else {
      template.content.prepend(metaNode);
    }
    return template.innerHTML;
  }

  function frontmatterMetaPlugin(hook, vm) {
    var pendingMetaHtml = '';

    hook.beforeEach(function (content) {
      pendingMetaHtml = '';

      // Prefer vm.frontmatter parsed by Docsify's official front-matter plugin,
      // which prepends itself to $docsify.plugins and strips YAML before other hooks run.
      var meta = extractFromAttributes(vm && vm.frontmatter);
      if (meta) {
        pendingMetaHtml = buildMetaHtml(meta);
        return content;
      }

      // Fallback: if front-matter plugin is absent or failed to load, parse & strip raw YAML.
      var fallback = parseRawFrontmatter(content);
      if (fallback) {
        pendingMetaHtml = fallback.meta ? buildMetaHtml(fallback.meta) : '';
        if (!(vm && vm.config && vm.config.frontMatter && vm.config.frontMatter.installed)) {
          return fallback.body;
        }
      }

      return content;
    });

    hook.afterEach(function (html) {
      if (!pendingMetaHtml) return html;
      var metaHtml = pendingMetaHtml;
      pendingMetaHtml = '';
      return injectMetaHtml(html, metaHtml);
    });
  }

  window.$docsify = window.$docsify || {};
  window.$docsify.plugins = [].concat(window.$docsify.plugins || [], frontmatterMetaPlugin);
}());
