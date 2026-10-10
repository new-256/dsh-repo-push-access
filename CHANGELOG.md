# 更新日志

本项目遵循语义化版本规范（SemVer）。

## 1.0.1

- **修复：凭证键格式非法导致 DSH 桌面版整体无法启动。**
  凭据记录的键此前拼成 `repo-push-access:<source.id>`，而 `credentials`
  服务只接受 `<scope>/<id>`、且两段都必须匹配 `^[a-z][a-z0-9-]*$`。
  `github.com` / `registry.npmjs.org` 这类含点的来源 id 因此让整个
  `.credentials.yaml` 在下次启动时解析失败，连带把必填的 `credentials`
  插件拖挂 → 9 个依赖插件永远等不到服务 → 后端以
  “1 required plugin did not activate” 退出。
  注意：`modifyRecord` 写路径不校验键，所以损坏是「潜伏」的 ——
  授权当时一切正常，下次冷启动才炸。
- 改为 `repo-push-access/<slug>`，并新增 `keySegment()` 把来源 id
  折算成合法段（`github.com` → `github-com`，
  `registry.npmjs.org` → `registry-npmjs-org`）。
- 升级后旧键失效，需在插件面板重新授权一次（或手工改
  `.credentials.yaml` 中的 `records` 键名）。

## 1.0.0

- 首个公开可用版本。
- GitHub 支持配置 OAuth App public client ID 后使用 Device Flow 账号登录授权。
- GitHub PAT 作为兼容性备用方式。
- 提供 GitHub、GitLab 和 npm 来源管理、权限检测与仓库/包列表。
- npm 使用官方 Granular Access Token 或 Automation Token。
- 使用 DSH credential storage 保存授权凭据。
- 提供 `repo_push_access` Agent 工具。
- 提供中文和英文界面资源。
