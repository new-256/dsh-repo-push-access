# 更新日志

本项目遵循语义化版本规范（SemVer）。

## 1.0.2

- **修复：全新项目无法推送。** 此前 `publish` 要求工作区已是 Git 仓库，
  遇到尚未 `git init` 的新项目会直接报 “workspace 不是 Git 工作区” 并终止。
  现在会自动 `git init -b <branch>`、创建首次提交并推送。
- 修复提交信息被硬编码为 `发布 repo-push-access v1.0.0` 的问题，
  改为可传入 `commitMessage`，默认 `chore: publish <日期>`。
- 修复目标仓库属于组织时仍调用 `/user/repos` 导致建到错误命名空间的问题，
  组织目标改用 `/orgs/{owner}/repos`。
- 新增 `branch`、`pushTags`、`private` 发布参数。
- Git 缺少 `user.name` / `user.email` 时给出明确错误，而不是模糊失败。
- 新增：Git 仓库创建、初始化、提交、推送各步骤失败时，错误信息包含具体命令。

## 1.0.1

- 新增中文交接文档 `HANDOFF.md`。
- 将交接文档纳入 npm 发布文件清单。
- 保持 GitHub/npm 发布流程和凭据安全边界不变。

## 1.0.0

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
