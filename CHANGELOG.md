# 更新日志

## 2026-12-15

### 项目瘦身（只保留自动收藏主线）

- 删除网站与 GitHub Pages 部署（`app/`、`github-pages/`、`.github/`、`dist*`、构建脚本与配置）
- 删除 276 条历史岗位数据（`data/`）与金标准夹具（`fixtures/`）
- 删除截图 OCR 采集脚本（Vision OCR、`ocr-and-score.py`、`ocr-process.mjs`、`run-ocr-*` 等）
- 删除公开索引采集（`collect-public-index.mjs`、`job-index.mjs`、`run-public-index-worker.mjs`）与站点数据处理脚本
- 删除历史目录：`examples/`、`worker/`、`db/`、`drizzle/`、`launchd/`、`docs/`、`handoff/`、`work/`、`public/`、`build/`
- 删除 TypeScript 配置（`tsconfig.json`、`env.d.ts`）与网站依赖；`package.json` 仅保留 eslint 开发依赖
- 删除旧评分偏好 `preferences.shanghai-pm.json` 与相关测试
- README、README 主体改为「自动收藏」单主线

保留主线：`capture-extension/`、`scripts/ocr-capture-bridge.mjs`、`ocr-control.mjs`、`score-job-json.py`、`matching_v2.py`、`product_directions.py`、`ocr_pipeline_lib.py`、`lib/ocr-capture.mjs`、`config/matching-v2/`。

## 2026-12-10（第二轮巡检修复）

### 数据正确性

- 修复浏览器陈旧数据遮蔽新部署岗位的缺陷：数据集迁移此前只比对时间戳与岗位数，岗位被替换但数量不变时会继续展示旧数据。
- 新增 `datasetFingerprint()` 内容指纹（岗位 ID、推荐结论、分数、方向、在招状态），内容变化即强制刷新，并补充对应回归测试。

### 工程与流程

- `build` / `test` 不再硬编码 `pnpm`，统一通过 `scripts/run-build.mjs` 调用本地 `node_modules/.bin/vinext`。
- Python 测试脚本统一使用 `.venv/bin/python`，无需手动激活虚拟环境。
- `lint` 排除 `dist-gh-pages`、`work`、`outputs` 等构建与本地产物，恢复为零告警。
- 引入 `@cloudflare/workers-types`（对齐 wrangler 4.92 的 peer 要求）与 `env.d.ts`，`tsc --noEmit` 首次零错误。
- 新增 `githooks/pre-push` 拦截误推已废弃的 `sites` remote。

### 清理

- 移除页面中未使用的 `openJob()`。
- 移除采集扩展中未调用的 `loadGlobalSeen()`、`waitForTab()`；popup 定时器在关闭时清理。

## 2026-12-10

### 数据一致性

- 新增 `scripts/normalize-site-data.mjs`（`pnpm run normalize:data`），所有岗位强制经过统一数据合同归一化，支持 `--dry-run` 且幂等。
- 补齐 `job_status` 支持：站点合同与页面可识别该字段，`unknown` 明确表示“平台未确认在招”，不推断为开放。
- 新增 `last_verified_at` 支持，由最强证据时间戳派生；缺失时回退到 `collected_at`。
- 注意：本次未改写 `data/jobs.json` 数据快照（仍为还原后的历史快照，不含上述两个字段）；需要写入时运行 `pnpm run normalize:data`。

### 网站

- 岗位卡片与详情抽屉展示新鲜度（采集天数）与在招状态。
- 新增“采集新鲜度”筛选（近期 / 待复核）；超过 30 天仅提示复核，不等同于已关闭。
- 打包体积优化：岗位数据拆分为独立 chunk，应用代码由 4.3 MB 降至 25 KB，数据 chunk 可独立缓存。

### 工程

- `build:github-pages` 优先使用本地 `node_modules/.bin/vite`，不再依赖 PATH 中的 pnpm。
- `package.json` 补齐 `normalize:data`、`rescore:data`、`reclassify:directions`、`test:js`、`test:py` 脚本，`test:unit` 覆盖全部 JS 测试。
- README 明确 Python 测试需使用 `.venv`（OCR 测试依赖 Pillow），并补充数据维护脚本说明。
- `docs/产品视角-核心待解决问题.md` 曾按实测数据重写；该文档已废弃删除，原先记录的阻塞项以本更新日志为准。

## 2026-09-15

### 岗位网站

- 优化岗位卡片展示，只保留值得投递、优先推荐、可以考虑和不推荐等核心结论。
- 移除信息不足、谨慎评估、验证状态、招聘者、证据置信度和完整 JD 等不必要的界面字段。
- 将个人状态改为查看状态，仅保留“未查看”和“已查看”。
- 优化职责和任职要求的结构化展示，去除 OCR 产生的列表编号和页面噪声。
- 增加 OCR 原始 JD 的清洗与回退解析，优先使用完整 JD 内容修正卡片文本。

### OCR 采集

- 保留 BOSS 列表页右侧 JD 面板采集流程，支持长 JD 的右侧面板滚动截图。
- 增加采集任务的重试、断点恢复、重复页检测和冷却逻辑，适合长批量采集。
- 支持从岗位卡片映射标题、公司、薪资、经验、学历、地区和岗位链接。
- 支持识别并记录猎头/HR 等招聘者信息，供后续筛选使用。
- OCR 结果继续经过结构化、去重和 matching-v2 评分处理。

### 数据与评分

- 当前岗位池保留已获取完整 JD 的上海产品经理岗位数据。
- 公司规模、融资阶段、公司质量、团队质量、岗位新鲜度和融资匹配度不再单独触发“信息不足”。
- 岗位唯一标识统一使用规范化 BOSS 岗位链接，避免重复合并。
- 保留岗位原始链接，支持从网站卡片直接进入 BOSS 投递页面。

### 工程与发布

- 完成 Chrome 扩展、本地 OCR Bridge、OCR 处理入口和相关测试整理。
- 通过 Vinext 生产构建及页面渲染测试。
- 网站已发布到 GPT Sites：<https://job-lens-radar.smilingroy.chatgpt.site>
- 网站访问范围已设置为公开。
