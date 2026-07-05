# Docker 部署说明

本项目的 Docker 部署用于一键启动后端服务。Chrome 插件仍然需要在本机 Chrome 中导入 `extension/dist`，因为浏览器扩展必须运行在用户浏览器里。

## 一键启动

Windows 用户可以双击：

```text
start-docker.bat
```

脚本会先检查 Docker Desktop 是否已经启动：

- 如果 Docker 不可用，会提示先启动 Docker Desktop。
- 如果 `backend/.env` 不存在，会从 `backend/.env.example` 复制一份，并提示你填写模型配置。
- 如果 `backend/.env` 和 `backend/.env.example` 完全相同，会认为尚未配置，并提示你先编辑 `.env`。
- 如果配置已存在，会执行 Docker 构建并后台启动服务。
- 启动成功后会显示“已启动”，并暂停窗口方便确认状态。

后端启动后访问：

```text
http://localhost:8000
```

可以查看运行状态、活跃会话和 WebSocket 调试面板。

## 默认基础镜像

项目默认使用镜像加速地址作为 Python 基础镜像：

```text
docker.m.daocloud.io/library/python:3.11-slim
```

这样双击脚本和手动执行 Docker Compose 时，都会优先避开直接访问 Docker Hub。

如果你的网络可以直接访问 Docker Hub，可以在启动前临时切换：

```bat
set PYTHON_BASE_IMAGE=python:3.11-slim
start-docker.bat
```

如果该镜像源不可用，也可以换成你当前网络能拉取成功的 Python 3.11 slim 镜像地址：

```bat
set PYTHON_BASE_IMAGE=your-working-mirror/library/python:3.11-slim
start-docker.bat
```

## 手动启动

也可以在项目根目录执行：

```bash
docker compose up -d --build
```

停止服务：

```bash
docker compose down
```

Windows 用户也可以双击：

```text
stop-docker.bat
```

## 常见问题

### 1. 报错 `failed to fetch anonymous token`

这表示 Docker 在拉取基础镜像时无法连接镜像仓库，通常是网络或 Docker 镜像源问题，不是项目代码问题。

可以尝试：

```bat
set PYTHON_BASE_IMAGE=python:3.11-slim
start-docker.bat
```

如果 Docker Hub 仍然不可用，请换成你本机可访问的镜像源，或在 Docker Desktop 中配置 registry mirror。

### 2. 报错 `Docker is not reachable`

说明 Docker Desktop 还没有启动，或者 Docker Engine 尚未准备好。请先打开 Docker Desktop，等待状态变为运行中，再重新执行 `start-docker.bat`。

### 3. 访问不到 `localhost:8000`

先确认容器是否正在运行：

```bash
docker compose ps
```

如果后端容器没有启动，可以重新执行：

```bash
docker compose up -d --build
```

### 4. 插件提示后端未连接

请确认：

- 后端容器正在运行。
- 浏览器可以打开 `http://localhost:8000`。
- 插件中的 WebSocket 地址仍然是 `ws://localhost:8000/ws`。

### 5. 模型调用失败

检查 `backend/.env` 中的 API Key、Base URL 和模型名是否正确。该文件通常包含私钥，不要提交到代码仓库，也不要放进公开演示压缩包。
