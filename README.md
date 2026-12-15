# Job Lens / 职位雷达

面向上海产品经理岗位的 OCR 采集、JD 结构化、岗位匹配和投递决策工作台。

## 在线网站

GitHub Pages 公开地址：**[smilingroy.github.io/jobSeeking](https://smilingroy.github.io/jobSeeking/)**

项目仓库：[github.com/SmilingRoy/jobSeeking](https://github.com/SmilingRoy/jobSeeking)

网站只展示已识别到完整 JD 的岗位。岗位卡片保留标题、公司、薪资、经验、地区、匹配分、推荐结论、岗位职责、任职要求、采集新鲜度和 BOSS 投递链接。

## 发布流程

推送到 `main` 分支后，GitHub Actions 自动构建并发布 GitHub Pages，工作流位于 `.github/workflows/deploy-github-pages.yml`。

`main` 的上游已设为 `github/main`，日常发布只需：

```bash
git add -A
git commit -m "<说明>"
git push          # 等价于 git push github main，自动触发部署
```

仓库中的 `sites` remote 指向旧的 ChatGPT Sites 备用地址，令牌已失效且不再维护，**不要推送**。
`githooks/pre-push` 会拦截误推；克隆后执行一次即可启用：

```bash
git config core.hooksPath githooks
```

## 当前主流程

项目以 BOSS 直聘列表页 OCR 采集为主，不把搜索 API 作为主数据来源。

```text
已登录的 BOSS 列表页
  → 点击左侧岗位卡片
  → 等待右侧 JD 面板更新
  → 只滚动右侧 JD 面板并截图
  → Vision OCR（macOS 本地识别）
  → 卡片信息与 JD 信息 mapping
  → OCR 清洗和规则结构化
  → matching-v2 评分
  → 按岗位 URL 去重合并
  → 写入 data/jobs.json
  → 网站展示
```

采集器不跳转岗位详情页，减少频繁导航触发风控的概率；不读取或上传 Cookie、密码等登录凭据。单个岗位失败不会阻断整批任务。

> **项目不调用任何大模型 API。** OCR 使用 macOS Vision framework，JD 结构化与评分均为本地规则算法，因此更换 AI 账号或模型不影响数据结果。

## 开发环境

- macOS
- Node.js `>=22.13.0`
- pnpm
- Python 3（项目自带 `.venv`，OCR 测试依赖 Pillow）
- 完整 Xcode（`scripts/ocr-vision.swift` 使用 macOS Vision framework）
- Chrome，已登录 BOSS 直聘

安装依赖：

```bash
pnpm install
python3 -m venv .venv
source .venv/bin/activate
python -m pip install --upgrade pip
python -m pip install Pillow
```

项目不依赖 Brave Search 才能运行；搜索 API 相关脚本仅作为备用能力保留。

## OCR 采集

目标页面：

```text
https://www.zhipin.com/web/geek/jobs
```

1. 在 Chrome 加载 `capture-extension/` 未打包扩展。
2. 打开已登录的 BOSS 岗位列表页。
3. 启动本地 OCR Bridge：

```bash
pnpm run ocr:capture
```

4. 在扩展弹窗中设置采集数量并开始采集，或者使用本地控制命令：

```bash
pnpm run ocr:start -- --limit 30  # 采集 30 个岗位后停止
pnpm run ocr:start                # 持续采集，直到发送停止命令
pnpm run ocr:stop
pnpm run ocr:status
```

控制命令由扩展定时领取，最多约 30 秒生效。长批量采集支持失败重试、页面去重、断点恢复和阶段性冷却；Chrome 需要保持运行，当前标签页需要保持在 BOSS 岗位列表。

### 自动收藏

在 BOSS 岗位列表页，扩展可按当前页面的岗位自动点「收藏」（`.op-btn-like`），不发起沟通、不发送任何消息。仅在 BOSS 岗位列表页生效，只作用于当前页面上显示的岗位。

- 点击前先判断是否已收藏，已收藏会跳过，不会把已收藏点成取消收藏
- 点击后轮询确认收藏状态，未确认的不重复点击并记为失败
- 已收藏的岗位跨轮次去重，记录在扩展本地存储和 `outputs/favorite-runs/` 中
- 每个岗位之间随机停顿（约 5–12 秒），结束一个页面后翻页继续

扩展弹窗中的「自动收藏」区块，或本地控制命令：

```bash
pnpm run favorite:start -- --limit 20   # 收藏 20 个岗位后停止（0 表示持续到列表结束）
pnpm run favorite:status                # 查看收藏进度（新收藏 / 已收藏 / 失败）
```

收藏结果写入 `outputs/favorite-runs/<run-id>/manifest.json`，每个岗位记录 `result.state`：`favorited` / `already` / `no_favorite_button` / `favorite_unconfirmed` / `detail_not_loaded` / `error`。

收藏批次不会写入 `data/jobs.json`，也不会同步到网站（GitHub Pages）；它只记录收藏动作的结果。

每次采集生成独立批次：

```text
outputs/ocr-runs/<run-id>/
  manifest.json
  screenshots/
  ocr/
  jobs-structured.json
  jobs-scored.json
  jobs.json
  review-queue.json
  job-report.md
```

## OCR 处理与评分

批次完成后运行：

```bash
pnpm run ocr:process -- --run outputs/ocr-runs/<run-id>
```

处理步骤包括：

- 图片规范化和 Vision OCR
- OCR 文本去噪、重复页合并和低质量文本识别
- 从左侧岗位卡片 mapping 标题、公司、薪资、经验、学历、地区和链接
- 从右侧 JD mapping 岗位职责和任职要求
- matching-v2 评分和推荐结论
- 按规范化 BOSS URL 去重
- 生成网站使用的数据和报告

也可以直接处理已有 manifest：

```bash
.venv/bin/python scripts/ocr-and-score.py \
  --manifest /path/to/manifest.json \
  --ocr-dir /path/to/card-ocr \
  --detail-ocr-dir /path/to/detail-ocr
```

主要输出：

- `data/jobs-structured.json`：结构化原始层
- `data/jobs-scored.json`：评分层
- `data/jobs.json`：网站展示层

Vision OCR 结果包含文本、置信度和归一化坐标；项目仍兼容旧版纯文本 OCR 文件。

## 信息完整性规则

岗位只有在完整 JD 和职责内容满足质量门槛时，才会进入网站岗位池。公司规模、融资阶段、公司质量、团队质量、岗位新鲜度和融资匹配度是辅助分析维度，不会单独触发“信息不足”。

岗位唯一主键是规范化 BOSS 岗位链接。未知字段使用 `unknown`，不会用缺失内容猜测岗位信息。用户查看状态独立保存，不会被新一轮采集覆盖。

统一岗位合同入口：

```text
scripts/lib/site-job-contract.mjs
```

### 岗位状态与新鲜度

- `job_status` 取值为 `open` / `closed` / `expired` / `unknown`。**没有明确证据时保持 `unknown`**，不会推断为在招。
- `last_verified_at` 取最强证据的时间戳；缺失时回退到 `collected_at`。
- 页面对超过 30 天的岗位显示“待复核”，**这仅提示核实，不等同于岗位已关闭**。

校验网站数据：

```bash
pnpm run validate:data
```

## 网站开发

```bash
pnpm run dev
pnpm run build
pnpm run start
```

网站基于 Vinext、React 和 Cloudflare Workers 兼容运行时构建。托管配置位于 `.openai/hosting.json`，当前不使用 D1 或 R2。

构建结果：

| 产物 | 说明 |
| --- | --- |
| `dist/` | vinext 生产构建（服务端渲染测试依赖） |
| `dist-gh-pages/` | GitHub Pages 静态包；岗位数据拆为独立 chunk，应用代码约 25 KB |

## 测试与质量门禁

全部应为零错误/零失败：

```bash
node --test tests/*.test.mjs          # 全部 JavaScript 测试
npx tsc --noEmit -p tsconfig.json     # 类型检查
pnpm run lint                         # ESLint
pnpm run test:py                      # Python OCR 与 matching 测试
```

说明：

- `tests/rendered-html.test.mjs` 依赖 `dist/`，先执行 `pnpm run build`（`pnpm test` 已自动处理）。
- Python 测试脚本已内置 `.venv/bin/python` 路径，无需手动激活虚拟环境。
- 若报 `ModuleNotFoundError: No module named 'PIL'`，执行 `python3 -m venv .venv && .venv/bin/pip install Pillow`。

编译 Vision OCR：

```bash
swiftc scripts/ocr-vision.swift -o /tmp/ocr-vision
```

## 数据维护脚本

```bash
# 通过统一合同归一化 data/jobs.json（补齐 job_status / last_verified_at，幂等）
pnpm run normalize:data -- --dry-run   # 只预演，不写文件
pnpm run normalize:data

# 重新评分 / 重新分类
pnpm run rescore:data
pnpm run reclassify:directions

# 校验网站数据
pnpm run validate:data
```

> 注意：`normalize:data` 会改写 `data/jobs.json`。若只想保持历史快照不变，请先 `--dry-run` 确认影响范围。

## 浏览器数据迁移

网站首屏读取打包进 bundle 的岗位数据；用户的操作状态（已查看等）单独保存在 `localStorage`。

为避免本地缓存遮蔽新部署的数据，`loadPersisted()` 会在以下任一情况改用新 bundle：

- 数据集内容指纹变化（岗位 ID、结论、分数、方向、在招状态）
- 分类版本、`updated_at` 或岗位数量变化

通过“导入并替换 JSON”执行的手动导入始终保持权威，不会被自动覆盖。

## 目录说明

```text
app/                    网站页面和工作台逻辑
capture-extension/      Chrome OCR 采集扩展
data/                   当前岗位结构化、评分和网站展示数据
docs/                   技术方案与产品问题清单
githooks/pre-push       拦截误推已废弃 remote
scripts/                OCR、采集、mapping、评分和合并脚本
tests/                  JavaScript 和 Python 测试
outputs/                本地采集批次，默认不纳入 Git
worker/                 Cloudflare Worker 入口
.openai/hosting.json    ChatGPT Sites 托管配置
```

更多变更记录见 [CHANGELOG.md](CHANGELOG.md)。
