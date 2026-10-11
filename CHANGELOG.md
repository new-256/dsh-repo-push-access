# 更新日志

本项目遵循语义化版本规范（SemVer）。

## 1.0.1

- 新增中文交接文档 `HANDOFF.md`。
- 将交接文档纳入 npm 发布文件清单。
- 保持 GitHub/npm 发布流程和凭据安全边界不变。


- 首个公开可用版本。
- 修复凭据键格式：使用 `repo-push-access/<合法来源 slug>`，避免 credentials 冷启动解析失败。
- GitHub 支持配置 OAuth App public client ID 后使用 Device Flow 账号登录授权。
- GitHub PAT 作为首次连接时的兼容方式，连接后所有操作自动复用已保存凭据。
- 提供 GitHub、GitLab 和 npm 来源管理、权限检测与仓库/包列表。
- 新增用户主动点击的“复制已保存令牌”按钮。
- 新增 `publish` Agent 动作：使用已保存 GitHub 凭据创建/推送仓库，使用已保存 npm 凭据执行 `npm publish`。
- 发布动作要求明确工作区、目标和 `PUBLISH_REPO_PUSH_ACCESS_1_0_0` 确认串，并支持 `dryRun`。
- npm 使用官方 Granular Access Token 或 Automation Token。
- 使用 DSH credential storage 保存授权凭据。
- 提供中文和英文界面资源。
- 采用 MIT License。
