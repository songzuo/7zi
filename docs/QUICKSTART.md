# 5 分钟快速开始

**最后更新**: 2026-12-11（与 README 快速开始对齐：主仓根目录用 npm，非 pnpm）  
**难度**: ⭐ 简单  
**时间**: 5-10 分钟

---

## 🎯 目标

在 5 分钟内完成 7zi Studio 的本地部署并启动开发服务器。

---

## ✅ 前置要求

确保你的系统已安装：

- [ ] **Node.js 22+** - 检查：`node --version`
- [ ] **Git** - 检查：`git --version`
- [ ] **npm 10+**（主仓标准，CI 使用 `npm ci`）- 检查：`npm --version`
- [ ] **pnpm 10+**（仅 `7zi-frontend/` 子项目需要，主仓根目录不要用 pnpm 装依赖）

### 安装 Node.js (如未安装)

```bash
# macOS (使用 Homebrew)
brew install node@22

# Ubuntu/Debian
curl -fsSL https://deb.nodesource.com/setup_22.x | sudo -E bash -
sudo apt-get install -y nodejs

# Windows
# 下载安装包：https://nodejs.org/
```


---

## 🚀 快速部署

### 步骤 1: 克隆仓库 (30 秒)

```bash
git clone https://github.com/songzuo/7zi.git
cd 7zi
```

### 步骤 2: 安装依赖 (2-3 分钟)

```bash
# 项目根目录即为 Next.js 项目；主仓以 npm 为准（与 CI 一致），不要用 pnpm
npm ci            # 无锁文件或锁不一致时改用 npm install
# pnpm 仅用于 7zi-frontend/ 子项目：cd 7zi-frontend && pnpm install
```

### 步骤 3: 配置环境变量 (1 分钟)

```bash
# 复制环境变量示例文件
cp .env.example .env.local

# 编辑 .env.local (可选，仅用于 GitHub 集成)
nano .env.local
```

**最小配置 (无需 GitHub Token):**

```bash
NEXT_PUBLIC_GITHUB_OWNER=songzuo
NEXT_PUBLIC_GITHUB_REPO=7zi
# NEXT_PUBLIC_GITHUB_TOKEN=  # 可选，不填则使用未认证 API
```

**推荐配置 (带 GitHub Token):**

```bash
NEXT_PUBLIC_GITHUB_OWNER=songzuo
NEXT_PUBLIC_GITHUB_REPO=7zi
NEXT_PUBLIC_GITHUB_TOKEN=[已移除]
```

> 💡 **获取 GitHub Token:**  
> 访问 https://github.com/settings/tokens  
> 创建 Classic Token，勾选 `repo` 和 `read:user` 权限

### 步骤 4: 启动开发服务器 (30 秒)

```bash
npm run dev       # Next.js dev（或 npm run dev:turbo / dev:webpack）
```

### 步骤 5: 访问应用 (立即)

打开浏览器访问：

- **主页**: http://localhost:3000
- **Dashboard**: http://localhost:3000/dashboard

---

## ✅ 验证部署

### 检查清单

- [ ] 开发服务器启动成功，显示 `Ready in Xms`
- [ ] 浏览器可以访问 http://localhost:3000
- [ ] Dashboard 页面显示 11 位 AI 成员
- [ ] 无控制台错误 (F12 打开 DevTools 检查)

### 预期效果

```
✓ Ready in 2.5s
○ Local:   http://localhost:3000
○ Network: http://192.168.1.100:3000
```

---

## 🐛 常见问题

### 问题 1: `node --version` 显示版本低于 22

**解决方案:**

```bash
# 使用 nvm 升级 Node.js
nvm install 22
nvm use 22
```

### 问题 2: 安装依赖时出错

**解决方案:**

```bash
# 清理缓存
npm cache clean --force

# 删除 node_modules
rm -rf node_modules

# 重新安装（锁文件 package-lock.json 勿删，删了会与 CI 脱节）
npm ci
```

### 问题 3: 端口 3000 被占用

**解决方案:**

```bash
# 方案 A: 使用其他端口
npm run dev -- -p 3001

# 方案 B: 查找并关闭占用进程
lsof -ti:3000 | xargs kill -9  # macOS/Linux
```

### 问题 4: GitHub API 速率限制

**症状:** 控制台显示 `403 rate limit exceeded`

**解决方案:**

```bash
# 在 .env.local 中配置 GitHub Token
NEXT_PUBLIC_GITHUB_TOKEN=[已移除]
```

未认证：60 次/小时  
已认证：5000 次/小时

---

## 📁 项目结构

```
7zi/
├── src/                    # Next.js 应用主目录（app 路由在 src/app/）
│   ├── app/               # 路由与页面
│   ├── components/        # React 组件
│   └── lib/               # 服务层（db / websocket / ai 等）
├── docs/                 # 项目文档
├── deploy-scripts/       # 部署脚本
├── .github/              # GitHub Actions 配置
└── README.md             # 项目主文档
```

---

## 🐳 Docker 快速启动（推荐）

如果你不想安装 Node.js，可以使用 Docker 一键启动：

### 步骤 1: 确保 Docker 已安装

```bash
# 检查 Docker 版本
docker --version
docker compose version   # 新版为 docker compose 子命令，旧版 docker compose 亦可
```

### 步骤 2: 克隆并启动 (2 分钟)

```bash
git clone https://github.com/songzuo/7zi.git
cd 7zi
```

### 步骤 3: 配置环境变量

```bash
cp .env.example .env.local
# 编辑 .env.local 添加必要的配置
nano .env.local
```

### 步骤 4: 使用 Docker Compose 启动

```bash
# 启动所有服务
docker compose up -d

# 查看运行状态
docker compose ps

# 查看日志
docker compose logs -f 7zi-frontend
```

### 步骤 5: 访问应用

打开浏览器访问：

- **主页**: http://localhost:3000
- **Dashboard**: http://localhost:3000/dashboard

### Docker 常用命令

```bash
# 停止服务
docker compose down

# 重建并启动
docker compose up -d --build

# 进入容器调试
docker compose exec 7zi-frontend sh

# 查看实时日志
docker compose logs -f
```

---

## 🎓 下一步

完成快速开始后，你可以：

1. **阅读完整文档**
   - [架构说明](./ARCHITECTURE.md) (待创建)
   - [开发指南](./DEVELOPMENT.md) (待创建)
   - [API 参考](./API-REFERENCE.md)

2. **自定义配置**
   - 修改 AI 成员配置
   - 添加新的数据源
   - 自定义 UI 主题

3. **部署到生产环境**
   - [Docker 部署](../DEPLOYMENT.md)
   - [Vercel 部署](../CI-CD-SETUP.md)
   - [服务器部署](../deploy-scripts/README.md)

---

## 📞 获取帮助

遇到问题？

- **查看文档**: [docs/INDEX.md](./INDEX.md)
- **提交 Issue**: https://github.com/songzuo/7zi/issues
- **邮件支持**: support@7zi.com

---

**🎉 恭喜！你已成功部署 7zi Studio！**

---

## 🔎 延伸阅读

- 完整快速开始与双锁并存说明：[`../README.md`](../README.md)「🚀 快速开始」
- 验证三件套：`npm run type-check && npm run lint && npm run test:run`
- 文档索引漂移自检：`node scripts/gen-docs-index.mjs --check`
