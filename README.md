# 仓库推送权限插件

用于 DeepSeek Harness（DSH）的仓库授权与推送权限管理插件。

## 功能

- GitHub 账号登录授权（Device Flow）
- GitHub Personal Access Token 备用授权
- GitHub 仓库推送权限检测与可推送仓库列表
- GitLab Personal Access Token 验证与项目权限检测
- npm Granular Access Token / Automation Token 验证
- npm 包发布权限检测与包列表
- 支持配置额外的 GitHub、GitLab 和 npm 来源
- 凭据通过 DSH credential storage 保存，不在页面或 Agent 工具结果中暴露明文
- 提供 `repo_push_access` Agent 工具，用于状态查询、权限检查和用户明确授权的连接管理

## 安装

在 DSH 插件管理器中安装本项目目录，或安装已发布的 npm 包：

```bash
npm install dsh-repo-push-access
```

安装后重启 DSH Host，使 Host 路由和 Client 设置页生效。

## GitHub 账号授权配置

GitHub Device Flow 需要 GitHub OAuth App 的公开 Client ID。在 bundle 配置中填写：

```yaml
github:
  deviceClientId: "你的 GitHub OAuth App Client ID"
  deviceScopes: "repo workflow"
```

Client ID 不是私密密钥，不应填写 OAuth App Secret。配置完成后，在设置页选择“GitHub 账号登录授权”，用户会在 GitHub 页面登录并确认授权。

## npm 授权说明

npm 官方没有适用于此类第三方插件的通用账号 OAuth 登录流程，因此 npm 使用官方支持的 Granular Access Token 或 Automation Token。插件只会在本地验证并保存用户主动提供的 token。

## 版本管理

版本号遵循语义化版本规范（SemVer）：

- `MAJOR`：不兼容的 API 或配置变更
- `MINOR`：向后兼容的新功能
- `PATCH`：向后兼容的问题修复

变更记录见 [CHANGELOG.md](./CHANGELOG.md)。

## 安全边界

- 插件不会读取或保存 GitHub、GitLab、npm 账号密码。
- 账号登录由对应平台的授权页面完成。
- 状态接口、设置页面和 Agent 工具不会返回 token 明文。
- Agent 不能绕过用户授权自行获得推送权限。

## 许可证

本项目采用 [MIT License](./LICENSE)。
