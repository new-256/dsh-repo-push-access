# 仓库推送权限插件交接文档

更新时间：2026-10-11

## 1. 项目概况

项目目录：

```text
C:\Users\lcl\Desktop\DSH插件开发\git推送管理\repo-push-access
```

插件名称：`dsh-repo-push-access`

当前版本：`1.0.0`

GitHub 仓库：

```text
https://github.com/new-256/dsh-repo-push-access
```

npm 包：

```text
dsh-repo-push-access@1.0.0
```

许可证：MIT

## 2. 已实现功能

- DSH 设置页“仓库推送权限”。
- GitHub、GitLab、npm 来源管理。
- GitHub token 验证、账号状态和仓库推送权限检测。
- GitHub Device Flow 账号登录授权入口（需要配置 OAuth App public client ID）。
- npm Granular Access Token / Automation Token 验证。
- npm 包发布权限检测和包列表。
- 用户主动点击复制已保存 token。
- 使用 DSH credential storage 保存授权凭据。
- Agent 工具 `repo_push_access`。
- `publish` 动作：使用已保存凭据执行 GitHub 推送和 npm 发布。
- `dryRun` 发布预检。
- 中文 README、CHANGELOG、界面文案和 MIT License。

## 3. 关键文件

- `index.js`：Host 插件、凭据读取、HTTP 路由、Agent 工具、发布逻辑。
- `client.js`：设置页 UI、连接表单、权限检查、仓库/包列表、复制 token。
- `package.json`：npm 和 DSH bundle 元数据。
- `cordis.patch.yml`：DSH profile bundle 补丁。
- `locale/zh.json`：中文插件元数据。
- `locale/en.json`：英文插件元数据。
- `README.md`：中文项目说明。
- `CHANGELOG.md`：版本变更记录。
- `LICENSE`：MIT License。
- `icon.svg`：插件图标。

## 4. 凭据安全与键格式

DSH credential storage 使用以下合法键：

```text
repo-push-access/github-com
repo-push-access/registry-npmjs-org
```

来源 ID 不能直接拼接到凭据键中。`index.js` 中的 `keySegment()` 会把来源 ID 转换为合法段，例如：

```text
github.com           -> github-com
registry.npmjs.org   -> registry-npmjs-org
```

不要恢复旧格式：

```text
repo-push-access:github.com
repo-push-access:registry.npmjs.org
```

旧格式会导致 credentials 插件冷启动解析失败，并可能拖垮整个 DSH Host。

当前用户凭据不会写入项目文件、Git 仓库或 npm 包。状态接口和 Agent 工具只返回掩码 token。

“复制已保存令牌”只在用户主动点击后调用：

```text
POST /api/repo-push-access/reveal-token
```

该路由仅允许 loopback 请求。

## 5. 发布动作

Agent 工具：

```text
repo_push_access
```

发布参数示例：

```json
{
  "action": "publish",
  "workspace": "C:\\path\\to\\repo-push-access",
  "githubRepo": "new-256/dsh-repo-push-access",
  "npmPublish": true,
  "confirm": "PUBLISH_REPO_PUSH_ACCESS_1_0_0",
  "dryRun": false
}
```

发布行为：

- 从 DSH credential storage 读取 GitHub/npm token。
- GitHub 仓库不存在时尝试创建。
- GitHub 使用 Basic `x-access-token` 认证头进行 Git HTTPS push。
- 不覆盖已有且不匹配的 `origin`，遇到 remote mismatch 会停止。
- npm 发布使用临时 npmrc，发布结束后删除临时文件。
- `package.json` 必须不是 `private: true`，包名不能是 `@local/*`。
- 必须提供固定确认串，否则拒绝执行。
- `dryRun: true` 只校验目标参数，不执行网络写操作。

## 6. 当前发布状态

已验证 GitHub：

```text
main -> dfdd4b8efa079b34b260758ecc9ca10d7c4d72ea
v1.0.0 -> de74f84e489f8748068f8694c25fc6928cba1384
```

已验证 npm：

```text
dsh-repo-push-access@1.0.0
latest: 1.0.0
```

本地 Git：

```text
tag: v1.0.0
```

## 7. 安装与运行状态

正式 bundle：

```text
dsh-repo-push-access
```

当前已启用正式 bundle。旧的本地包：

```text
@local/repo-push-access
```

已禁用，避免设置页出现两个“仓库推送权限”。如果后续重新安装本地包，请不要同时启用旧包和正式包。

插件安装通过 DSH `plugin_manager` 执行，不要手工编辑 profile 的 `package.json` 或 `cordis.patch.yml`。

如果遇到：

```text
ERR_PNPM_UNEXPECTED_STORE
```

检查 backend npm 配置中的 `store-dir` 是否与 profile 的现有 node_modules 一致。当前修复使用的是：

```text
C:/Users/lcl/AppData/Local/pnpm/store
```

安装成功的判断以工具结果中的：

```text
application: applied
```

为准。

源码更新后，已加载的 Host ESM 模块不会自动替换。必要时需要重启 DSH Host，再验证工具和路由。

## 8. Git 与版本管理

当前发布版本固定为 `1.0.0`，对应 Git 标签：

```text
v1.0.0
```

建议后续版本遵循 SemVer：

- 补丁修复：`1.0.1`
- 向后兼容新功能：`1.1.0`
- 不兼容变更：`2.0.0`

发布前检查：

```powershell
node --check index.js
node --check client.js
npm pack --dry-run --ignore-scripts
 git status --short
 git describe --tags --always
```

不要把 `.credentials.yaml`、npmrc、token 或任何本地配置加入 Git。

## 9. 常见问题

### 设置页出现两个插件

通常是同时启用了：

```text
@local/repo-push-access
dsh-repo-push-access
```

禁用旧的 `@local/repo-push-access`，只保留 `dsh-repo-push-access`。

### npm CLI 说没有登录

直接运行 npm CLI 时，它读取的是 npm 配置文件，例如：

```text
C:\Users\lcl\AppData\Roaming\DSH Desktop\backend\.npmrc
```

这与 DSH credential storage 是两套系统。插件内部发布不会依赖该文件，而是读取 DSH 保存的 npm token。不要把失效 token 写回 npmrc。

### DSH 看起来没有发现授权

调用插件工具的 `state`：

```json
{"action":"state"}
```

预期看到 GitHub 和 npm 的 `connected: true`，以及账号名和掩码 token。不要通过回显完整 token 的方式诊断。

### GitHub Device Flow 不可用

需要在 bundle 配置中填写 GitHub OAuth App public client ID：

```yaml
github:
  deviceClientId: "公开的 OAuth App Client ID"
  deviceScopes: "repo workflow"
```

不能填写 OAuth App Secret，也不能凭空生成 client ID。

## 10. 后续建议

- 定期检查并吊销已经暴露或失效的 npm token。
- 如果 npm token 曾经出现在日志、对话或配置中，应立即在 npm 后台吊销并重新连接。
- 后续修改发布流程时，优先增加 dry-run 和远程状态预检。
- 不要在日志、错误信息、Git 提交或 UI 默认状态中输出 token 明文。
- 修复代码后必须进行 Host 重启或确认 HMR 已经加载新模块。
- 发布前同时核对 GitHub 远程引用和 npm registry 版本，不要只依据本地命令返回成功。
