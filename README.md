# Job Lens 自动收藏

在 BOSS 直聘岗位列表页，按简历评分自动收藏岗位的 Chrome 扩展 + 本地评分服务。

## 当前主流程

```text
已登录的 BOSS 列表页
  → 扩展点开岗位卡片，读取右侧 JD 文本
  → 调用本地评分（matching-v2，简历版配置）
  → 分数 ≥ 阈值才点击「收藏」
  → 记录收藏结果到 outputs/favorite-runs/
```

不发起沟通、不发送任何消息。仅在 BOSS 岗位列表页生效，只作用于当前页面上显示的岗位。

## 功能

- **岗位卡片右上角分数角标**：过阈值绿色 ✓、未过红色、无分灰色
- **列表滚动居中**：打开岗位时，卡片在列表中居中显示
- **从当前岗位开始**：点开始时从右侧详情面板当前显示的岗位起遍历
- **分数阈值**：扩展弹窗中填写（0–100，默认 80）
- **去重**：已收藏的岗位跨轮次跳过；已收藏的岗位不会点成取消收藏
- **随机停顿**：每个岗位之间约 5–12 秒

## 目录

```text
capture-extension/      Chrome 扩展（自动收藏、评分角标）
scripts/
  favorite-bridge.mjs  本地 HTTP 桥接（接收扩展请求、调用评分、存批次）
  favorite-control.mjs         控制命令（收藏 start/stop/status）
  score-job-json.py       单岗位评分入口（扩展调用）
  matching_v2.py          评分引擎
  product_directions.py   产品方向分类
  jd_text.py              JD 切分、方向推断（评分用）
  lib/favorite-store.mjs     批次存储
config/matching-v2/     评分配置（简历版偏好 + 算法维度）
tests/                  JS + Python 测试
outputs/                本地收藏批次（不纳入 Git）
```

## 使用

### 1. 启动本地桥接

```bash
pnpm run bridge
```

### 2. 加载扩展

Chrome → `chrome://extensions` → 开启「开发者模式」→「加载已解压的扩展程序」→ 选择 `capture-extension/`。

### 3. 打开 BOSS 岗位列表页

`https://www.zhipin.com/web/geek/jobs`（需已登录）。

### 4. 开始收藏

在扩展弹窗中填入收藏数量与分数阈值，点「开始收藏」。

或使用控制命令：

```bash
pnpm run favorite:start -- --limit 20 --threshold 80
pnpm run favorite:status
pnpm run favorite:stop
```

## 评分模型（简历版）

配置：`config/matching-v2/preferences.resume-pm.json`

| 维度 | 权重 | 判定 |
| --- | --- | --- |
| 方向匹配 `direction_fit` | 30 | 交易/履约/用户增长/本地生活/LBS/出行 = 优先；AI应用/内容产品/策略/用户产品 = 相邻；B端产品/数据产品 = 排除 |
| 岗位职责匹配 `responsibility_fit` | 60 | 按岗位职责文本命中 5 类能力分组：≥5 类 high、≥3 类 medium、≥1 类 low |
| 地点 `city_fit` | 10 | 上海 = 匹配，其他 = 不匹配 |

其余维度权重为 0，不参与计分。该模型**不设推荐结论标签**，只输出 0–100 的分数；是否收藏由扩展弹窗中填写的分数阈值决定。

## 收藏结果

写入 `outputs/favorite-runs/<run-id>/manifest.json`，每个岗位记录 `result.state`：`favorited` / `already` / `below_threshold` / `no_favorite_button` / `favorite_unconfirmed` / `detail_not_loaded` / `error`，以及 `score`、`threshold`。

## 开发环境

- macOS
- Node.js `>=22.13.0`
- Python 3（项目自带 `.venv`）
- Chrome，已登录 BOSS 直聘

安装依赖：

```bash
pnpm install
python3 -m venv .venv
.venv/bin/pip install pypdf
```

## 测试

```bash
node --test tests/*.test.mjs
PYTHONPATH=. .venv/bin/python tests/test_matching_v2.py
```

ESLint：

```bash
pnpm run lint
```
