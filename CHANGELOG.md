# 更新日志

本项目遵循语义化版本规范（SemVer）。

## 1.0.1

- 增加 GitHub Device Flow 账号登录授权入口。
- 增加 GitHub OAuth public client ID 配置项。
- 增加 npm 授权方式说明，明确使用 Granular Access Token 或 Automation Token。
- 完成 GitHub、GitLab、npm 的连接状态、凭据验证和推送权限检测。
- 增加仓库与 npm 包列表功能。
- 增加中文和英文界面资源。

## 1.0.0

- 首个可用版本。
- 提供 GitHub、GitLab 和 npm 来源管理。
- 使用 DSH credential storage 保存授权凭据。
- 提供 `repo_push_access` Agent 工具。
