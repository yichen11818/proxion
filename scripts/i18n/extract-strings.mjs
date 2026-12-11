#!/usr/bin/env node
/**
 * Extracts user-facing English UI strings from apps/web/src using the TypeScript AST.
 *
 * Modes:
 *   node scripts/i18n/extract-strings.mjs                # print summary + untranslated count
 *   node scripts/i18n/extract-strings.mjs --json         # output full JSON { all, untranslated, templates }
 *   node scripts/i18n/extract-strings.mjs --untranslated # output JSON array of untranslated strings
 *   node scripts/i18n/extract-strings.mjs --prune        # drop stale keys from zh-CN.json not found in src (keeps _keep keys)
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const WEB_SRC = path.join(REPO_ROOT, 'apps/web/src');
const ZH_DICT_PATH = path.join(WEB_SRC, 'i18n/zh-CN.json');
const IGNORE_PATH = path.join(WEB_SRC, 'i18n/ignore.json');

const UI_ATTR_NAMES = new Set([
  'title',
  'label',
  'placeholder',
  'message',
  'description',
  'aria-label',
  'confirmLabel',
  'cancelLabel',
  'emptyMessage',
  'hint',
  'subtitle',
  'heading',
  'helperText',
  'tooltip',
  'alt',
  'actionLabel',
  'triggerLabel',
  'buttonLabel',
]);

const UI_PROP_NAMES = new Set([
  'label',
  'title',
  'description',
  'message',
  'placeholder',
  'hint',
  'tooltip',
  'heading',
  'subtitle',
  'emptyMessage',
  'confirmText',
  'confirmLabel',
  'cancelText',
  'cancelLabel',
  'actionLabel',
  'header',
  'shortLabel',
  'group',
  'category',
  'summary',
  'verb',
  'past',
  'present',
  'buttonLabel',
  'ariaLabel',
]);

const LOWERCASE_UI_WORDS = new Set([
  'online',
  'offline',
  'running',
  'stopped',
  'paused',
  'suspended',
  'unknown',
  'healthy',
  'degraded',
  'template',
  'migrating',
  'pending',
  'active',
  'inactive',
  'enabled',
  'disabled',
  'available',
  'unavailable',
  'shared',
  'local',
  'yes',
  'no',
  'none',
  'never',
  'default',
  'auto',
  'manual',
  'static',
  'comfortable',
  'compact',
  'light',
  'dark',
  'system',
  'hour',
  'day',
  'week',
  'month',
  'year',
  'decade',
  'warning',
  'error',
  'info',
  'critical',
  'ok',
]);

const SKIP_EXACT = new Set([
  'Proxion',
  'PROXION',
  'Proxmox',
  'Proxmox VE',
  'Proxmox Backup Server',
  'noVNC',
  'xterm.js',
  'root@pam',
  'CPU',
  'CPUs',
  'RAM',
  'GPU',
  'VNC',
  'SPICE',
  'SSH',
  'TLS',
  'SSL',
  'HTTP',
  'HTTPS',
  'TCP',
  'UDP',
  'ICMP',
  'IP',
  'IPv4',
  'IPv6',
  'MAC',
  'VLAN',
  'MTU',
  'DNS',
  'DHCP',
  'SLAAC',
  'CIDR',
  'NAT',
  'SDN',
  'NFS',
  'SMB',
  'CIFS',
  'SMB/CIFS',
  'LVM',
  'LVM-Thin',
  'ZFS',
  'Ceph',
  'iSCSI',
  'PBS',
  'ISO',
  'EFI',
  'TPM',
  'TPM 2.0',
  'BIOS',
  'SeaBIOS',
  'OVMF',
  'OVMF (UEFI)',
  'UEFI',
  'SCSI',
  'SATA',
  'IDE',
  'VirtIO',
  'VirtIO SCSI',
  'VirtIO SCSI single',
  'PCI',
  'USB',
  'QEMU',
  'KVM',
  'LXC',
  'ACPI',
  'RTC',
  'IO',
  'I/O',
  'ID',
  'VMID',
  'CT',
  'VM',
  'VMs',
  'CTs',
  'VM/CT',
  'UPID',
  'RRD',
  'API',
  'URL',
  'JSON',
  'SMTP',
  'STARTTLS',
  'Discord',
  'Slack',
  'ntfy',
  'Gotify',
  'NDP',
  'OK',
  'PAM',
  'PVE',
  'ACL',
  'SAN',
  'SANs',
  'OS',
  'IOMMU',
  'vTPM',
  'VGA',
  'SPICE',
  'q35',
  'i440fx',
  'Ctrl K',
  'Cmd K',
  'Ctrl+Alt+Del',
  'Cloud-Init',
  'vzdump',
  'ebtables',
  'ENABLE',
  'APPLY',
  'UPLOAD',
  'REMOVE',
  'DROP',
  'ACCEPT',
  'REJECT',
  'IN',
  'OUT',
  'FORWARD',
  'GiB',
  'MiB',
  'KiB',
  'TiB',
  'MB',
  'GB',
  'TB',
  'KB',
  'ms',
  's',
  'B/s',
  'KB/s',
  'MB/s',
  'pve',
  'pam',
  'qemu',
  'lxc',
  'rootdir',
  'images',
  'vztmpl',
  'backup',
  'snippets',
  'import',
  'iso',
]);

const TAILWIND_RE =
  /(?:^|\s)(?:flex|grid|block|inline|hidden|relative|absolute|fixed|sticky|items-|justify-|gap-|space-[xy]-|p[xytrbl]?-|m[xytrbl]?-|w-|h-|min-[wh]-|max-[wh]-|size-|text-(?:xs|sm|base|lg|xl|2xl|muted|accent|foreground|background|status|destructive|left|right|center)|font-(?:sans|mono|display|medium|semibold|bold|light|normal|numeric)|bg-|border-|rounded|shadow|ring-|outline-|hover:|focus|dark:|sm:|md:|lg:|xl:|truncate|shrink-|grow|overflow-|cursor-|select-|transition|duration-|z-\d|col-span-|row-span-|opacity-|tracking-|leading-|uppercase|lowercase|capitalize)/;

const HTML_ENTITIES = {
  '&apos;': "'",
  '&#39;': "'",
  '&quot;': '"',
  '&amp;': '&',
  '&lt;': '<',
  '&gt;': '>',
  '&ldquo;': '\u201c',
  '&rdquo;': '\u201d',
  '&lsquo;': '\u2018',
  '&rsquo;': '\u2019',
  '&mdash;': '\u2014',
  '&ndash;': '\u2013',
  '&hellip;': '\u2026',
  '&middot;': '\u00b7',
  '&times;': '\u00d7',
  '&rarr;': '\u2192',
  '&larr;': '\u2190',
  '&nbsp;': ' ',
};

function decodeHtmlEntities(s) {
  return s.replace(/&(?:[a-z]+|#\d+|#x[0-9a-f]+);/gi, (match) => {
    const key = match.toLowerCase();
    if (Object.prototype.hasOwnProperty.call(HTML_ENTITIES, key)) {
      return HTML_ENTITIES[key];
    }
    const dec = key.match(/^&#(\d+);$/);
    if (dec) return String.fromCodePoint(Number(dec[1]));
    const hex = key.match(/^&#x([0-9a-f]+);$/);
    if (hex) return String.fromCodePoint(parseInt(hex[1], 16));
    return match;
  });
}

function normalizeWhitespace(s) {
  return decodeHtmlEntities(s).replace(/\s+/g, ' ').trim();
}

function looksLikeUiString(raw) {
  const s = normalizeWhitespace(raw);
  if (!s || s.length < 2 || s.length > 260) return false;
  if (SKIP_EXACT.has(s)) return false;

  // Must contain at least one ASCII letter
  if (!/[A-Za-z]/.test(s)) return false;
  // Already contains CJK
  if (/[\u4e00-\u9fff]/.test(s)) return false;

  // Reject paths, URLs, emails, mime types, query strings, CSS/Tailwind, regexes, keys, PEM headers, MAC/USB IDs
  if (/^(https?:\/\/|wss?:\/\/|\/|\.\/|\.\.\/|#|@|\$|%)/.test(s)) return false;
  if (/^-----BEGIN |^-----END /.test(s)) return false;
  if (/^[0-9a-f]{2}(?::[0-9a-f]{2}){5}$/i.test(s)) return false; // MAC address example
  if (/^[0-9a-f]{4}:[0-9a-f]{4}$/i.test(s)) return false; // USB vendor:device example
  if (/^[a-z0-9._%+-]+@[a-z0-9.-]+(?:,\s*[a-z0-9._%+-]+@[a-z0-9.-]+)*$/i.test(s)) return false;
  if (/^[a-z0-9_-]+=$/i.test(s) || /^[a-z0-9_-]+\/$/.test(s)) return false;
  if (/^[a-z0-9_-]+\/[a-z0-9._+-]+$/i.test(s) && !s.includes(' ')) return false;
  if (/^\.[a-z0-9.]+$/i.test(s)) return false;
  if (/^[0-9]+(?:\.[0-9]+)?\s*(?:px|rem|em|%|ms|s|m|h|d|KB|MB|GB|TB|KiB|MiB|GiB|TiB|MHz|GHz)$/i.test(s)) {
    return false;
  }
  if (/^\d{1,3}(?:\.\d{1,3}){3}(?:\/\d+)?$/.test(s)) return false;
  if (/^[A-Z0-9_]{2,}$/.test(s) && s.includes('_')) return false;
  if (/^[a-z]+[A-Z][A-Za-z0-9]*$/.test(s)) return false; // camelCase identifier
  if (/^[a-z0-9]+(?:[-_.][a-z0-9]+)+$/.test(s)) return false; // kebab-case / snake_case / dot.case
  if (TAILWIND_RE.test(s)) return false;
  if (/^(?:GET|POST|PUT|PATCH|DELETE|HEAD|OPTIONS)$/.test(s)) return false;
  if (/[{}<>[\]\\]|=>|::/.test(s)) return false;

  // Single lowercase word: only keep known status/mode UI words
  if (/^[a-z]+$/.test(s)) {
    return LOWERCASE_UI_WORDS.has(s);
  }

  return true;
}

function walkFiles(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      if (
        entry.name === 'i18n' ||
        entry.name === 'fixtures' ||
        entry.name === '__fixtures__' ||
        entry.name === 'test' ||
        entry.name === 'node_modules'
      ) {
        continue;
      }
      walkFiles(full, out);
    } else if (
      (entry.name.endsWith('.ts') || entry.name.endsWith('.tsx')) &&
      !entry.name.endsWith('.test.ts') &&
      !entry.name.endsWith('.test.tsx') &&
      !entry.name.endsWith('.spec.ts') &&
      !entry.name.endsWith('.spec.tsx') &&
      entry.name !== 'routeTree.gen.ts'
    ) {
      out.push(full);
    }
  }
  return out;
}

function collectStringsFromExpr(expr, sink) {
  if (!expr) return;
  if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
    sink(expr.text);
  } else if (ts.isConditionalExpression(expr)) {
    collectStringsFromExpr(expr.whenTrue, sink);
    collectStringsFromExpr(expr.whenFalse, sink);
  } else if (ts.isBinaryExpression(expr)) {
    if (
      expr.operatorToken.kind === ts.SyntaxKind.BarBarToken ||
      expr.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken ||
      expr.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken
    ) {
      collectStringsFromExpr(expr.left, sink);
      collectStringsFromExpr(expr.right, sink);
    }
  } else if (ts.isParenthesizedExpression(expr)) {
    collectStringsFromExpr(expr.expression, sink);
  }
}

function extractTemplateSkeleton(tpl) {
  let out = tpl.head.text;
  for (const span of tpl.templateSpans) {
    out += '{var}' + span.literal.text;
  }
  return normalizeWhitespace(out);
}

function extractFromFile(filePath, allStrings, templates) {
  const sourceText = fs.readFileSync(filePath, 'utf8');
  const scriptKind = filePath.endsWith('.tsx') ? ts.ScriptKind.TSX : ts.ScriptKind.TS;
  const sf = ts.createSourceFile(filePath, sourceText, ts.ScriptTarget.Latest, true, scriptKind);

  const add = (val) => {
    const norm = normalizeWhitespace(val);
    if (looksLikeUiString(norm)) {
      allStrings.add(norm);
    }
  };

  const addTemplate = (tpl) => {
    const skel = extractTemplateSkeleton(tpl);
    if (
      skel.length >= 4 &&
      skel.length <= 220 &&
      /[A-Za-z]{2,}/.test(skel.replace(/\{var\}/g, '')) &&
      !TAILWIND_RE.test(skel) &&
      !/^(https?:\/\/|\/|#|api|ws)/.test(skel)
    ) {
      templates.add(skel);
    }
  };

  function visit(node) {
    // 1. JSX text
    if (ts.isJsxText(node)) {
      add(node.getText(sf));
    }

    // 2. JSX attributes
    if (ts.isJsxAttribute(node)) {
      const attrName = node.name.getText(sf);
      if (UI_ATTR_NAMES.has(attrName) && node.initializer) {
        if (ts.isStringLiteral(node.initializer)) {
          add(node.initializer.text);
        } else if (ts.isJsxExpression(node.initializer) && node.initializer.expression) {
          collectStringsFromExpr(node.initializer.expression, add);
          if (ts.isTemplateExpression(node.initializer.expression)) {
            addTemplate(node.initializer.expression);
          }
        }
      }
    }

    // 3. JSX expression children (skip attribute expressions already handled)
    if (
      ts.isJsxExpression(node) &&
      node.expression &&
      !ts.isJsxAttribute(node.parent)
    ) {
      collectStringsFromExpr(node.expression, add);
      if (ts.isTemplateExpression(node.expression)) {
        addTemplate(node.expression);
      }
    }

    // 4. Object property assignments with UI keys
    if (ts.isPropertyAssignment(node)) {
      const propName = ts.isIdentifier(node.name)
        ? node.name.text
        : ts.isStringLiteral(node.name)
          ? node.name.text
          : '';
      if (UI_PROP_NAMES.has(propName)) {
        collectStringsFromExpr(node.initializer, add);
        if (ts.isTemplateExpression(node.initializer)) {
          addTemplate(node.initializer);
        }
      }
    }

    // 5. Record<..., string> label maps (const FOO_LABELS = { ... })
    if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name)) {
      const name = node.name.text;
      if (
        /(?:LABELS|TITLES|MESSAGES|DESCRIPTIONS|HEADERS|NAMES|COPY|TEXTS|OPTIONS|ITEMS|TABS|COLUMNS|STEPS)$/i.test(
          name,
        ) &&
        node.initializer
      ) {
        const collectDeep = (n) => {
          if (ts.isStringLiteral(n) || ts.isNoSubstitutionTemplateLiteral(n)) {
            add(n.text);
          } else if (ts.isTemplateExpression(n)) {
            addTemplate(n);
          } else if (ts.isPropertyAssignment(n)) {
            const k = ts.isIdentifier(n.name) ? n.name.text : '';
            if (k !== 'id' && k !== 'key' && k !== 'value' && k !== 'to' && k !== 'icon' && k !== 'className') {
              collectDeep(n.initializer);
            }
          } else {
            ts.forEachChild(n, collectDeep);
          }
        };
        collectDeep(node.initializer);
      }
    }

    // 6. toast.*(...) and setError(...) calls
    if (ts.isCallExpression(node)) {
      const exprText = node.expression.getText(sf);
      if (
        exprText === 'toast' ||
        /^toast\.(?:success|error|info|warning|message|loading)$/.test(exprText) ||
        exprText === 'setError' ||
        exprText === 'setFormError'
      ) {
        const firstArg = node.arguments[0];
        if (firstArg) {
          collectStringsFromExpr(firstArg, add);
          if (ts.isTemplateExpression(firstArg)) {
            addTemplate(firstArg);
          }
        }
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sf);
}

function loadJson(filePath, fallback) {
  if (!fs.existsSync(filePath)) return fallback;
  return JSON.parse(fs.readFileSync(filePath, 'utf8'));
}

export function extractAll() {
  const files = walkFiles(WEB_SRC);
  const allStrings = new Set();
  const templates = new Set();
  for (const f of files) {
    extractFromFile(f, allStrings, templates);
  }

  const dict = loadJson(ZH_DICT_PATH, {});
  const ignore = new Set(loadJson(IGNORE_PATH, []));

  const all = [...allStrings].sort((a, b) => a.localeCompare(b));
  const untranslated = all.filter((s) => !Object.prototype.hasOwnProperty.call(dict, s) && !ignore.has(s));

  return {
    fileCount: files.length,
    all,
    untranslated,
    templates: [...templates].sort((a, b) => a.localeCompare(b)),
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = new Set(process.argv.slice(2));
  const result = extractAll();

  if (args.has('--json')) {
    console.log(JSON.stringify(result, null, 2));
  } else if (args.has('--untranslated')) {
    console.log(JSON.stringify(result.untranslated, null, 2));
  } else if (args.has('--templates')) {
    console.log(JSON.stringify(result.templates, null, 2));
  } else {
    console.log(
      `Scanned ${result.fileCount} files: ${result.all.length} UI strings, ${result.untranslated.length} untranslated, ${result.templates.length} template strings.`,
    );
  }
}
