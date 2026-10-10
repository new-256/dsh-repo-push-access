/**
 * Repo Push Access — Client half.
 *
 * Adds a "Push permissions" settings section listing connected GitHub /
 * GitLab / npm sources, with token/device connect flows, permission checks
 * and repository/package browsers.
 */
window.__ModuleLoader__.load({
	id: '@local/repo-push-access',
	factory(require) {
		const React = require('react');
		const h = React.createElement;

		const NS = 'repo-push-access';
		const API = '/api/repo-push-access';

		/* -------------------------------------------------------------- */
		/* Dictionaries                                                    */
		/* -------------------------------------------------------------- */

		const zh = {
			nav: '推送权限',
			pageTitle: '仓库推送权限',
			pageDesc: '管理已授权的 GitHub、npm 及其他相关仓库的推送凭据。凭据加密保存在本机，仅用于你授权的推送操作。',
			connected: '已连接',
			disconnected: '未连接',
			connectedAs: '账号',
			scopes: '令牌权限范围',
			noScopes: '未报告权限范围（细粒度令牌或上游未返回）',
			validatedAt: '上次验证',
			connect: '连接',
			connectedBadge: '已连接',
			disconnect: '断开连接',
			disconnectConfirm: '确定要移除该来源的本地凭据吗？',
			refresh: '重新验证',
			check: '检测推送权限',
			checkTitle: '推送权限检测',
			checkInputGithub: 'owner/repo，例如 octocat/Hello-World',
			checkInputGitlab: '项目路径，例如 group/project',
			checkInputNpm: 'npm 包名，例如 lodash',
			checkButton: '检测',
			canPush: '具备推送权限',
			cannotPush: '不具备推送权限',
			canPublish: '具备发布权限',
			cannotPublish: '不具备发布权限',
			role: '角色',
			reason: '原因',
			accessLevel: '访问级别',
			collaboratorAccess: '协作者权限',
			browseRepos: '查看可推送仓库',
			browsePackages: '查看可发布的包',
			reposTitle: '可推送的仓库',
			packagesTitle: '可发布的包',
			private: '私有',
			archived: '已归档',
			admin: '管理员',
			loadMore: '加载更多',
			emptyList: '没有条目',
			connectTitle: '连接',
			methodToken: '访问令牌',
			methodDevice: 'GitHub 账号登录授权',
			methodTokenDesc: '粘贴个人访问令牌，提交前会向来源服务器验证有效性。',
			methodDeviceDesc: '打开 GitHub 登录与授权页面，用户确认后自动取得授权，无需手动创建或复制令牌。',
			npmAuthNote: 'npm 官方未提供适用于此类第三方插件的通用账号 OAuth 流程，请使用 npm Granular Access Token 或 Automation Token。',
			deviceUnavailable: '账号登录尚未配置：请在插件配置中填写 GitHub OAuth App 的 public client ID。',
			tokenLabel: '访问令牌',
			tokenPlaceholderGithub: 'github_pat_… 或 ghp_…',
			tokenPlaceholderGeneric: '粘贴访问令牌',
			submit: '验证并连接',
			cancel: '取消',
			deviceStart: '开始设备授权',
			deviceOpen: '打开授权页面',
			deviceCode: '用户码',
			deviceWaiting: '等待在浏览器中完成授权…',
			devicePolling: '授权状态轮询中',
			close: '关闭',
			busy: '处理中…',
			loadFailed: '加载失败',
			githubTokenHelp: '令牌创建地址：GitHub → Settings → Developer settings → Personal access tokens；经典令牌需勾选 repo 与 workflow。',
			npmTokenHelp: '令牌创建地址：npmjs.com → Access Tokens；需要 Automation 或 Publish 级别的令牌。',
			gitlabTokenHelp: '令牌创建地址：GitLab → Preferences → Access Tokens；需勾选 write_repository 权限。',
			copyToken: '复制已保存令牌',
			copySuccess: '令牌已复制',
			copyFailed: '复制失败',
		};

		const en = {
			nav: 'Push access',
			pageTitle: 'Repository push permissions',
			pageDesc: 'Manage authorized credentials for GitHub, npm and related repositories. Credentials are stored locally on this machine and used only for the push operations you authorize.',
			connected: 'Connected',
			disconnected: 'Not connected',
			connectedAs: 'Account',
			scopes: 'Token scopes',
			noScopes: 'No scopes reported (fine-grained token or not returned by the source)',
			validatedAt: 'Last validated',
			connect: 'Connect',
			connectedBadge: 'Connected',
			disconnect: 'Disconnect',
			disconnectConfirm: 'Remove the locally stored credential for this source?',
			refresh: 'Re-validate',
			check: 'Check push permission',
			checkTitle: 'Push permission check',
			checkInputGithub: 'owner/repo, e.g. octocat/Hello-World',
			checkInputGitlab: 'project path, e.g. group/project',
			checkInputNpm: 'npm package name, e.g. lodash',
			checkButton: 'Check',
			canPush: 'Push allowed',
			cannotPush: 'Push denied',
			canPublish: 'Publish allowed',
			cannotPublish: 'Publish denied',
			role: 'Role',
			reason: 'Reason',
			accessLevel: 'Access level',
			collaboratorAccess: 'Collaborator access',
			browseRepos: 'Browse pushable repositories',
			browsePackages: 'Browse publishable packages',
			reposTitle: 'Pushable repositories',
			packagesTitle: 'Publishable packages',
			private: 'Private',
			archived: 'Archived',
			admin: 'Admin',
			loadMore: 'Load more',
			emptyList: 'No items',
			connectTitle: 'Connect',
			methodToken: 'Access token',
			methodDevice: 'GitHub account authorization',
			methodTokenDesc: 'Paste a personal access token; it is validated against the source before saving.',
			methodDeviceDesc: 'Open GitHub sign-in and authorization; after confirmation, access is obtained automatically without copying a token.',
			npmAuthNote: 'npm does not provide a general-purpose account OAuth flow for third-party plugins. Use an npm Granular Access Token or Automation Token.',
			deviceUnavailable: 'Account authorization is not configured. Add a public client ID for a GitHub OAuth App in the plugin configuration.',
			tokenLabel: 'Access token',
			tokenPlaceholderGithub: 'github_pat_… or ghp_…',
			tokenPlaceholderGeneric: 'Paste access token',
			submit: 'Validate and connect',
			cancel: 'Cancel',
			deviceStart: 'Start device authorization',
			deviceOpen: 'Open authorization page',
			deviceCode: 'User code',
			deviceWaiting: 'Waiting for authorization in the browser…',
			devicePolling: 'Polling authorization status',
			close: 'Close',
			busy: 'Working…',
			loadFailed: 'Load failed',
			githubTokenHelp: 'Create a token at GitHub → Settings → Developer settings → Personal access tokens; classic tokens need repo and workflow scopes.',
			npmTokenHelp: 'Create a token at npmjs.com → Access Tokens; a Publish or Automation token is required.',
			gitlabTokenHelp: 'Create a token at GitLab → Preferences → Access Tokens with write_repository scope.',
			copyToken: 'Copy saved token',
			copySuccess: 'Token copied',
			copyFailed: 'Copy failed',
		};

		/* -------------------------------------------------------------- */
		/* API                                                             */
		/* -------------------------------------------------------------- */

		async function call(path, options = {}) {
			const init = { method: options.method || 'GET', headers: {} };
			if (options.body !== undefined) {
				init.method = 'POST';
				init.headers['content-type'] = 'application/json';
				init.body = JSON.stringify(options.body);
			}
			let res;
			try {
				res = await fetch(`${API}/${path}`, init);
			} catch (error) {
				throw new Error(error instanceof Error ? error.message : 'network error');
			}
			const data = await res.json().catch(() => null);
			if (!data || data.ok !== true) {
				throw new Error(data && typeof data.error === 'string' ? data.error : `HTTP ${res.status}`);
			}
			return data;
		}

		/* -------------------------------------------------------------- */
		/* Styles                                                          */
		/* -------------------------------------------------------------- */

		const CSS = `
.rpa-wrap { display:flex; flex-direction:column; gap:12px; color:var(--dsw-alias-label-primary); font-size:13px; }
.rpa-head { display:flex; flex-direction:column; gap:4px; }
.rpa-title { font-size:16px; font-weight:600; }
.rpa-desc { color:var(--dsw-alias-label-secondary); line-height:1.5; }
.rpa-cards { display:flex; flex-direction:column; gap:10px; }
.rpa-card { border:1px solid var(--dsw-alias-border-l1); border-radius:10px; background:var(--dsw-alias-bg-layer-1); overflow:hidden; }
.rpa-card-main { display:flex; align-items:center; gap:10px; padding:12px 14px; }
.rpa-logo { width:34px; height:34px; border-radius:8px; display:flex; align-items:center; justify-content:center; flex:none; background:var(--dsw-alias-bg-layer-2); }
.rpa-id { font-weight:600; font-size:13px; display:flex; align-items:center; gap:8px; flex-wrap:wrap; }
.rpa-host { color:var(--dsw-alias-label-secondary); font-weight:400; font-size:12px; }
.rpa-badge { display:inline-flex; align-items:center; gap:5px; font-size:11px; font-weight:600; padding:2px 8px; border-radius:999px; border:1px solid var(--dsw-alias-border-l1); color:var(--dsw-alias-label-secondary); }
.rpa-badge[data-on="1"] { color:var(--dsw-alias-state-success-primary); border-color:var(--dsw-alias-state-success-primary); }
.rpa-dot { width:7px; height:7px; border-radius:50%; background:currentColor; }
.rpa-spacer { flex:1; }
.rpa-btn { appearance:none; border:1px solid var(--dsw-alias-border-l2); background:var(--dsw-alias-bg-layer-2); color:var(--dsw-alias-label-primary); border-radius:7px; font-size:12px; padding:5px 12px; cursor:pointer; }
.rpa-btn:hover:not(:disabled) { border-color:var(--dsw-alias-brand-primary); }
.rpa-btn:disabled { opacity:.55; cursor:default; }
.rpa-btn-primary { background:var(--dsw-alias-brand-primary); border-color:var(--dsw-alias-brand-primary); color:#fff; }
.rpa-btn-danger:hover:not(:disabled) { border-color:var(--dsw-alias-state-error-primary); color:var(--dsw-alias-state-error-primary); }
.rpa-btn-ghost { border-color:transparent; background:transparent; }
.rpa-detail { border-top:1px solid var(--dsw-alias-border-l1); padding:10px 14px 12px; display:flex; flex-direction:column; gap:8px; background:var(--dsw-alias-bg-layer-2); }
.rpa-line { display:flex; gap:8px; font-size:12px; flex-wrap:wrap; align-items:center; }
.rpa-k { color:var(--dsw-alias-label-secondary); flex:none; }
.rpa-chips { display:flex; gap:5px; flex-wrap:wrap; }
.rpa-chip { font-size:11px; padding:1px 7px; border-radius:5px; border:1px solid var(--dsw-alias-border-l1); color:var(--dsw-alias-label-secondary); }
.rpa-actions { display:flex; gap:6px; flex-wrap:wrap; }
.rpa-error { color:var(--dsw-alias-state-error-primary); font-size:12px; }
.rpa-ok { color:var(--dsw-alias-state-success-primary); font-size:12px; }
.rpa-field { display:flex; flex-direction:column; gap:5px; }
.rpa-field label { font-size:12px; font-weight:600; }
.rpa-input { width:100%; box-sizing:border-box; border:1px solid var(--dsw-alias-border-l2); background:var(--dsw-alias-bg-base); color:var(--dsw-alias-label-primary); border-radius:7px; padding:7px 10px; font-size:12px; outline:none; }
.rpa-input:focus { border-color:var(--dsw-alias-brand-primary); }
.rpa-help { font-size:11px; color:var(--dsw-alias-label-secondary); line-height:1.5; }
.rpa-methods { display:flex; gap:8px; }
.rpa-method { flex:1; border:1px solid var(--dsw-alias-border-l1); border-radius:9px; padding:10px; cursor:pointer; background:var(--dsw-alias-bg-layer-2); text-align:left; display:flex; flex-direction:column; gap:4px; color:var(--dsw-alias-label-primary); }
.rpa-method[data-sel="1"] { border-color:var(--dsw-alias-brand-primary); }
.rpa-method b { font-size:12px; }
.rpa-method span { font-size:11px; color:var(--dsw-alias-label-secondary); line-height:1.4; }
.rpa-modal-mask { position:fixed; inset:0; background:rgba(0,0,0,.42); display:flex; align-items:center; justify-content:center; z-index:1000; }
.rpa-modal { width:min(560px, calc(100vw - 32px)); max-height:calc(100vh - 64px); display:flex; flex-direction:column; border:1px solid var(--dsw-alias-border-l1); border-radius:12px; background:var(--dsw-alias-bg-overlay); box-shadow:0 12px 40px rgba(0,0,0,.28); }
.rpa-modal-head { display:flex; align-items:center; gap:8px; padding:13px 16px; border-bottom:1px solid var(--dsw-alias-border-l1); font-weight:600; }
.rpa-modal-body { padding:14px 16px; overflow:auto; display:flex; flex-direction:column; gap:12px; }
.rpa-modal-foot { display:flex; justify-content:flex-end; gap:8px; padding:12px 16px; border-top:1px solid var(--dsw-alias-border-l1); }
.rpa-result { border:1px solid var(--dsw-alias-border-l1); border-radius:9px; padding:10px 12px; display:flex; flex-direction:column; gap:6px; background:var(--dsw-alias-bg-layer-2); }
.rpa-result[data-yes="1"] { border-color:var(--dsw-alias-state-success-primary); }
.rpa-result[data-yes="0"] { border-color:var(--dsw-alias-state-error-primary); }
.rpa-result-title { font-weight:600; display:flex; align-items:center; gap:7px; }
.rpa-list { display:flex; flex-direction:column; }
.rpa-list-row { display:flex; align-items:center; gap:8px; padding:8px 2px; border-bottom:1px solid var(--dsw-alias-border-l1); font-size:12px; }
.rpa-list-row:last-child { border-bottom:none; }
.rpa-tags { display:flex; gap:5px; }
.rpa-tag { font-size:10px; padding:1px 6px; border-radius:4px; border:1px solid var(--dsw-alias-border-l1); color:var(--dsw-alias-label-secondary); }
.rpa-device { display:flex; flex-direction:column; gap:10px; align-items:flex-start; }
.rpa-code { font-size:22px; font-weight:700; letter-spacing:3px; padding:8px 14px; border:1px dashed var(--dsw-alias-border-l2); border-radius:9px; background:var(--dsw-alias-bg-layer-2); user-select:all; }
.rpa-spin { width:12px; height:12px; border-radius:50%; border:2px solid var(--dsw-alias-border-l2); border-top-color:var(--dsw-alias-brand-primary); animation:rpa-rot .8s linear infinite; display:inline-block; }
@keyframes rpa-rot { to { transform:rotate(360deg); } }
`;

		function Styles() {
			return h('style', { dangerouslySetInnerHTML: { __html: CSS } });
		}

		/* -------------------------------------------------------------- */
		/* Small visuals                                                   */
		/* -------------------------------------------------------------- */

		function SourceLogo({ kind }) {
			if (kind === 'github') {
				return h('svg', { width: 20, height: 20, viewBox: '0 0 16 16', fill: 'currentColor', 'aria-hidden': true },
					h('path', { d: 'M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.42 7.42 0 0 1 4 0c1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.01 8.01 0 0 0 16 8c0-4.42-3.58-8-8-8z' }));
			}
			if (kind === 'gitlab') {
				return h('svg', { width: 22, height: 22, viewBox: '0 0 24 24', 'aria-hidden': true },
					h('path', { fill: '#FC6D26', d: 'M23.6 9.6l-.03-.07L20.32.86a.86.86 0 0 0-.82-.57.86.86 0 0 0-.8.57l-2.1 6.45H7.4L5.3.86a.86.86 0 0 0-.8-.57.86.86 0 0 0-.82.57L.43 9.52.4 9.6a6.06 6.06 0 0 0 2.16 7.06l.02.02.04.03 5.16 3.87 2.56 1.94a.94.94 0 0 0 1.13 0l2.56-1.94 5.2-3.9.02-.02a6.04 6.04 0 0 0 2.15-7.06z' }));
			}
			return h('svg', { width: 20, height: 20, viewBox: '0 0 24 24', fill: 'none', 'aria-hidden': true },
				h('rect', { x: '2.5', y: '2.5', width: '19', height: '19', rx: '5', stroke: '#CB3837', strokeWidth: '2' }),
				h('path', { d: 'M6 10h4v7h2.5v-7H17', stroke: '#CB3837', strokeWidth: '2', strokeLinecap: 'round' }));
		}

		function Spinner() {
			return h('span', { className: 'rpa-spin', role: 'status', 'aria-label': 'loading' });
		}

		/* -------------------------------------------------------------- */
		/* Modal shell                                                     */
		/* -------------------------------------------------------------- */

		function Modal({ title, onClose, children, footer }) {
			React.useEffect(() => {
				const onKey = (e) => { if (e.key === 'Escape') onClose(); };
				window.addEventListener('keydown', onKey);
				return () => window.removeEventListener('keydown', onKey);
			}, [onClose]);
			return h('div', { className: 'rpa-modal-mask', onMouseDown: (e) => { if (e.target === e.currentTarget) onClose(); } },
				h('div', { className: 'rpa-modal', role: 'dialog', 'aria-modal': 'true', 'aria-label': title },
					h('div', { className: 'rpa-modal-head' },
						h('span', { style: { flex: 1 } }, title),
						h('button', { className: 'rpa-btn rpa-btn-ghost', onClick: onClose, 'aria-label': 'close' }, '✕')),
					h('div', { className: 'rpa-modal-body' }, children),
					footer ? h('div', { className: 'rpa-modal-foot' }, footer) : null));
		}

		/* -------------------------------------------------------------- */
		/* Connect dialog                                                  */
		/* -------------------------------------------------------------- */

		function ConnectDialog({ t, source, onClose, onChanged }) {
			const supportsDevice = source.deviceSupported === true;
			const canUseToken = true;
			const [method, setMethod] = React.useState(supportsDevice ? 'device' : 'token');
			const [token, setToken] = React.useState('');
			const [busy, setBusy] = React.useState(false);
			const [error, setError] = React.useState('');
			const [device, setDevice] = React.useState(null);

			const helpKey = source.kind === 'github' ? 'githubTokenHelp' : source.kind === 'npm' ? 'npmTokenHelp' : 'gitlabTokenHelp';

			async function submitToken() {
				setError('');
				setBusy(true);
				try {
					await call('connect', { body: { sourceId: source.id, token } });
					onChanged();
					onClose();
				} catch (e) {
					setError(e.message);
				} finally {
					setBusy(false);
				}
			}

			async function startDeviceFlow() {
				setError('');
				setBusy(true);
				try {
					const data = await call('device-start', { body: { sourceId: source.id } });
					setDevice(data);
				} catch (e) {
					setError(e.message);
				} finally {
					setBusy(false);
				}
			}

			// Poll device authorization
			React.useEffect(() => {
				if (!device) return undefined;
				let alive = true;
				let timer;
				const tick = async () => {
					try {
						const data = await call('device-poll', { body: { sourceId: source.id, transactionId: device.transactionId } });
						if (!alive) return;
						if (data.status === 'authorized') {
							onChanged();
							onClose();
							return;
						}
						if (data.status === 'expired' || data.status === 'denied') {
							setError(data.status);
							setDevice(null);
							return;
						}
					} catch (e) {
						if (alive) setError(e.message);
					}
					if (alive) timer = setTimeout(tick, (device.interval || 5) * 1000);
				};
				timer = setTimeout(tick, (device.interval || 5) * 1000);
				return () => { alive = false; clearTimeout(timer); };
			}, [device]); // eslint-disable-line react-hooks/exhaustive-deps

			const title = `${t('connectTitle')} · ${source.label}`;

			return h(Modal, {
				title, onClose,
				footer: canUseToken && method === 'token'
					? [
						h('button', { className: 'rpa-btn', key: 'c', onClick: onClose, disabled: busy }, t('cancel')),
						h('button', { className: 'rpa-btn rpa-btn-primary', key: 's', onClick: submitToken, disabled: busy || !token.trim() },
							busy ? h(Spinner) : t('submit')),
					]
					: h('button', { className: 'rpa-btn', onClick: onClose }, t('close')),
			},
				supportsDevice
					? h('div', { className: 'rpa-methods' },
						h('button', { type: 'button', className: 'rpa-method', 'data-sel': method === 'device' ? '1' : '0', onClick: () => setMethod('device') },
							h('b', null, t('methodDevice')), h('span', null, t('methodDeviceDesc'))),
						canUseToken ? h('button', { type: 'button', className: 'rpa-method', 'data-sel': method === 'token' ? '1' : '0', onClick: () => setMethod('token') },
							h('b', null, t('methodToken')), h('span', null, t('methodTokenDesc'))) : null)
					: h('div', { className: 'rpa-help' },
					source.kind === 'npm' ? t('npmAuthNote') : t('deviceUnavailable')),

				canUseToken && method === 'token'
					? h('div', { className: 'rpa-field' },
						h('label', { htmlFor: 'rpa-token' }, t('tokenLabel')),
						h('input', {
							id: 'rpa-token', className: 'rpa-input', type: 'password', autoComplete: 'off', autoFocus: true,
							placeholder: source.kind === 'github' ? t('tokenPlaceholderGithub') : t('tokenPlaceholderGeneric'),
							value: token, onChange: (e) => setToken(e.target.value),
							onKeyDown: (e) => { if (e.key === 'Enter' && token.trim()) submitToken(); },
						}),
						h('div', { className: 'rpa-help' }, t(helpKey)))
					: h('div', { className: 'rpa-device' },
						device
							? [
								h('div', { key: 'a', className: 'rpa-line' }, h('span', { className: 'rpa-k' }, t('deviceCode')), h('span', { className: 'rpa-code' }, device.userCode)),
								h('a', { key: 'b', className: 'rpa-btn rpa-btn-primary', href: device.verificationUri, target: '_blank', rel: 'noreferrer' }, t('deviceOpen')),
								h('div', { key: 'c', className: 'rpa-line' }, h(Spinner), h('span', null, t('deviceWaiting'))),
							]
							: h('button', { className: 'rpa-btn rpa-btn-primary', onClick: startDeviceFlow, disabled: busy },
								busy ? h(Spinner) : t('deviceStart'))),

				error ? h('div', { className: 'rpa-error' }, error) : null);
		}

		/* -------------------------------------------------------------- */
		/* Permission check                                                */
		/* -------------------------------------------------------------- */

		function CheckPanel({ t, source }) {
			const [ref, setRef] = React.useState('');
			const [busy, setBusy] = React.useState(false);
			const [error, setError] = React.useState('');
			const [result, setResult] = React.useState(null);

			const placeholder = source.kind === 'github'
				? t('checkInputGithub')
				: source.kind === 'npm' ? t('checkInputNpm') : t('checkInputGitlab');

			async function runCheck() {
				setError('');
				setResult(null);
				setBusy(true);
				try {
					const data = await call('check', { body: { sourceId: source.id, ref } });
					setResult(data);
				} catch (e) {
					setError(e.message);
				} finally {
					setBusy(false);
				}
			}

			const positiveKey = source.kind === 'npm' ? 'canPublish' : 'canPush';
			const negativeKey = source.kind === 'npm' ? 'cannotPublish' : 'cannotPush';
			const flagKey = source.kind === 'npm' ? 'publish' : 'push';

			return h('div', { className: 'rpa-detail' },
				h('div', { className: 'rpa-line' }, h('strong', null, t('checkTitle'))),
				h('div', { className: 'rpa-line', style: { alignItems: 'stretch' } },
					h('input', {
						className: 'rpa-input', style: { flex: 1 }, value: ref, placeholder,
						onChange: (e) => setRef(e.target.value),
						onKeyDown: (e) => { if (e.key === 'Enter' && ref.trim()) runCheck(); },
					}),
					h('button', { className: 'rpa-btn rpa-btn-primary', onClick: runCheck, disabled: busy || !ref.trim() },
						busy ? h(Spinner) : t('checkButton'))),
				error ? h('div', { className: 'rpa-error' }, error) : null,
				result
					? h('div', { className: 'rpa-result', 'data-yes': result[flagKey] ? '1' : '0' },
						h('div', { className: 'rpa-result-title' },
							h('span', { className: 'rpa-dot' }),
							result[flagKey] ? t(positiveKey) : t(negativeKey)),
						h('div', { className: 'rpa-line' }, h('span', { className: 'rpa-k' }, 'ref'), h('span', null, result.ref)),
						result.role ? h('div', { className: 'rpa-line' }, h('span', { className: 'rpa-k' }, t('role')), h('span', null, result.role)) : null,
						typeof result.accessLevel === 'number' ? h('div', { className: 'rpa-line' }, h('span', { className: 'rpa-k' }, t('accessLevel')), h('span', null, String(result.accessLevel))) : null,
						typeof result.access === 'string' ? h('div', { className: 'rpa-line' }, h('span', { className: 'rpa-k' }, t('collaboratorAccess')), h('span', null, result.access)) : null,
						result.reason ? h('div', { className: 'rpa-line' }, h('span', { className: 'rpa-k' }, t('reason')), h('span', null, result.reason)) : null)
					: null);
		}

		/* -------------------------------------------------------------- */
		/* List dialog (repos / packages)                                  */
		/* -------------------------------------------------------------- */

		function ListDialog({ t, source, onClose }) {
			const isNpm = source.kind === 'npm';
			const [items, setItems] = React.useState([]);
			const [nextPage, setNextPage] = React.useState(1);
			const [busy, setBusy] = React.useState(true);
			const [error, setError] = React.useState('');
			const [note, setNote] = React.useState('');

			async function loadPage(page) {
				setBusy(true);
				setError('');
				try {
					if (isNpm) {
						const data = await call(`packages?sourceId=${encodeURIComponent(source.id)}`);
						setItems(data.items);
						setNextPage(null);
						setNote(data.note || '');
					} else {
						const data = await call(`repos?sourceId=${encodeURIComponent(source.id)}&page=${page}`);
						setItems((prev) => (page === 1 ? data.items : [...prev, ...data.items]));
						setNextPage(data.nextPage);
					}
				} catch (e) {
					setError(e.message);
				} finally {
					setBusy(false);
				}
			}

			React.useEffect(() => { loadPage(1); }, []); // eslint-disable-line react-hooks/exhaustive-deps

			const title = isNpm ? t('packagesTitle') : t('reposTitle');

			return h(Modal, {
				title, onClose,
				footer: nextPage
					? [h('button', { className: 'rpa-btn', onClick: () => loadPage(nextPage), disabled: busy }, busy ? h(Spinner) : t('loadMore'))]
					: [h('button', { className: 'rpa-btn rpa-btn-primary', onClick: onClose }, t('close'))],
			},
				error ? h('div', { className: 'rpa-error' }, error) : null,
				note ? h('div', { className: 'rpa-help' }, note) : null,
				items.length === 0 && !busy
					? h('div', { className: 'rpa-help' }, t('emptyList'))
					: h('div', { className: 'rpa-list' },
						items.map((item) => h('div', { className: 'rpa-list-row', key: item.name },
							isNpm
								? [
									h('span', { key: 'n', style: { fontWeight: 600 } }, item.name),
									h('span', { key: 'v', className: 'rpa-tag' }, item.version || ''),
									h('span', { key: 'd', className: 'rpa-spacer' }),
									item.description ? h('span', { key: 'x', style: { color: 'var(--dsw-alias-label-secondary)', maxWidth: '46%', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' } }, item.description) : null,
								]
								: [
									h('span', { key: 'n', style: { fontWeight: 600 } }, item.name),
									h('span', { key: 't', className: 'rpa-tags' },
										item.private ? h('span', { className: 'rpa-tag', key: 'p' }, t('private')) : null,
										item.archived ? h('span', { className: 'rpa-tag', key: 'a' }, t('archived')) : null,
										item.admin ? h('span', { className: 'rpa-tag', key: 'g' }, t('admin')) : null),
									h('span', { key: 's', className: 'rpa-spacer' }),
								]))),
				busy && items.length === 0 ? h('div', { className: 'rpa-line' }, h(Spinner)) : null);
		}

		/* -------------------------------------------------------------- */
		/* Source card                                                     */
		/* -------------------------------------------------------------- */

		function SourceCard({ t, source, reload, busyAll, setBusyAll }) {
			const [expanded, setExpanded] = React.useState(false);
			const [connectOpen, setConnectOpen] = React.useState(false);
			const [listOpen, setListOpen] = React.useState(false);
			const [error, setError] = React.useState('');
			const [copyStatus, setCopyStatus] = React.useState('');

			async function copySavedToken() {
				setCopyStatus('');
				try {
					const data = await call('reveal-token', { body: { sourceId: source.id } });
					await navigator.clipboard.writeText(data.token);
					setCopyStatus(t('copySuccess'));
					setTimeout(() => setCopyStatus(''), 2500);
				} catch (e) {
					setCopyStatus(`${t('copyFailed')}: ${e.message}`);
				}
			}

			async function withBusy(fn) {
				setError('');
				setBusyAll(true);
				try {
					await fn();
					await reload();
				} catch (e) {
					setError(e.message);
				} finally {
					setBusyAll(false);
				}
			}

			const connected = source.connected === true;

			return h('div', { className: 'rpa-card' },
				h('div', { className: 'rpa-card-main' },
					h('div', { className: 'rpa-logo' }, h(SourceLogo, { kind: source.kind })),
					h('div', { style: { display: 'flex', flexDirection: 'column', gap: 3, minWidth: 0 } },
						h('div', { className: 'rpa-id' },
							source.label,
							h('span', { className: 'rpa-badge', 'data-on': connected ? '1' : '0' },
								h('span', { className: 'rpa-dot' }),
								connected ? t('connectedBadge') : t('disconnected'))),
						h('div', { className: 'rpa-host' }, source.id)),
					h('div', { className: 'rpa-spacer' }),
					connected
						? h('div', { className: 'rpa-actions' },
							h('button', { className: 'rpa-btn', onClick: () => setExpanded((v) => !v), disabled: busyAll }, t('check')),
							h('button', {
								className: 'rpa-btn rpa-btn-danger', disabled: busyAll,
								onClick: () => withBusy(async () => {
									if (!window.confirm(t('disconnectConfirm'))) return;
									await call('disconnect', { body: { sourceId: source.id } });
								}),
							}, t('disconnect')))
						: h('button', {
							className: 'rpa-btn rpa-btn-primary', disabled: busyAll,
							onClick: () => setConnectOpen(true),
						}, busyAll ? h(Spinner) : t('connect'))),

				connected && expanded
					? h('div', null,
						h('div', { className: 'rpa-detail' },
							h('div', { className: 'rpa-line' }, h('span', { className: 'rpa-k' }, t('connectedAs')), h('strong', null, source.account || '-')),
							h('div', { className: 'rpa-line' }, h('span', { className: 'rpa-k' }, t('scopes'))),
							source.scopes && source.scopes.length
								? h('div', { className: 'rpa-chips' }, source.scopes.map((s) => h('span', { className: 'rpa-chip', key: s }, s)))
								: h('div', { className: 'rpa-help' }, t('noScopes')),
							source.validatedAt
								? h('div', { className: 'rpa-line' }, h('span', { className: 'rpa-k' }, t('validatedAt')), h('span', null, formatTime(source.validatedAt)))
								: null,
							h('div', { className: 'rpa-actions' },
								h('button', { className: 'rpa-btn', disabled: busyAll, onClick: copySavedToken }, t('copyToken')),
								h('button', { className: 'rpa-btn', disabled: busyAll, onClick: () => withBusy(() => call('refresh', { body: { sourceId: source.id } })) }, t('refresh')),
								h('button', { className: 'rpa-btn', disabled: busyAll, onClick: () => setListOpen(true) },
									source.kind === 'npm' ? t('browsePackages') : t('browseRepos'))),
							copyStatus ? h('div', { className: copyStatus.startsWith(t('copyFailed')) ? 'rpa-error' : 'rpa-ok' }, copyStatus) : null,
							error ? h('div', { className: 'rpa-error' }, error) : null),
						h(CheckPanel, { t, source }))
					: error ? h('div', { className: 'rpa-detail' }, h('div', { className: 'rpa-error' }, error)) : null,

				connectOpen ? h(ConnectDialog, { t, source, onClose: () => setConnectOpen(false), onChanged: reload }) : null,
				listOpen ? h(ListDialog, { t, source, onClose: () => setListOpen(false) }) : null);
		}

		function formatTime(iso) {
			try {
				const d = new Date(iso);
				const pad = (n) => String(n).padStart(2, '0');
				return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
			} catch {
				return iso;
			}
		}

		/* -------------------------------------------------------------- */
		/* Section                                                         */
		/* -------------------------------------------------------------- */

		function Section({ t: tProp }) {
			const [state, setState] = React.useState(null);
			const [error, setError] = React.useState('');
			const [busyAll, setBusyAll] = React.useState(false);
			const t = typeof tProp === 'function' ? tProp : (k) => k;

			const reload = React.useCallback(async () => {
				try {
					const data = await call('state');
					setState(data);
					setError('');
				} catch (e) {
					setError(e.message);
				}
			}, []);

			React.useEffect(() => { reload(); }, [reload]);

			return h('div', { className: 'rpa-wrap' },
				h(Styles),
				h('div', { className: 'rpa-head' },
					h('div', { className: 'rpa-title' }, t('pageTitle')),
					h('div', { className: 'rpa-desc' }, t('pageDesc'))),
				error ? h('div', { className: 'rpa-error' }, `${t('loadFailed')}: ${error}`) : null,
				h('div', { className: 'rpa-cards' },
					state
						? state.sources.map((source) => h(SourceCard, { key: source.id, t, source, reload, busyAll, setBusyAll }))
						: h('div', { className: 'rpa-line' }, h(Spinner))));
		}

		/* -------------------------------------------------------------- */
		/* Client plugin                                                   */
		/* -------------------------------------------------------------- */

		const inject = ['slots', 'locale'];

		function apply(ctx) {
			let bindT = (k) => k;
			ctx.effect(() => {
				try {
					return ctx.locale.register(NS, { zh, en });
				} catch {
					return () => {};
				}
			}, 'repo-push-access: dictionaries');
			try {
				bindT = ctx.locale.bind(NS);
			} catch {}

			ctx.slots.inject('settings.section', () => ctx.slots.register({
				name: 'settings.section',
				id: 'repo-push-access',
				order: 30,
				label: () => bindT('nav'),
				locale: NS,
			}, Section));
		}

		return { inject, apply };
	},
});
