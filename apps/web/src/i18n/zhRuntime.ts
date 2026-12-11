/**
 * Zero-conflict runtime Simplified Chinese (zh-CN) localization layer for Proxion.
 *
 * Design goals:
 * - Only requires a single side-effect import in `apps/web/src/main.tsx` so upstream
 *   merges stay virtually conflict-free across releases.
 * - React 19 safe: only updates existing Text node values (`node.nodeValue`) and safe
 *   attributes (`placeholder`, `title`, `aria-label`) in place; never replaces/wraps
 *   DOM nodes inside `#root`.
 * - Preserves exact originals in WeakMaps so switching between 中文 and EN is instant
 *   and lossless without reloading the page.
 * - Skips technical containers (`<code>`, `<pre>`, `<kbd>`, `.xterm`, `<canvas>`, etc.)
 *   so console terminals, task logs, VMs/hostnames, and user inputs stay untouched.
 */

import rawDict from './zh-CN.json';
import { DYNAMIC_PATTERNS } from './patterns';

export type Locale = 'zh-CN' | 'en';

const STORAGE_KEY = 'proxion.locale';
const TOGGLE_ID = 'proxion-i18n-toggle';
const STYLE_ID = 'proxion-i18n-style';
const TRANSLATABLE_ATTRS = ['placeholder', 'title', 'aria-label'] as const;
const SKIP_TAG_NAMES = new Set(['SCRIPT', 'STYLE', 'CODE', 'PRE', 'KBD', 'SAMP', 'VAR', 'NOSCRIPT', 'SVG', 'CANVAS', 'TEXTAREA']);

const DICT: Record<string, string> = rawDict as Record<string, string>;

// Secondary normalized lookup for curly apostrophes/quotes differences
const NORMALIZED_DICT = new Map<string, string>();
for (const [k, v] of Object.entries(DICT)) {
  const norm = normalizeKey(k);
  if (!NORMALIZED_DICT.has(norm)) {
    NORMALIZED_DICT.set(norm, v);
  }
}

const originalTextMap = new WeakMap<Text, string>();
const translatedTextMap = new WeakMap<Text, string>();
const originalAttrMap = new WeakMap<Element, Map<string, string>>();
const translatedAttrMap = new WeakMap<Element, Map<string, string>>();

let currentLocale: Locale = readInitialLocale();
let observer: MutationObserver | null = null;
let scheduled = false;
const dirtyNodes = new Set<Node>();

function normalizeKey(s: string): string {
  return s
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201c\u201d]/g, '"')
    .replace(/\s+/g, ' ')
    .trim();
}

function readInitialLocale(): Locale {
  if (typeof window === 'undefined') return 'zh-CN';
  try {
    const saved = window.localStorage.getItem(STORAGE_KEY);
    if (saved === 'en' || saved === 'zh-CN') return saved;
  } catch {
    // ignore storage errors
  }
  return 'zh-CN';
}

function saveLocale(locale: Locale): void {
  try {
    window.localStorage.setItem(STORAGE_KEY, locale);
  } catch {
    // ignore storage errors
  }
}

export function translateString(raw: string): string {
  if (!raw) return raw;
  const trimmed = raw.trim();
  if (!trimmed || !/[A-Za-z]/.test(trimmed)) return raw;

  const exact = DICT[trimmed] ?? NORMALIZED_DICT.get(normalizeKey(trimmed));
  let translated: string | null = exact ?? null;

  if (translated === null) {
    const collapsed = trimmed.replace(/\s+/g, ' ');
    for (const [re, formatter] of DYNAMIC_PATTERNS) {
      const m = collapsed.match(re);
      if (m) {
        translated = formatter(...m.map((s) => s ?? ''));
        break;
      }
    }
  }

  if (translated === null || translated === trimmed) return raw;

  // Preserve leading/trailing whitespace so inline JSX spacing stays intact
  const leading = raw.match(/^\s*/)?.[0] ?? '';
  const trailing = raw.match(/\s*$/)?.[0] ?? '';
  return `${leading}${translated}${trailing}`;
}

function shouldSkipElement(el: Element | null): boolean {
  let cur: Element | null = el;
  while (cur) {
    if (SKIP_TAG_NAMES.has(cur.tagName)) return true;
    if (cur.id === TOGGLE_ID) return true;
    if (cur.hasAttribute('data-no-translate')) return true;
    if (cur.classList?.contains('xterm') || cur.classList?.contains('font-mono')) {
      return true;
    }
    cur = cur.parentElement;
  }
  return false;
}

function processTextNode(node: Text): void {
  const parent = node.parentElement;
  if (!parent || shouldSkipElement(parent)) return;

  const current = node.nodeValue ?? '';
  if (!current.trim()) return;

  if (currentLocale === 'en') {
    const orig = originalTextMap.get(node);
    const lastTranslated = translatedTextMap.get(node);
    if (orig !== undefined && current === lastTranslated) {
      node.nodeValue = orig;
    }
    return;
  }

  // If React updated this node with new English text, refresh its original snapshot
  const lastTranslated = translatedTextMap.get(node);
  if (lastTranslated !== undefined && current === lastTranslated) {
    return;
  }

  const source = current;
  const next = translateString(source);
  if (next !== source) {
    originalTextMap.set(node, source);
    translatedTextMap.set(node, next);
    node.nodeValue = next;
  }
}

function processAttributes(el: Element): void {
  if (shouldSkipElement(el)) return;

  for (const attr of TRANSLATABLE_ATTRS) {
    if (!el.hasAttribute(attr)) continue;
    const current = el.getAttribute(attr);
    if (!current) continue;

    let origMap = originalAttrMap.get(el);
    let transMap = translatedAttrMap.get(el);

    if (currentLocale === 'en') {
      const orig = origMap?.get(attr);
      const lastTranslated = transMap?.get(attr);
      if (orig !== undefined && current === lastTranslated) {
        el.setAttribute(attr, orig);
      }
      continue;
    }

    if (transMap?.get(attr) === current) continue;

    const next = translateString(current);
    if (next !== current) {
      if (!origMap) {
        origMap = new Map();
        originalAttrMap.set(el, origMap);
      }
      if (!transMap) {
        transMap = new Map();
        translatedAttrMap.set(el, transMap);
      }
      origMap.set(attr, current);
      transMap.set(attr, next);
      el.setAttribute(attr, next);
    }
  }
}

function walkSubtree(root: Node): void {
  if (root.nodeType === Node.TEXT_NODE) {
    processTextNode(root as Text);
    return;
  }
  if (root.nodeType !== Node.ELEMENT_NODE && root.nodeType !== Node.DOCUMENT_FRAGMENT_NODE) {
    return;
  }

  if (root.nodeType === Node.ELEMENT_NODE) {
    const el = root as Element;
    if (shouldSkipElement(el)) return;
    processAttributes(el);
  }

  const walker = document.createTreeWalker(root, NodeFilter.SHOW_ELEMENT | NodeFilter.SHOW_TEXT);
  let cur: Node | null = walker.nextNode();
  while (cur) {
    if (cur.nodeType === Node.TEXT_NODE) {
      processTextNode(cur as Text);
    } else if (cur.nodeType === Node.ELEMENT_NODE) {
      processAttributes(cur as Element);
    }
    cur = walker.nextNode();
  }
}

function flushDirty(): void {
  scheduled = false;
  if (dirtyNodes.size === 0) return;
  const batch = Array.from(dirtyNodes);
  dirtyNodes.clear();

  // Pause observer while mutating DOM to avoid re-entrant mutation loops
  observer?.disconnect();
  try {
    for (const node of batch) {
      if (node.isConnected) {
        walkSubtree(node);
      }
    }
  } finally {
    startObserver();
  }
}

function scheduleNode(node: Node): void {
  dirtyNodes.add(node);
  if (!scheduled) {
    scheduled = true;
    queueMicrotask(flushDirty);
  }
}

function startObserver(): void {
  if (!observer || !document.body) return;
  observer.observe(document.body, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true,
    attributeFilter: [...TRANSLATABLE_ATTRS],
  });
}

function injectCjkStyles(): void {
  if (document.getElementById(STYLE_ID)) return;
  const style = document.createElement('style');
  style.id = STYLE_ID;
  style.textContent = `
html[lang="zh-CN"] body {
  font-size-adjust: none;
  font-family: "Open Sans Variable", "PingFang SC", "Hiragino Sans GB", "Microsoft YaHei", "Noto Sans SC", system-ui, sans-serif;
}
#${TOGGLE_ID} {
  position: fixed;
  right: 14px;
  bottom: 14px;
  z-index: 60;
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 4px 10px;
  border-radius: 9999px;
  border: 1px solid var(--border, rgba(161, 161, 170, 0.35));
  background: var(--card, rgba(24, 24, 27, 0.92));
  color: var(--foreground, #f4f4f5);
  font-size: 12px;
  line-height: 1.2;
  cursor: pointer;
  box-shadow: 0 2px 8px rgba(0, 0, 0, 0.18);
  backdrop-filter: blur(6px);
  opacity: 0.78;
  transition: opacity 0.15s ease, border-color 0.15s ease;
}
#${TOGGLE_ID}:hover {
  opacity: 1;
  border-color: var(--accent, #2dd4bf);
}
`;
  document.head.appendChild(style);
}

function updateToggleButton(): void {
  const btn = document.getElementById(TOGGLE_ID);
  if (!btn) return;
  btn.textContent = currentLocale === 'zh-CN' ? '中 / EN' : 'EN / 中';
  btn.title = currentLocale === 'zh-CN' ? 'Switch interface to English' : '切换界面为简体中文';
}

function mountLanguageToggle(): void {
  if (document.getElementById(TOGGLE_ID) || !document.body) return;
  const btn = document.createElement('button');
  btn.id = TOGGLE_ID;
  btn.type = 'button';
  btn.setAttribute('data-no-translate', 'true');
  btn.addEventListener('click', () => {
    setLocale(currentLocale === 'zh-CN' ? 'en' : 'zh-CN');
  });
  document.body.appendChild(btn);
  updateToggleButton();
}

export function setLocale(locale: Locale): void {
  currentLocale = locale;
  saveLocale(locale);
  document.documentElement.lang = locale;
  updateToggleButton();
  if (document.body) {
    observer?.disconnect();
    try {
      walkSubtree(document.body);
    } finally {
      startObserver();
    }
  }
}

export function initZhRuntime(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;
  document.documentElement.lang = currentLocale;

  const boot = () => {
    injectCjkStyles();
    mountLanguageToggle();

    observer = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'characterData') {
          scheduleNode(m.target);
        } else if (m.type === 'attributes') {
          scheduleNode(m.target);
        } else if (m.type === 'childList') {
          for (const added of m.addedNodes) {
            scheduleNode(added);
          }
        }
      }
    });

    if (document.body) {
      walkSubtree(document.body);
      startObserver();
    }
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot, { once: true });
  } else {
    boot();
  }
}

if (!(import.meta.env as { VITEST?: boolean } | undefined)?.VITEST) {
  initZhRuntime();
}
