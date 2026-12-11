#!/usr/bin/env node
/**
 * Incrementally translates newly discovered English UI strings in apps/web/src
 * into apps/web/src/i18n/zh-CN.json.
 *
 * Backends (checked in priority order):
 *   1. Custom OpenAI-compatible API:
 *        TRANSLATE_API_KEY (required)
 *        TRANSLATE_API_URL (default: https://api.openai.com/v1/chat/completions)
 *        TRANSLATE_MODEL   (default: gpt-4.1-mini)
 *   2. GitHub Models (built into GitHub Actions when `models: read` is granted):
 *        GITHUB_TOKEN
 *        Endpoint: https://models.github.ai/inference/chat/completions
 *        Models tried: openai/gpt-4.1-mini -> openai/gpt-4o-mini
 *
 * Flags:
 *   --batch-size N   strings per LLM request (default 60)
 *   --dry-run        print what would be translated without writing
 *   --strict         exit non-zero if translation fails or untranslated keys remain
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { extractAll } from './extract-strings.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(__dirname, '../..');
const I18N_DIR = path.join(REPO_ROOT, 'apps/web/src/i18n');
const ZH_DICT_PATH = path.join(I18N_DIR, 'zh-CN.json');
const UNTRANSLATED_PATH = path.join(I18N_DIR, 'untranslated.json');

const SYSTEM_PROMPT = `You are a professional Simplified Chinese (zh-CN) localization engineer for Proxion, a modern Proxmox VE virtualization management web console.

Translate the input JSON object's values (which equal the English UI keys) into concise, idiomatic Simplified Chinese suitable for a Proxmox VE / VMware vSphere-style operations console.

Rules:
1. Return ONLY a valid JSON object mapping each exact input key to its Simplified Chinese translation. Do not add, remove, or alter any key.
2. Follow standard Proxmox VE Chinese terminology:
   - Datacenter -> 数据中心
   - Node -> 节点
   - Guest / Guests -> 虚拟机与容器 / 实例
   - Virtual machine / VM -> 虚拟机
   - Container / CT -> 容器
   - Storage / Datastore -> 存储
   - Inventory -> 资源树
   - Dashboard -> 仪表盘
   - Summary -> 摘要
   - Monitor -> 监控
   - Hardware -> 硬件
   - Options -> 选项
   - Snapshots -> 快照
   - Backups -> 备份
   - Firewall -> 防火墙
   - Tasks -> 任务
   - Console -> 控制台
   - Shell / Terminal -> 终端
   - Preferences -> 偏好设置
   - Pools -> 资源池
   - Clone -> 克隆
   - Migrate -> 迁移
   - Template -> 模板
   - Running -> 运行中, Stopped -> 已停止, Paused -> 已暂停, Online -> 在线, Offline -> 离线
   - Healthy -> 健康, Degraded -> 异常, Unknown -> 未知
   - Start -> 启动, Shut down -> 关机, Stop -> 强制停止, Reboot -> 重启, Pause -> 暂停, Resume -> 恢复, Reset -> 重置
3. Keep technical terms/acronyms/identifiers in English: Proxmox, Proxion, PVE, PBS, CPU, RAM, GPU, VNC, noVNC, SPICE, SSH, TLS, SSL, HTTP, HTTPS, IP, IPv4, IPv6, MAC, VLAN, MTU, DNS, DHCP, SLAAC, CIDR, NAT, SDN, NFS, SMB, CIFS, LVM, LVM-Thin, ZFS, Ceph, iSCSI, ISO, EFI, TPM, BIOS, SeaBIOS, OVMF, SCSI, SATA, IDE, VirtIO, PCI, USB, QEMU, KVM, LXC, ACPI, RTC, IO, I/O, VMID, UPID, RRD, API, URL, JSON, SMTP, Discord, Slack, ntfy, Gotify, Cloud-Init, vzdump, ebtables, IOMMU, ACL, PAM, SAN.
4. Keep trailing ellipsis ("…" or "...") and keep button/table labels concise so UI layout stays clean.
5. If a string is strictly a technical value/code token/example (like "root@pam", "pve", "192.168.1.1"), keep it as-is.`;

function parseArgs(argv) {
  const opts = { batchSize: 60, dryRun: false, strict: false };
  for (let i = 0; i < argv.length; i += 1) {
    if (argv[i] === '--batch-size' && argv[i + 1]) {
      opts.batchSize = Math.max(1, Number(argv[i + 1]) || 60);
      i += 1;
    } else if (argv[i] === '--dry-run') {
      opts.dryRun = true;
    } else if (argv[i] === '--strict') {
      opts.strict = true;
    }
  }
  return opts;
}

function resolveBackends() {
  const backends = [];
  if (process.env.TRANSLATE_API_KEY) {
    backends.push({
      name: 'custom-openai',
      url: process.env.TRANSLATE_API_URL || 'https://api.openai.com/v1/chat/completions',
      apiKey: process.env.TRANSLATE_API_KEY,
      models: [process.env.TRANSLATE_MODEL || 'gpt-4.1-mini'],
    });
  }
  if (process.env.GITHUB_TOKEN) {
    backends.push({
      name: 'github-models',
      url: 'https://models.github.ai/inference/chat/completions',
      apiKey: process.env.GITHUB_TOKEN,
      models: ['openai/gpt-4.1-mini', 'openai/gpt-4o-mini'],
    });
  }
  return backends;
}

function extractJsonObject(rawText) {
  const trimmed = rawText.trim();
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : trimmed;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('Model response did not contain a JSON object');
  }
  return JSON.parse(candidate.slice(start, end + 1));
}

async function translateBatch(batch, backends) {
  const payloadObj = Object.fromEntries(batch.map((k) => [k, k]));
  let lastError = null;

  for (const backend of backends) {
    for (const model of backend.models) {
      try {
        const res = await fetch(backend.url, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${backend.apiKey}`,
          },
          body: JSON.stringify({
            model,
            temperature: 0.1,
            response_format: { type: 'json_object' },
            messages: [
              { role: 'system', content: SYSTEM_PROMPT },
              {
                role: 'user',
                content: `Translate the values of this JSON object to Simplified Chinese:\n${JSON.stringify(payloadObj, null, 2)}`,
              },
            ],
          }),
        });

        if (!res.ok) {
          const text = await res.text().catch(() => '');
          throw new Error(`${backend.name} (${model}) HTTP ${res.status}: ${text.slice(0, 200)}`);
        }

        const data = await res.json();
        const content = data?.choices?.[0]?.message?.content;
        if (typeof content !== 'string' || !content.trim()) {
          throw new Error(`${backend.name} (${model}) returned empty content`);
        }

        const parsed = extractJsonObject(content);
        const accepted = {};
        for (const key of batch) {
          const val = parsed[key];
          if (typeof val === 'string' && val.trim().length > 0) {
            accepted[key] = val.trim();
          }
        }
        return { accepted, backend: `${backend.name}:${model}` };
      } catch (err) {
        lastError = err;
        console.warn(`[auto-translate] ${err.message}`);
      }
    }
  }

  throw lastError ?? new Error('No translation backend configured');
}

function writeSortedJson(filePath, obj) {
  const sorted = Object.fromEntries(
    Object.entries(obj).sort(([a], [b]) => a.localeCompare(b)),
  );
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(sorted, null, 2) + '\n', 'utf8');
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const { all, untranslated } = extractAll();
  console.log(`[auto-translate] Total UI strings: ${all.length}, untranslated: ${untranslated.length}`);

  if (untranslated.length === 0) {
    if (fs.existsSync(UNTRANSLATED_PATH) && !opts.dryRun) {
      fs.rmSync(UNTRANSLATED_PATH);
    }
    console.log('[auto-translate] Everything is already translated.');
    return;
  }

  const backends = resolveBackends();
  if (backends.length === 0) {
    console.warn('[auto-translate] No TRANSLATE_API_KEY or GITHUB_TOKEN found; skipping AI translation.');
    if (!opts.dryRun) {
      fs.writeFileSync(UNTRANSLATED_PATH, JSON.stringify(untranslated, null, 2) + '\n', 'utf8');
    }
    if (opts.strict) process.exit(1);
    return;
  }

  if (opts.dryRun) {
    console.log('[auto-translate] Dry run; sample untranslated keys:', untranslated.slice(0, 20));
    return;
  }

  const dict = fs.existsSync(ZH_DICT_PATH)
    ? JSON.parse(fs.readFileSync(ZH_DICT_PATH, 'utf8'))
    : {};

  let addedCount = 0;
  let failedBatches = 0;

  for (let i = 0; i < untranslated.length; i += opts.batchSize) {
    const batch = untranslated.slice(i, i + opts.batchSize);
    const batchNum = Math.floor(i / opts.batchSize) + 1;
    const totalBatches = Math.ceil(untranslated.length / opts.batchSize);
    try {
      const { accepted, backend } = await translateBatch(batch, backends);
      for (const [k, v] of Object.entries(accepted)) {
        dict[k] = v;
        addedCount += 1;
      }
      console.log(
        `[auto-translate] Batch ${batchNum}/${totalBatches} (${backend}): +${Object.keys(accepted).length}/${batch.length}`,
      );
      writeSortedJson(ZH_DICT_PATH, dict);
    } catch (err) {
      failedBatches += 1;
      console.warn(`[auto-translate] Batch ${batchNum}/${totalBatches} failed: ${err.message}`);
    }
  }

  const after = extractAll();
  if (after.untranslated.length > 0) {
    fs.writeFileSync(UNTRANSLATED_PATH, JSON.stringify(after.untranslated, null, 2) + '\n', 'utf8');
    console.warn(`[auto-translate] Remaining untranslated strings: ${after.untranslated.length}`);
  } else if (fs.existsSync(UNTRANSLATED_PATH)) {
    fs.rmSync(UNTRANSLATED_PATH);
  }

  console.log(`[auto-translate] Done. Added ${addedCount} translations; remaining ${after.untranslated.length}.`);
  if (opts.strict && (failedBatches > 0 || after.untranslated.length > 0)) {
    process.exit(1);
  }
}

main().catch((err) => {
  console.error('[auto-translate] Fatal error:', err);
  process.exit(1);
});
