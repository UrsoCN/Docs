// Generate docs/_sidebar.md and update AUTO-TOC blocks inside docs/subpage/<Topic>/_<Topic>.md.
// Usage: node scripts/generate-sidebar.js [--check]
const fs = require('fs');
const path = require('path');

const repoRoot = path.resolve(__dirname, '..');
const docsRoot = path.join(repoRoot, 'docs');
const subpageRoot = path.join(docsRoot, 'subpage');
const sidebarPath = path.join(docsRoot, '_sidebar.md');

const markdownExtensions = new Set(['.md']);
const ignoredDirs = new Set(['images']);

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

function readTitleFromMarkdown(filePath, fallback) {
  const raw = fs.readFileSync(filePath, 'utf8');
  const content = raw.replace(/^---\r?\n[\s\S]*?\r?\n---(?:\r?\n|$)/, '');
  const heading = content.match(/^#\s+(.+)$/m);
  if (heading && heading[1]) {
    return heading[1].trim();
  }

  return fallback;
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

function orderMarkdownFiles(files, pinList) {
  if (!pinList || pinList.length === 0) {
    return files;
  }
  const fileSet = new Set(files);
  const pinned = [];
  const seen = new Set();
  for (const name of pinList) {
    if (fileSet.has(name) && !seen.has(name)) {
      pinned.push(name);
      seen.add(name);
    }
  }
  const rest = files.filter((name) => !seen.has(name));
  return [...pinned, ...rest];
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
  const markdownFiles = orderMarkdownFiles(listMarkdownFiles(dirPath), pin);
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
    });
  }

  const claimedDirs = new Set(markers.map((marker) => marker.targetDirPath));
  let markerIdx = 0;
  markerBlockRegex.lastIndex = 0;

  let updated = rawContent.replace(markerBlockRegex, () => {
    const marker = markers[markerIdx++];
    const excludedDirs = new Set(claimedDirs);
    excludedDirs.delete(marker.targetDirPath);

    const lines = buildDirectoryTree(marker.targetDirPath, 0, topicDirPath, {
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
          const lines = buildDirectoryTree(subsubpageDirPath, 0, topicDirPath);
          appendedBlocks.push(renderMarkerBlock('<!-- AUTO-TOC:START -->', lines));
        }
      } else {
        if (directFiles.length > 0) {
          const lines = buildDirectoryTree(subsubpageDirPath, 0, topicDirPath, { recursive: false });
          appendedBlocks.push(renderMarkerBlock('<!-- AUTO-TOC:START dir="subsubpage" recursive="false" -->', lines));
        }
        for (const subDir of nonEmptySubdirs) {
          const relDir = `subsubpage/${subDir}`;
          const lines = buildDirectoryTree(path.join(subsubpageDirPath, subDir), 0, topicDirPath);
          appendedBlocks.push(`## ${subDir}\n\n${renderMarkerBlock(`<!-- AUTO-TOC:START dir="${relDir}" -->`, lines)}`);
        }
      }
    } else {
      const hasDirectRootMarker = markers.some((marker) => marker.dir === 'subsubpage');
      if (!hasDirectRootMarker && directFiles.length > 0) {
        const lines = buildDirectoryTree(subsubpageDirPath, 0, topicDirPath, { recursive: false });
        appendedBlocks.push(renderMarkerBlock('<!-- AUTO-TOC:START dir="subsubpage" recursive="false" -->', lines));
      }

      for (const subDir of nonEmptySubdirs) {
        const relDir = `subsubpage/${subDir}`;
        const covered = markers.some((marker) => isCoveredByMarker(marker, relDir));
        if (!covered) {
          const lines = buildDirectoryTree(path.join(subsubpageDirPath, subDir), 0, topicDirPath);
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
  updateTopicIndexContent,
  parseMarkerAttributes,
  validateMarkers,
};
