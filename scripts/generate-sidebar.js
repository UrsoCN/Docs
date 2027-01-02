// Generate docs/_sidebar.md, update AUTO-TOC blocks inside docs/subpage/<Topic>/_<Topic>.md,
// and build docs/assets/tags-index.json for client-side tag filtering.
// Usage: node scripts/generate-sidebar.js [--check]
const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..');
const docsRoot = path.join(repoRoot, 'docs');
const subpageRoot = path.join(docsRoot, 'subpage');
const sidebarPath = path.join(docsRoot, '_sidebar.md');
const tagsIndexPath = path.join(docsRoot, 'assets', 'tags-index.json');

const markdownExtensions = new Set(['.md']);
const ignoredDirs = new Set(['images']);

// Topic subpaths (relative to docs/subpage/) rendered as monthly reverse-chronological
// timelines in _<Topic>.md and ordered newest-first in docs/_sidebar.md.
const timelineSubpaths = new Set([
  'Agent_summary/subsubpage',
  'AI/subsubpage/论文',
]);

const markerTagRegex = /<!--\s*AUTO-TOC:(START|END)(?:\s+([^>]*?))?\s*-->/g;
const markerBlockRegex = /(<!--\s*AUTO-TOC:START(?:\s+([^>]*?))?\s*-->)[\s\S]*?<!--\s*AUTO-TOC:END\s*-->/g;

function naturalCompare(left, right) {
  return left.localeCompare(right, 'zh-Hans-CN', { numeric: true, sensitivity: 'base' });
}

function toPosix(filePath) {
  return filePath.split(path.sep).join('/');
}

function normalizeRelDir(rawDir) {
  if (!rawDir) {
    return 'subsubpage';
  }
  const cleaned = rawDir
    .trim()
    .replace(/\\/g, '/')
    .replace(/^(?:\.\/)+/, '')
    .replace(/\/+$/, '');
  return cleaned || 'subsubpage';
}

function isTimelineDir(dirPath) {
  const relToSubpage = toPosix(path.relative(subpageRoot, dirPath));
  return timelineSubpaths.has(relToSubpage);
}

function readTitleFromMarkdown(filePath, fallback) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const content = raw.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');
  const heading = content.match(/^#\s+(.+)$/m);
  if (heading && heading[1]) {
    return heading[1].trim();
  }

  return fallback;
}

function parseFrontmatterDate(rawValue) {
  if (!rawValue) {
    return null;
  }
  const cleaned = rawValue.trim().replace(/^(['"])(.*)\1$/, '$2').trim();
  const dateMatch = cleaned.match(
    /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[T\s](\d{1,2}):(\d{2})(?::(\d{2}))?)?/
  );
  if (!dateMatch) {
    return null;
  }

  const year = dateMatch[1];
  const month = dateMatch[2].padStart(2, '0');
  const day = dateMatch[3].padStart(2, '0');
  const hour = dateMatch[4] ? dateMatch[4].padStart(2, '0') : '00';
  const minute = dateMatch[5] || '00';
  const second = dateMatch[6] || '00';

  return {
    year,
    month,
    day,
    monthKey: `${year}-${month}`,
    dayLabel: `${month}.${day}`,
    dateKey: `${year}-${month}-${day}`,
    timeKey: dateMatch[4] ? `${hour}:${minute}:${second}` : '',
  };
}

function readCreatedDateFromMarkdown(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const fmMatch = raw.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  if (!fmMatch) {
    return null;
  }

  const createdMatch = fmMatch[1].match(/^\s*created\s*:\s*(.+?)\s*$/m);
  if (!createdMatch) {
    return null;
  }

  return parseFrontmatterDate(createdMatch[1]);
}

function readFrontmatterTagsAndDates(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const fmMatch = raw.match(/^\ufeff?---\r?\n([\s\S]*?)\r?\n(?:---|\.\.\.)(?:\r?\n|$)/);
  if (!fmMatch) {
    return null;
  }

  const lines = fmMatch[1].split(/\r?\n/);
  let createdRaw = '';
  let modifiedRaw = '';
  const tags = [];
  let inTagsList = false;

  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) {
      continue;
    }

    const listMatch = line.match(/^\s*-\s+(.+?)\s*$/);
    if (listMatch && inTagsList) {
      const tag = listMatch[1].replace(/^(['"])(.*)\1$/, '$2').replace(/^#+/, '').trim();
      if (tag && !tags.includes(tag)) {
        tags.push(tag);
      }
      continue;
    }

    const kvMatch = line.match(/^([A-Za-z0-9_-]+)\s*:\s*(.*)$/);
    if (!kvMatch) {
      inTagsList = false;
      continue;
    }

    const key = kvMatch[1].toLowerCase();
    const val = kvMatch[2].trim();
    inTagsList = false;

    if ((key === 'created' || key === 'date' || key === 'created_at') && !createdRaw && val) {
      createdRaw = val;
    } else if ((key === 'modified' || key === 'updated' || key === 'lastmod') && !modifiedRaw && val) {
      modifiedRaw = val;
    } else if (key === 'tags' || key === 'tag') {
      if (!val) {
        inTagsList = true;
      } else {
        const rawItems = val.startsWith('[') && val.endsWith(']')
          ? val.slice(1, -1).split(',')
          : val.split(/[,\s]+/);
        for (const item of rawItems) {
          const tag = item.trim().replace(/^(['"])(.*)\1$/, '$2').replace(/^#+/, '').trim();
          if (tag && !tags.includes(tag)) {
            tags.push(tag);
          }
        }
      }
    }
  }

  const created = parseFrontmatterDate(createdRaw);
  const modified = parseFrontmatterDate(modifiedRaw);
  return {
    created: created ? created.dateKey : '',
    modified: modified ? modified.dateKey : '',
    tags,
  };
}

function collectAllDocMarkdownFiles(dirPath, out = []) {
  if (!fs.existsSync(dirPath)) {
    return out;
  }
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (entry.name.startsWith('.') || ignoredDirs.has(entry.name) || entry.name === 'vendor') {
      continue;
    }
    const fullPath = path.join(dirPath, entry.name);
    if (entry.isDirectory()) {
      collectAllDocMarkdownFiles(fullPath, out);
    } else if (entry.isFile() && markdownExtensions.has(path.extname(entry.name))) {
      const rel = toPosix(path.relative(docsRoot, fullPath));
      if (rel === '_sidebar.md' || rel === '_coverpage.md' || rel === 'tags.md') {
        continue;
      }
      out.push(fullPath);
    }
  }
  return out;
}

function buildTopicLabelMap() {
  const map = new Map();
  for (const topicDirName of listDirectories(subpageRoot)) {
    const topicIndexPath = path.join(subpageRoot, topicDirName, `_${topicDirName}.md`);
    if (fs.existsSync(topicIndexPath)) {
      map.set(topicDirName, readTitleFromMarkdown(topicIndexPath, topicDirName));
    } else {
      map.set(topicDirName, topicDirName);
    }
  }
  return map;
}

function buildTagsIndex() {
  const topicLabels = buildTopicLabelMap();
  const files = collectAllDocMarkdownFiles(docsRoot);
  const notes = [];

  for (const filePath of files) {
    const meta = readFrontmatterTagsAndDates(filePath);
    if (!meta || meta.tags.length === 0) {
      continue;
    }

    const relPath = toPosix(path.relative(docsRoot, filePath));
    const fallbackTitle = path.basename(filePath, '.md').replace(/^_/, '');
    const title = readTitleFromMarkdown(filePath, fallbackTitle);

    let topic = '其他';
    const subpageMatch = relPath.match(/^subpage\/([^/]+)\//);
    if (subpageMatch) {
      topic = topicLabels.get(subpageMatch[1]) || subpageMatch[1];
    }

    const note = {
      path: relPath,
      title,
      topic,
      tags: meta.tags,
    };
    if (meta.created) note.created = meta.created;
    if (meta.modified) note.modified = meta.modified;
    notes.push(note);
  }

  notes.sort((left, right) => {
    const leftDate = left.modified || left.created || '';
    const rightDate = right.modified || right.created || '';
    if (leftDate !== rightDate) {
      return rightDate.localeCompare(leftDate);
    }
    const leftCreated = left.created || '';
    const rightCreated = right.created || '';
    if (leftCreated !== rightCreated) {
      return rightCreated.localeCompare(leftCreated);
    }
    return naturalCompare(left.path, right.path);
  });

  return `${JSON.stringify({ notes }, null, 2)}\n`;
}

function compareByCreatedDesc(left, right) {
  if (left.created && !right.created) {
    return -1;
  }
  if (!left.created && right.created) {
    return 1;
  }
  if (left.created && right.created) {
    if (left.created.dateKey !== right.created.dateKey) {
      return right.created.dateKey.localeCompare(left.created.dateKey);
    }
    if (left.created.timeKey !== right.created.timeKey) {
      return right.created.timeKey.localeCompare(left.created.timeKey);
    }
  }
  return naturalCompare(left.fileName, right.fileName);
}

function listDirectories(dirPath) {
  if (!fs.existsSync(dirPath)) {
    return [];
  }
  return fs.readdirSync(dirPath, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !ignoredDirs.has(entry.name) && !entry.name.startsWith('.'))
    .map((entry) => entry.name)
    .sort(naturalCompare);
}

function listMarkdownFiles(dirPath) {
  if (!fs.existsSync(dirPath)) {
    return [];
  }
  return fs.readdirSync(dirPath, { withFileTypes: true })
    .filter((entry) => entry.isFile() && markdownExtensions.has(path.extname(entry.name)) && !entry.name.startsWith('_'))
    .map((entry) => entry.name)
    .sort(naturalCompare);
}

function hasMarkdownFiles(dirPath) {
  if (listMarkdownFiles(dirPath).length > 0) {
    return true;
  }
  for (const dirName of listDirectories(dirPath)) {
    if (hasMarkdownFiles(path.join(dirPath, dirName))) {
      return true;
    }
  }
  return false;
}

function makeRelativeLink(fromDir, targetPath) {
  return `./${toPosix(path.relative(fromDir, targetPath))}`;
}

function orderMarkdownFiles(dirPath, files, pinList, sortByCreated = false) {
  let ordered = files;
  if (sortByCreated) {
    ordered = files
      .map((fileName) => ({
        fileName,
        created: readCreatedDateFromMarkdown(path.join(dirPath, fileName)),
      }))
      .sort(compareByCreatedDesc)
      .map((item) => item.fileName);
  }

  if (!pinList || pinList.length === 0) {
    return ordered;
  }
  const fileSet = new Set(ordered);
  const pinned = [];
  const seen = new Set();
  for (const name of pinList) {
    if (fileSet.has(name) && !seen.has(name)) {
      pinned.push(name);
      seen.add(name);
    }
  }
  const rest = ordered.filter((name) => !seen.has(name));
  return [...pinned, ...rest];
}

function collectMarkdownEntries(dirPath, options = {}) {
  if (!fs.existsSync(dirPath)) {
    return [];
  }

  const {
    recursive = true,
    excludedDirs = new Set(),
  } = options;

  const entries = [];
  for (const fileName of listMarkdownFiles(dirPath)) {
    const filePath = path.join(dirPath, fileName);
    entries.push({
      fileName,
      filePath,
      label: readTitleFromMarkdown(filePath, path.basename(fileName, '.md')),
      created: readCreatedDateFromMarkdown(filePath),
    });
  }

  if (!recursive) {
    return entries;
  }

  for (const directoryName of listDirectories(dirPath)) {
    const nestedDirPath = path.join(dirPath, directoryName);
    if (excludedDirs.has(path.resolve(nestedDirPath))) {
      continue;
    }
    entries.push(...collectMarkdownEntries(nestedDirPath, { recursive: true, excludedDirs }));
  }

  return entries;
}

function detectPrecedingHeadingLevel(textBefore) {
  const withoutFrontmatter = textBefore.replace(/^---\r?\n[\s\S]*?(?:\r?\n---(?:\r?\n|$)|$)/, '');
  let inFence = false;
  let lastLevel = 1;
  for (const line of withoutFrontmatter.split(/\r?\n/)) {
    if (/^\s*```/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) {
      continue;
    }
    const match = line.match(/^(#{1,6})\s+\S/);
    if (match) {
      lastLevel = match[1].length;
    }
  }
  return lastLevel;
}

function buildMonthlyTimeline(dirPath, linkBaseDir, options = {}) {
  const {
    recursive = true,
    excludedDirs = new Set(),
    headingLevel = 3,
  } = options;

  const entries = collectMarkdownEntries(dirPath, { recursive, excludedDirs })
    .sort(compareByCreatedDesc);

  if (entries.length === 0) {
    return [];
  }

  const groups = new Map();
  for (const entry of entries) {
    const groupKey = entry.created ? entry.created.monthKey : '未标注日期';
    if (!groups.has(groupKey)) {
      groups.set(groupKey, []);
    }
    groups.get(groupKey).push(entry);
  }

  const hashes = '#'.repeat(Math.min(Math.max(headingLevel, 2), 6));
  const lines = ['<div class="ink-timeline">'];

  for (const [monthKey, items] of groups.entries()) {
    lines.push('');
    lines.push(`${hashes} ${monthKey}`);
    lines.push('');
    for (const item of items) {
      const dayLabel = item.created ? item.created.dayLabel : '--.--';
      const href = makeRelativeLink(linkBaseDir, item.filePath);
      lines.push(`- <span class="ink-timeline-date">${dayLabel}</span> [${item.label}](${href})`);
    }
  }

  lines.push('');
  lines.push('</div>');
  return lines;
}

function buildDirectoryTree(dirPath, indentLevel, linkBaseDir, options = {}) {
  if (!fs.existsSync(dirPath)) {
    return [];
  }

  const {
    recursive = true,
    pin = [],
    excludedDirs = new Set(),
  } = options;

  const lines = [];
  const sortByCreated = isTimelineDir(dirPath);
  const markdownFiles = orderMarkdownFiles(dirPath, listMarkdownFiles(dirPath), pin, sortByCreated);
  const indent = '  '.repeat(indentLevel);

  for (const fileName of markdownFiles) {
    const filePath = path.join(dirPath, fileName);
    const label = readTitleFromMarkdown(filePath, path.basename(fileName, '.md'));
    lines.push(`${indent}- [${label}](${makeRelativeLink(linkBaseDir, filePath)})`);
  }

  if (!recursive) {
    return lines;
  }

  const directories = listDirectories(dirPath);
  for (const directoryName of directories) {
    const nestedDirPath = path.join(dirPath, directoryName);
    if (excludedDirs.has(path.resolve(nestedDirPath))) {
      continue;
    }

    const nestedLines = buildDirectoryTree(nestedDirPath, indentLevel + 1, linkBaseDir, {
      recursive: true,
      pin: [],
      excludedDirs,
    });
    if (nestedLines.length === 0) {
      continue;
    }

    lines.push(`${indent}- ${directoryName}`);
    lines.push(...nestedLines);
  }

  return lines;
}

function buildTopicSection(topicDirName) {
  const topicDirPath = path.join(subpageRoot, topicDirName);
  const topicIndexName = `_${topicDirName}.md`;
  const topicIndexPath = path.join(topicDirPath, topicIndexName);

  if (!fs.existsSync(topicIndexPath)) {
    return [];
  }

  const topicLabel = readTitleFromMarkdown(topicIndexPath, topicDirName);
  const lines = [`- [${topicLabel}](${makeRelativeLink(docsRoot, topicIndexPath)})`];
  const subsubpageDirPath = path.join(topicDirPath, 'subsubpage');

  if (fs.existsSync(subsubpageDirPath)) {
    lines.push(...buildDirectoryTree(subsubpageDirPath, 1, docsRoot));
  }

  return lines;
}

function buildSidebar() {
  const topicDirs = listDirectories(subpageRoot);
  const sections = topicDirs
    .map(buildTopicSection)
    .filter((lines) => lines.length > 0)
    .map((lines) => lines.join('\n'));

  return [
    '<!-- AUTO-GENERATED by scripts/generate-sidebar.js. Do not edit manually. -->',
    ...sections,
    '',
  ].join('\n\n');
}

function parseMarkerAttributes(attrText) {
  const attrs = {};
  if (attrText) {
    const attrRegex = /([a-zA-Z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"']+))/g;
    let match;
    while ((match = attrRegex.exec(attrText)) !== null) {
      attrs[match[1]] = match[2] ?? match[3] ?? match[4] ?? '';
    }
  }

  return {
    dir: normalizeRelDir(attrs.dir),
    recursive: attrs.recursive !== 'false',
    pin: attrs.pin
      ? attrs.pin.split(',').map((item) => item.trim()).filter(Boolean)
      : [],
    timeline: attrs.timeline === 'month' || attrs.timeline === 'true',
  };
}

function validateMarkers(content, filePath) {
  const relPath = toPosix(path.relative(repoRoot, filePath));
  let open = false;
  markerTagRegex.lastIndex = 0;

  let match;
  while ((match = markerTagRegex.exec(content)) !== null) {
    const kind = match[1];
    if (kind === 'START') {
      if (open) {
        throw new Error(`${relPath}: nested AUTO-TOC:START marker found before AUTO-TOC:END`);
      }
      open = true;
    } else if (kind === 'END') {
      if (!open) {
        throw new Error(`${relPath}: unexpected AUTO-TOC:END without matching AUTO-TOC:START`);
      }
      open = false;
    }
  }

  if (open) {
    throw new Error(`${relPath}: unclosed AUTO-TOC:START marker (missing AUTO-TOC:END)`);
  }
}

function resolveInsideTopic(topicDirPath, relDir, filePath) {
  const resolved = path.resolve(topicDirPath, relDir);
  const relative = path.relative(topicDirPath, resolved);
  if (relative.startsWith('..') || path.isAbsolute(relative)) {
    throw new Error(`${toPosix(path.relative(repoRoot, filePath))}: AUTO-TOC dir "${relDir}" escapes topic directory`);
  }
  return resolved;
}

function renderMarkerBlock(openTag, lines) {
  if (lines.length === 0) {
    return `${openTag}\n<!-- AUTO-TOC:END -->`;
  }
  return `${openTag}\n${lines.join('\n')}\n<!-- AUTO-TOC:END -->`;
}

function isCoveredByMarker(marker, targetRelDir) {
  if (marker.dir === targetRelDir) {
    return true;
  }
  if (!marker.recursive) {
    return false;
  }
  return targetRelDir.startsWith(`${marker.dir}/`);
}

function updateTopicIndexContent(topicDirPath, topicIndexPath, rawContent) {
  validateMarkers(rawContent, topicIndexPath);

  const markers = [];
  markerBlockRegex.lastIndex = 0;
  let match;
  while ((match = markerBlockRegex.exec(rawContent)) !== null) {
    const parsed = parseMarkerAttributes(match[2]);
    const targetDirPath = resolveInsideTopic(topicDirPath, parsed.dir, topicIndexPath);
    markers.push({
      ...parsed,
      openTag: match[1],
      targetDirPath,
      offset: match.index,
    });
  }

  const claimedDirs = new Set(markers.map((marker) => marker.targetDirPath));
  let markerIdx = 0;
  markerBlockRegex.lastIndex = 0;

  let updated = rawContent.replace(markerBlockRegex, () => {
    const marker = markers[markerIdx++];
    const excludedDirs = new Set(claimedDirs);
    excludedDirs.delete(marker.targetDirPath);

    const useTimeline = marker.timeline || isTimelineDir(marker.targetDirPath);
    const lines = useTimeline
      ? buildMonthlyTimeline(marker.targetDirPath, topicDirPath, {
          recursive: marker.recursive,
          excludedDirs,
          headingLevel: detectPrecedingHeadingLevel(rawContent.slice(0, marker.offset)) + 1,
        })
      : buildDirectoryTree(marker.targetDirPath, 0, topicDirPath, {
          recursive: marker.recursive,
          pin: marker.pin,
          excludedDirs,
        });
    return renderMarkerBlock(marker.openTag, lines);
  });

  const subsubpageDirPath = path.join(topicDirPath, 'subsubpage');
  if (fs.existsSync(subsubpageDirPath)) {
    const directFiles = listMarkdownFiles(subsubpageDirPath);
    const nonEmptySubdirs = listDirectories(subsubpageDirPath)
      .filter((dirName) => hasMarkdownFiles(path.join(subsubpageDirPath, dirName)));

    const appendedBlocks = [];

    if (markers.length === 0) {
      if (nonEmptySubdirs.length === 0) {
        if (directFiles.length > 0) {
          const lines = isTimelineDir(subsubpageDirPath)
            ? buildMonthlyTimeline(subsubpageDirPath, topicDirPath, { headingLevel: 2 })
            : buildDirectoryTree(subsubpageDirPath, 0, topicDirPath);
          appendedBlocks.push(renderMarkerBlock('<!-- AUTO-TOC:START -->', lines));
        }
      } else {
        if (directFiles.length > 0) {
          const lines = isTimelineDir(subsubpageDirPath)
            ? buildMonthlyTimeline(subsubpageDirPath, topicDirPath, { recursive: false, headingLevel: 2 })
            : buildDirectoryTree(subsubpageDirPath, 0, topicDirPath, { recursive: false });
          appendedBlocks.push(renderMarkerBlock('<!-- AUTO-TOC:START dir="subsubpage" recursive="false" -->', lines));
        }
        for (const subDir of nonEmptySubdirs) {
          const relDir = `subsubpage/${subDir}`;
          const targetDir = path.join(subsubpageDirPath, subDir);
          const lines = isTimelineDir(targetDir)
            ? buildMonthlyTimeline(targetDir, topicDirPath, { headingLevel: 3 })
            : buildDirectoryTree(targetDir, 0, topicDirPath);
          appendedBlocks.push(`## ${subDir}\n\n${renderMarkerBlock(`<!-- AUTO-TOC:START dir="${relDir}" -->`, lines)}`);
        }
      }
    } else {
      const hasDirectRootMarker = markers.some((marker) => marker.dir === 'subsubpage');
      if (!hasDirectRootMarker && directFiles.length > 0) {
        const lines = isTimelineDir(subsubpageDirPath)
          ? buildMonthlyTimeline(subsubpageDirPath, topicDirPath, { recursive: false, headingLevel: 2 })
          : buildDirectoryTree(subsubpageDirPath, 0, topicDirPath, { recursive: false });
        appendedBlocks.push(renderMarkerBlock('<!-- AUTO-TOC:START dir="subsubpage" recursive="false" -->', lines));
      }

      for (const subDir of nonEmptySubdirs) {
        const relDir = `subsubpage/${subDir}`;
        const covered = markers.some((marker) => isCoveredByMarker(marker, relDir));
        if (!covered) {
          const targetDir = path.join(subsubpageDirPath, subDir);
          const lines = isTimelineDir(targetDir)
            ? buildMonthlyTimeline(targetDir, topicDirPath, { headingLevel: 3 })
            : buildDirectoryTree(targetDir, 0, topicDirPath);
          appendedBlocks.push(`## ${subDir}\n\n${renderMarkerBlock(`<!-- AUTO-TOC:START dir="${relDir}" -->`, lines)}`);
        }
      }
    }

    if (appendedBlocks.length > 0) {
      updated = `${updated.trimEnd()}\n\n${appendedBlocks.join('\n\n')}\n`;
    }
  }

  return `${updated.trimEnd()}\n`;
}

function main() {
  const checkOnly = process.argv.includes('--check');
  const changes = [];

  const nextSidebar = buildSidebar();
  const prevSidebar = fs.existsSync(sidebarPath) ? fs.readFileSync(sidebarPath, 'utf8') : null;
  if (prevSidebar !== nextSidebar) {
    changes.push({ filePath: sidebarPath, content: nextSidebar });
  }

  for (const topicDirName of listDirectories(subpageRoot)) {
    const topicDirPath = path.join(subpageRoot, topicDirName);
    const topicIndexPath = path.join(topicDirPath, `_${topicDirName}.md`);
    if (!fs.existsSync(topicIndexPath)) {
      continue;
    }

    const prevContent = fs.readFileSync(topicIndexPath, 'utf8');
    const nextContent = updateTopicIndexContent(topicDirPath, topicIndexPath, prevContent);
    if (prevContent !== nextContent) {
      changes.push({ filePath: topicIndexPath, content: nextContent });
    }
  }

  const nextTagsIndex = buildTagsIndex();
  const prevTagsIndex = fs.existsSync(tagsIndexPath) ? fs.readFileSync(tagsIndexPath, 'utf8') : null;
  if (prevTagsIndex !== nextTagsIndex) {
    changes.push({ filePath: tagsIndexPath, content: nextTagsIndex });
  }

  if (checkOnly) {
    if (changes.length === 0) {
      console.log('All navigation files are up to date.');
      return;
    }
    for (const change of changes) {
      console.error(`Out of date: ${toPosix(path.relative(repoRoot, change.filePath))}`);
    }
    process.exitCode = 1;
    return;
  }

  if (changes.length === 0) {
    console.log('All navigation files are already up to date.');
    return;
  }

  for (const change of changes) {
    fs.writeFileSync(change.filePath, change.content, 'utf8');
    console.log(`Updated ${toPosix(path.relative(repoRoot, change.filePath))}`);
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  buildSidebar,
  buildTagsIndex,
  buildMonthlyTimeline,
  readCreatedDateFromMarkdown,
  updateTopicIndexContent,
  parseMarkerAttributes,
  validateMarkers,
};
