# Proxion 简体中文自动同步 Fork 说明

本仓库是 [C2Tech-sys/proxion](https://github.com/C2Tech-sys/proxion) 的简体中文自动维护 Fork，采用**极简侵入运行时汉化层 + GitHub Actions 自动同步/增量翻译/镜像构建**方案：

- **零冲突同步设计**：仅在 `apps/web/src/main.tsx` 增加 1 行入口导入，其余全部独立位于 `apps/web/src/i18n/`、`scripts/i18n/` 与 `.github/workflows/zh-sync-and-release.yml`，上游升级几乎不会冲突，且不破坏上游 800+ 单元测试与零告警 ESLint 门禁。
- **实时语言切换**：默认简体中文（`zh-CN`），右下角悬浮 `中 / EN` 按钮支持无刷新即时切换并记忆在浏览器 `localStorage`。
- **跳过技术区域**：自动跳过 `<code>`、`<pre>`、`<kbd>`、`.xterm` 终端、noVNC `<canvas>` 与输入框值，避免误译主机名、IP、路径、日志和终端内容。

## GitHub Actions 自动化流水线

工作流文件：`.github/workflows/zh-sync-and-release.yml`

- **触发方式**：
  - 每 6 小时定时检查上游 `C2Tech-sys/proxion` 更新
  - 手动触发（Actions → `Sync Upstream, Auto-Translate zh-CN & Build Image` → `Run workflow`）
  - 推送修改 `apps/web/src/i18n/**`、`scripts/i18n/**`、`Dockerfile` 等文件时自动构建
- **执行流程**：
  1. 拉取并合并上游 `upstream/main`
  2. 运行 `node scripts/i18n/extract-strings.mjs` 扫描新增英文文案
  3. 运行 `node scripts/i18n/auto-translate.mjs` 增量翻译新增条目并回写 `apps/web/src/i18n/zh-CN.json`
  4. 执行 `pnpm build`、`pnpm typecheck`、`pnpm exec eslint . --max-warnings 0`
  5. 构建并推送镜像至 `ghcr.io/yichen11818/proxion:latest`、`ghcr.io/yichen11818/proxion:<version>-zh`

## 可选 Secrets 配置（均非必填）

| Secret 名称 | 用途 | 默认行为 |
| --- | --- | --- |
| `TRANSLATE_API_KEY` | 自定义 OpenAI 兼容翻译 API Key | 未配置时自动回退到 GitHub Models（`GITHUB_TOKEN`） |
| `TRANSLATE_API_URL` | 自定义接口地址（如 DeepSeek / NewAPI `/v1/chat/completions`） | `https://api.openai.com/v1/chat/completions` |
| `TRANSLATE_MODEL` | 自定义翻译模型名 | `gpt-4.1-mini` |
| `SYNC_PAT` | 具备 `repo` + `workflow` 权限的 PAT | 未配置时使用 `GITHUB_TOKEN`（若上游改动 `.github/workflows/` 则自动保留本仓库工作流避免 push 被拒） |

## Docker 使用

```yaml
services:
  proxion:
    image: ghcr.io/yichen11818/proxion:latest
```

更新到最新版本：

```bash
docker compose pull && docker compose up -d
```
