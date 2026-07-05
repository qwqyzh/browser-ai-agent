# Browser AI Agent

Browser AI Agent 是一个面向真实网页任务的浏览器智能体插件。它把 Chrome Extension MV3、网页 DOM 感知、截图/视觉通道、文件上下文、历史记忆和后端 LLM Agent 串成一个闭环，让用户可以用自然语言完成搜索、筛选、预约和复杂表单填写等任务。

项目目标不是做一个只会聊天的侧边栏，而是做一个可以理解网页、规划步骤、调用浏览器能力、执行操作并在关键动作前请求确认的可用浏览器代理。

## 核心能力

| 能力 | 当前实现 |
| --- | --- |
| 查找信息 | 可导航网页、读取页面快照、提取正文、整理搜索结果 |
| 商品筛选 | 可读取列表页、提取卡片信息、结合任务条件做摘要和推荐 |
| 预约服务 | 可识别预约页、表单页、弹窗和多标签页流程 |
| 复杂表单 | 可抽取表单结构，按字段标签批量填写，并回读校验 |
| 文件辅助 | 侧边栏支持上传文本类文件，将内容注入任务上下文 |
| OCR/视觉 | 支持页面截图与 DOM 文本兜底，视觉模型可直接读取截图 |
| 历史系统 | 前端本地保存对话历史，后端维护会话记忆与任务记录 |
| 安全确认 | 登录、支付、删除、提交表单、密码输入等动作强制二次确认 |
| 兼容性 | 默认不启用网络广告拦截，广告过滤收窄到搜索结果页 |

## 设计亮点

### 1. 浏览器插件加后端 Agent 的分层架构

插件负责和浏览器交互，后端负责 LLM 推理、工具选择、会话管理和安全策略。这样既能使用 Chrome 的真实浏览器能力，又能把 API Key、模型调用和复杂推理留在后端。

```mermaid
flowchart LR
  U["用户"] --> S["Side Panel 侧边栏"]
  S --> B["Background Service Worker"]
  B <--> C["Content Script"]
  C --> P["DOM 感知与页面执行"]
  B <--> W["WebSocket"]
  W <--> A["FastAPI 后端 Agent"]
  A --> L["LLM Client"]
  A --> M["Session Memory"]
```

### 2. 以工具协议驱动浏览器任务

后端把浏览器能力抽象成工具，包括 `navigate`、`get_page_snapshot`、`click`、`type_text`、`get_form_schema`、`fill_form`、`read_form_values`、`ocr_page`、`get_tabs`、`switch_tab`、`reload_page` 等。LLM 不直接操作页面，而是通过结构化工具调用完成任务。

这带来三个好处：

- 可观察：每一步动作都有状态和结果。
- 可控：敏感动作可以在工具层统一拦截确认。
- 可扩展：新增 Chrome 能力时，只需要扩展工具和执行器。

### 3. DOM、视觉、文件三路感知

项目不是只依赖 DOM，也不是只依赖截图：

- DOM 感知负责抽取标题、URL、可交互元素、表单、字段标签、选项、弹窗和页面类型。
- OCR/视觉通道负责获取页面截图，并提供 DOM 文本兜底，适合复杂布局、图片化内容和 DOM 不完整的网页。
- 文件通道允许用户上传简历、说明文档、JSON、CSV、HTML 等文本类文件，作为任务上下文参与推理。

### 4. 表单 Schema 作为中间表示

复杂表单不直接让模型猜 CSS 选择器，而是先抽取统一的表单结构：

- 字段标签、分组标签、所在区域
- 输入类型、必填状态、当前值
- 下拉选项、复选框和单选项
- 可回读的填写结果

因此，“根据简历填写申请表”这类任务可以走：

```text
读取文件 -> 抽取表单 Schema -> 字段匹配 -> 批量填写 -> 回读校验 -> 用户确认后提交
```

### 5. 兼容性优先的网页干预策略

早期版本为了过滤广告和定位元素，会更主动地修改页面。当前版本已经收敛为兼容优先：

- 不再默认启用网络层广告拦截。
- 不再全站隐藏疑似广告、弹窗、浮层。
- 广告过滤只处理已知搜索结果页里的高置信广告。
- DOM 元素编号改为插件内存记录，不再给网页元素写入索引属性。
- 点击动作只触发一次，避免提交或关闭按钮重复执行。
- 内容脚本加重复注入保护，避免同一页面挂多套监听。

### 6. 人在回路中的安全设计

项目内置敏感动作确认机制。以下场景不会静默执行：

- 登录和授权
- 支付、下单、购买、订阅
- 删除、清空、注销
- 提交表单
- 输入密码或敏感凭据

Agent 会暂停并向用户说明即将执行的动作，等待用户确认后继续。

## 项目结构

```text
browser-ai-agent/
  backend/
    main.py                  FastAPI 服务入口和调试面板
    config.py                模型、服务、会话和安全配置
    agent/
      loop.py                ReAct 推理循环、确认机制、工具调度
      tools.py               浏览器工具定义和系统提示词
    llm/
      client.py              兼容 OpenAI 格式的 LLM 客户端
    memory/
      session.py             会话记忆、历史任务、上下文压缩
    models/
      schemas.py             WebSocket、Action、PageSnapshot 数据模型
    ws/
      handler.py             WebSocket 通信处理

  extension/
    manifest.json            Chrome MV3 配置
    src/
      background/
        index.ts             Service Worker、WebSocket、Chrome API 调度
      content/
        index.ts             Content Script 入口
        perception.ts        DOM 感知、表单 Schema、弹窗检测
        executor.ts          点击、输入、填写表单、滚动等动作执行
        adFilter.ts          搜索结果广告过滤
        elementFinder.ts     自然语言元素查找
        highlighter.ts       页面元素高亮
      sidepanel/
        App.tsx              侧边栏 UI
        hooks/useWebSocket.ts WebSocket、历史、文件上下文
        components/          输入框、消息、历史、执行日志组件

  test/
    application-form.html
    application-form.filled.html
    application-form-fill-report.json
    resume_form_fill_check.py
```

## 快速开始

### 方式 A：Docker 一键启动后端

Windows 用户可以直接双击：

```text
start-docker.bat
```

也可以手动执行：

```bash
docker compose up -d --build
```

首次运行前需要确认 `backend/.env` 已配置模型 API。脚本会在缺少 `.env` 时自动从 `.env.example` 复制一份；如果 `.env` 和 `.env.example` 完全相同，也会暂停并提示你先填写 API Key。

Docker 配置默认使用镜像加速地址拉取 Python 基础镜像，减少直接访问 Docker Hub 失败的概率。

启动成功后，脚本会显示“已启动”并暂停窗口，方便确认状态。

后端启动后，可以访问 `http://localhost:8000` 查看运行状态、活跃会话和 WebSocket 调试面板。

停止 Docker 服务：

```text
stop-docker.bat
```

更多说明见 [DOCKER_DEPLOY.md](./DOCKER_DEPLOY.md)。

### 方式 B：本地启动后端

```bash
cd backend
pip install -r requirements.txt
cp .env.example .env
uvicorn main:app --reload --port 8000
```

`.env` 中至少需要配置模型 API：

```env
API_KEY="sk-your-api-key"
BASE_URL="https://api.deepseek.com"
LLM_MODEL="deepseek-chat"
```

如果使用视觉模型，可以配置为支持图片输入的模型。后端会根据模型名判断是否把截图作为视觉输入传给模型。

后端启动后，可以访问 `http://localhost:8000` 查看运行状态、活跃会话和 WebSocket 调试面板。

### 导入 Chrome 插件

1. 打开 `chrome://extensions/`
2. 开启开发者模式
3. 点击“加载已解压的扩展程序”
4. 选择项目中的 `browser-ai-agent/extension/dist` 目录
5. 点击浏览器工具栏中的 Browser AI Agent 图标打开侧边栏

## 示例任务

```text
帮我查找最近AI方向的国际会议截稿日期，并整理会议名称、方向、截稿时间和官网链接。
```

```text
帮我筛选 3000 元以内、适合办公和轻度游戏的显示器，整理参数并给出推荐。
```

```text
帮我预约一家周末可以剪发的门店，先筛选时间和价格，不要直接提交预约。
```

```text
根据我上传的简历，帮我填写这个申请表。填写后先回读结果，不要提交。
```

## 测试与验证

当前样例测试位于 `test/`：

- `application-form.html`：虚拟申请表
- `resume_form_fill_check.py`：根据简历信息检查可填写字段
- `application-form-fill-report.json`：填写报告
- `application-form.filled.html`：生成后的填表示例

样例报告显示：表单共 33 个字段，系统可以部分自动填写，其中 24 个字段成功映射，2 个字段因简历信息不足被跳过，生日等必填信息需要用户补充。因此系统会建议“可部分自动填写”，而不是直接提交。

当前仓库已包含构建后的 `extension/dist` 插件目录，可直接导入 Chrome 使用。

## 迭代报告

完整迭代过程见：

[ITERATION_REPORT.md](./ITERATION_REPORT.md)

报告覆盖初始设计、历史系统、文件系统、DOM 能力、OCR/视觉通道、Chrome 插件能力扩展、安全确认和兼容性修改。

## 后续方向

- 增加更强的文件解析能力，例如 PDF、DOCX、表格结构化解析。
- 将 OCR 从“截图加视觉模型”升级为可选本地或云 OCR 引擎。
- 增加任务回放和失败步骤复盘。
- 增加站点级兼容模式和广告过滤开关。
- 为表单字段匹配增加更系统的评分和人工校正界面。
