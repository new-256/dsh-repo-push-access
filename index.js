import { spawn } from 'node:child_process';
import { mkdtemp, writeFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';

/**
 * Repo Push Access — Host half.
 * Manages user-authorized push credentials for GitHub, npm and configurable
 * GitLab / private registry sources. Credentials are stored as grant records
 * via the `credentials` service, exposed to the Client through /api routes and
 * to the Agent through the `repo_push_access` tool.
 */

const NS_PREFIX = 'repo-push-access/';

/**
 * Host-side plugin version. Reported by `publish` with `dryRun`, so a loaded
 * Host can be told apart from an older cached module without side effects.
 */
const PLUGIN_VERSION = '1.0.2';

const DEFAULT_REQUEST_TIMEOUT_MS = 15000;

/**
 * Fold a source id into one legal credential-key segment.
 *
 * The `credentials` service admits keys of the exact shape `<scope>/<id>`,
 * where both segments must match `/^[a-z][a-z0-9-]*$/`. A source id is a host
 * or a user-chosen label, so it may carry dots, uppercase or other characters
 * the key grammar rejects — `github.com` would make the whole credential
 * document unreadable at the next boot and take the required `credentials`
 * plugin down with it. Fold every illegal run into a single `-`, and make sure
 * the segment still opens with a letter.
 * @param {string} value - the raw source id.
 * @returns {string} a legal key segment.
 */
function keySegment(value) {
	const slug = String(value).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-{2,}/g, '-').replace(/^-+|-+$/g, '');
	if (slug === '') return 'source';
	return /^[a-z]/.test(slug) ? slug : `s-${slug}`;
}

class AccessError extends Error {
	/** @param {string} message @param {string} [code] */
	constructor(message, code = 'invalid-credential') {
		super(message);
		this.name = 'AccessError';
		this.code = code;
	}
}

/** Fetch with a timeout; aborts both the timer and the request. */
async function fetchTimed(input, init = {}, timeoutMs = DEFAULT_REQUEST_TIMEOUT_MS) {
	const ctrl = new AbortController();
	const timer = setTimeout(() => ctrl.abort(), timeoutMs);
	try {
		const signal = init.signal
			? AbortSignal.any([ctrl.signal, init.signal])
			: ctrl.signal;
		return await fetch(input, { ...init, signal });
	} finally {
		clearTimeout(timer);
	}
}

function runCommand(command, args, cwd, env, signal) {
	const safeCwd = typeof cwd === 'string' ? cwd : cwd && typeof cwd.path === 'string' ? cwd.path : cwd && typeof cwd.workspace === 'string' ? cwd.workspace : process.cwd();
	return new Promise((resolve, reject) => {
		const child = spawn(command, args, { cwd: safeCwd, env, windowsHide: true, shell: false });
		let stdout = '';
		let stderr = '';
		child.stdout.on('data', (chunk) => { stdout = (stdout + chunk.toString()).slice(-4000); });
		child.stderr.on('data', (chunk) => { stderr = (stderr + chunk.toString()).slice(-4000); });
		const abort = () => child.kill();
		if (signal) signal.addEventListener('abort', abort, { once: true });
		child.on('error', reject);
		child.on('close', (code) => {
			if (signal) signal.removeEventListener('abort', abort);
			resolve({ code: code ?? 1, stdout: stdout.slice(-4000), stderr: stderr.slice(-4000) });
		});
	});
}

function defaultSources(config) {
	const githubDevice = typeof config.github?.deviceClientId === 'string'
		&& config.github.deviceClientId.trim() !== ''
		? config.github.deviceClientId.trim()
		: '';
	return [
		{
			id: 'github.com',
			kind: 'github',
			label: 'GitHub',
			apiBase: 'https://api.github.com',
			deviceClientId: githubDevice,
			deviceScopes: typeof config.github?.deviceScopes === 'string' && config.github.deviceScopes.trim() !== ''
				? config.github.deviceScopes.trim()
				: 'repo workflow',
		},
		{
			id: 'registry.npmjs.org',
			kind: 'npm',
			label: 'npm',
			registry: 'https://registry.npmjs.org',
		},
		...normalizeExtras(config.extraSources),
	];
}

function normalizeExtras(extras) {
	if (!Array.isArray(extras)) return [];
	/** @type {Array<Record<string, unknown>>} */
	const out = [];
	for (const raw of extras) {
		if (typeof raw !== 'object' || raw === null) continue;
		const id = typeof raw.id === 'string' ? raw.id.trim() : '';
		const kind = raw.kind === 'gitlab' || raw.kind === 'github' || raw.kind === 'npm' ? raw.kind : '';
		if (!id || !kind) continue;
		const label = typeof raw.label === 'string' && raw.label.trim() !== '' ? raw.label.trim() : id;
		if (kind === 'npm') {
			const registry = typeof raw.registry === 'string' ? raw.registry.trim() : '';
			if (!/^https?:\/\//.test(registry)) continue;
			out.push({ id, kind, label, registry: registry.replace(/\/+$/, '') });
		} else {
			const apiBase = typeof raw.apiBase === 'string' ? raw.apiBase.trim() : '';
			if (!/^https?:\/\//.test(apiBase)) continue;
			out.push({
				id, kind, label,
				apiBase: apiBase.replace(/\/+$/, ''),
				...raw.kind === 'github' && typeof raw.deviceClientId === 'string' && raw.deviceClientId.trim() !== ''
					? { deviceClientId: raw.deviceClientId.trim(), deviceScopes: typeof raw.deviceScopes === 'string' ? raw.deviceScopes.trim() : 'repo workflow' }
					: {},
			});
		}
	}
	return out;
}

/* ------------------------------------------------------------------ */
/* Validators                                                          */
/* ------------------------------------------------------------------ */

async function validateGithub(token, source, signal) {
	const res = await fetchTimed(new URL('/user', source.apiBase), {
		method: 'GET',
		signal,
		headers: {
			authorization: `Bearer ${token}`,
			'user-agent': 'DSH-RepoPushAccess',
			accept: 'application/vnd.github+json',
		},
	});
	if (res.status === 401) throw new AccessError('GitHub 拒绝了该令牌（401 Unauthorized），请检查令牌是否正确或已过期。');
	if (res.status === 403) {
		const text = await res.text().catch(() => '');
		throw new AccessError(`GitHub 拒绝访问（403）：${text.slice(0, 160) || '令牌可能缺少所需权限或触发了速率限制。'}`);
	}
	if (!res.ok) throw new AccessError(`GitHub 返回异常状态码 ${res.status}。`, 'upstream-error');
	const data = await res.json();
	if (typeof data?.login !== 'string') throw new AccessError('GitHub 返回内容无法解析。', 'upstream-error');
	const scopeHeader = res.headers.get('x-oauth-scopes');
	const scopes = typeof scopeHeader === 'string'
		? scopeHeader.split(',').map((s) => s.trim()).filter(Boolean)
		: [];
	return {
		account: data.login,
		scopes,
		extra: {
			id: data.id,
			avatarUrl: typeof data.avatar_url === 'string' ? data.avatar_url : undefined,
			fineGrained: token.startsWith('github_pat_'),
		},
	};
}

async function validateGitlab(token, source, signal) {
	const res = await fetchTimed(new URL('/api/v4/user', source.apiBase), {
		signal,
		headers: { 'private-token': token, accept: 'application/json' },
	});
	if (res.status === 401) throw new AccessError(`${source.label} 拒绝了该令牌（401 Unauthorized）。`);
	if (!res.ok) throw new AccessError(`${source.label} 返回异常状态码 ${res.status}。`, 'upstream-error');
	const data = await res.json();
	if (typeof data?.username !== 'string') throw new AccessError(`${source.label} 返回内容无法解析。`, 'upstream-error');
	return {
		account: data.username,
		scopes: [],
		extra: { id: data.id, name: data.name },
	};
}

async function validateNpm(token, source, signal) {
	const res = await fetchTimed(new URL('/-/whoami', source.registry), {
		signal,
		headers: { authorization: `Bearer ${token}`, accept: 'application/json' },
	});
	if (res.status === 401) throw new AccessError(`${source.label} 拒绝了该令牌（401 Unauthorized）。`);
	if (!res.ok) throw new AccessError(`${source.label} 返回异常状态码 ${res.status}。`, 'upstream-error');
	const data = await res.json().catch(() => null);
	const username = typeof data?.username === 'string' ? data.username : '';
	if (!username) throw new AccessError(`${source.label} 未返回账号名。`, 'upstream-error');
	return { account: username, scopes: [], extra: {} };
}

async function validateToken(token, source, signal) {
	if (source.kind === 'github') return validateGithub(token, source, signal);
	if (source.kind === 'gitlab') return validateGitlab(token, source, signal);
	return validateNpm(token, source, signal);
}

/* ------------------------------------------------------------------ */
/* Manager                                                             */
/* ------------------------------------------------------------------ */

class RepoPushManager {
	/**
	 * @param {import('@deepseek-ai/cordis').Context} ctx
	 * @param {Record<string, unknown>} config
	 */
	constructor(ctx, config) {
		this.ctx = ctx;
		this.sources = defaultSources(config || {});
		/** @type {Map<string, Record<string, unknown>>} */
		this.deviceTx = new Map();
	}

	/** @param {string} id */
	findSource(id) {
		return this.sources.find((s) => s.id === id);
	}

	keyOf(source) {
		return /** @type {import('@deepseek-ai/dsh-authorization').CredentialKey} */ (NS_PREFIX + keySegment(source.id));
	}

	/** @param {Record<string, unknown>} source */
	async readGrant(source) {
		const record = await this.ctx.credentials.readRecord(this.keyOf(source));
		if (record === undefined || record.kind !== 'grant') return undefined;
		const payload = record.payload;
		if (typeof payload !== 'object' || payload === null) return undefined;
		return /** @type {Record<string, unknown>} */ (payload);
	}

	async state() {
		return {
			sources: await Promise.all(this.sources.map(async (source) => {
				const grant = await this.readGrant(source).catch(() => undefined);
				return {
					id: source.id,
					kind: source.kind,
					label: source.label,
					connected: grant !== undefined,
					deviceSupported: source.kind === 'github' && typeof source.deviceClientId === 'string' && source.deviceClientId !== '',
					...grant ? {
						account: String(grant.account ?? ''),
						scopes: Array.isArray(grant.scopes) ? grant.scopes : [],
						method: String(grant.method ?? 'token'),
						validatedAt: grant.validatedAt,
						tokenMasked: maskToken(String(grant.token ?? '')),
						extra: grant.extra ?? {},
					} : {},
				};
			})),
		};
	}

	/**
	 * Validate and commit one token.
	 * @param {string} sourceId @param {string} token @param {'token'|'device'} method
	 */
	async connect(sourceId, token, method = 'token', signal) {
		const source = this.findSource(sourceId);
		if (!source) throw new AccessError(`未知来源：${sourceId}`, 'unknown-source');
		const trimmed = typeof token === 'string' ? token.trim() : '';
		if (!trimmed) throw new AccessError('令牌不能为空。');
		const info = await validateToken(trimmed, source, signal);
		const grant = {
			v: 1,
			sourceId: source.id,
			kind: source.kind,
			account: info.account,
			scopes: info.scopes,
			method,
			token: trimmed,
			validatedAt: new Date().toISOString(),
			extra: info.extra,
		};
		await this.ctx.credentials.modifyRecord(this.keyOf(source), async () => ({ kind: 'grant', payload: grant }));
		return { id: source.id, account: info.account, scopes: info.scopes };
	}

	async revealToken(sourceId) {
		const source = this.findSource(sourceId);
		if (!source) throw new AccessError(`未知来源：${sourceId}`, 'unknown-source');
		const grant = await this.readGrant(source);
		const token = typeof grant?.token === 'string' ? grant.token : '';
		if (!token) throw new AccessError('当前来源没有可复制的已保存凭据。', 'not-connected');
		return { sourceId: source.id, token };
	}

	async publish(input, signal) {
		const workspaceValue = input.workspace;
		const workspace = typeof workspaceValue === 'string'
			? workspaceValue.trim()
			: workspaceValue && typeof workspaceValue === 'object' && typeof workspaceValue.path === 'string'
				? workspaceValue.path.trim()
				: workspaceValue && typeof workspaceValue === 'object' && typeof workspaceValue.workspace === 'string'
					? workspaceValue.workspace.trim()
					: '';
		if (!workspace) throw new AccessError('发布操作必须指定 workspace。', 'invalid-input');
		if (input.confirm !== 'PUBLISH_REPO_PUSH_ACCESS_1_0_0') throw new AccessError('发布前必须明确确认：confirm=PUBLISH_REPO_PUSH_ACCESS_1_0_0。', 'confirmation-required');
		const result = { workspace, github: null, npm: null };
		if (input.dryRun === true) return { workspace, pluginVersion: PLUGIN_VERSION, github: input.githubRepo || null, npm: input.npmPublish === true ? 'dry-run' : null, dryRun: true };
		if (typeof input.githubRepo === 'string' && input.githubRepo.trim()) {
			const github = await this.readGrant(this.findSource('github.com'));
			if (!github?.token) throw new AccessError('GitHub 尚未连接，请先在插件页面完成连接。', 'not-connected');
			const repo = input.githubRepo.trim().replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/$/, '');
			if (!/^[^/\s]+\/[^/\s]+$/.test(repo)) throw new AccessError('githubRepo 必须是 owner/repo。', 'invalid-input');
			const env = { ...process.env, GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'http.https://github.com/.extraheader', GIT_CONFIG_VALUE_0: `AUTHORIZATION: basic ${Buffer.from(`x-access-token:${github.token}`).toString('base64')}` };
			const [owner, repoName] = repo.split('/');
			const branch = typeof input.branch === 'string' && input.branch.trim() !== '' ? input.branch.trim() : 'main';
			const message = typeof input.commitMessage === 'string' && input.commitMessage.trim() !== ''
				? input.commitMessage.trim()
				: `chore: publish ${new Date().toISOString().slice(0, 10)}`;
			let checkRes = await fetchTimed(new URL(`/repos/${repo}`, 'https://api.github.com'), { headers: { authorization: `Bearer ${github.token}`, accept: 'application/vnd.github+json', 'user-agent': 'DSH-RepoPushAccess' } });
			if (checkRes.status === 404) {
				// A personal target is created under the authenticated user; an organisation
				// target must go through /orgs/{owner}/repos or the repository lands in the
				// wrong namespace.
				const login = typeof github.account === 'string' ? github.account.toLowerCase() : '';
				const createPath = login !== '' && owner.toLowerCase() === login ? '/user/repos' : `/orgs/${owner}/repos`;
				checkRes = await fetchTimed(new URL(createPath, 'https://api.github.com'), {
					method: 'POST',
					headers: { authorization: `Bearer ${github.token}`, accept: 'application/vnd.github+json', 'content-type': 'application/json', 'user-agent': 'DSH-RepoPushAccess' },
					body: JSON.stringify({ name: repoName, private: input.private !== false, auto_init: false }),
				});
				if ([403, 404].includes(checkRes.status)) throw new AccessError(`无法在 ${owner} 下创建仓库 ${repoName}（HTTP ${checkRes.status}）；请确认 owner 存在且当前账号有创建权限。`, 'target-not-found');
				if (![201, 422].includes(checkRes.status) && !checkRes.ok) throw new AccessError(`创建 GitHub 仓库失败：HTTP ${checkRes.status}`, 'upstream-error');
				if (checkRes.status === 422) {
					const existing = await fetchTimed(new URL(`/repos/${repo}`, 'https://api.github.com'), { headers: { authorization: `Bearer ${github.token}`, accept: 'application/vnd.github+json', 'user-agent': 'DSH-RepoPushAccess' } });
					if (!existing.ok) throw new AccessError(`GitHub 仓库创建冲突：${repo}`, 'target-conflict');
				}
				result.githubCreated = true;
			} else if (!checkRes.ok) throw new AccessError(`GitHub 仓库预检失败：HTTP ${checkRes.status}`, 'upstream-error');

			// A brand-new project is not a Git repository yet. Publishing must initialize
			// it; refusing here is what made every fresh project fail to push.
			let r = await runCommand('git', ['-C', workspace, 'rev-parse', '--is-inside-work-tree'], workspace, env, signal);
			if (r.code !== 0) {
				r = await runCommand('git', ['-C', workspace, 'init', '-b', branch], workspace, env, signal);
				if (r.code !== 0) throw new AccessError(`初始化 Git 仓库失败：${r.stderr || r.stdout}`, 'publish-failed');
				result.gitInitialized = true;
			}

			// Git refuses to commit without an identity; surface it instead of failing opaquely.
			const nameOut = await runCommand('git', ['-C', workspace, 'config', 'user.name'], workspace, env, signal);
			const emailOut = await runCommand('git', ['-C', workspace, 'config', 'user.email'], workspace, env, signal);
			if (nameOut.stdout.trim() === '' || emailOut.stdout.trim() === '') {
				throw new AccessError('Git 未配置 user.name / user.email，无法创建提交。请先执行 git config --global user.name "名字" 与 git config --global user.email "邮箱"。', 'git-identity-missing');
			}

			const remote = `https://github.com/${repo}.git`;
			r = await runCommand('git', ['-C', workspace, 'remote', 'get-url', 'origin'], workspace, env, signal);
			if (r.code === 0 && r.stdout.trim() !== remote) throw new AccessError(`当前 origin 是 ${r.stdout.trim()}，与目标 ${remote} 不一致；请先在项目内明确调整 remote。`, 'remote-mismatch');
			if (r.code !== 0) {
				r = await runCommand('git', ['-C', workspace, 'remote', 'add', 'origin', remote], workspace, env, signal);
				if (r.code !== 0) throw new AccessError(`添加 remote origin 失败：${r.stderr || r.stdout}`, 'publish-failed');
			}

			for (const args of [['add', '-A'], ['commit', '-m', message]]) {
				r = await runCommand('git', ['-C', workspace, ...args], workspace, env, signal);
				if (r.code === 0) continue;
				if (args[0] === 'commit' && /nothing to commit|no changes added/i.test(`${r.stdout} ${r.stderr}`)) continue;
				throw new AccessError(`GitHub 发布失败（git ${args[0]}）：${r.stderr || r.stdout}`, 'publish-failed');
			}

			// A project normally targets a repository this call just created (empty), but a
			// repository prepared on the web already carries a stub commit. A plain push is
			// then rejected as non-fast-forward, so integrate that branch once and retry
			// instead of leaving the project unpushed.
			const pushArgs = ['-u', 'origin', `HEAD:${branch}`];
			const pushed = await runCommand('git', ['-C', workspace, 'push', ...pushArgs], workspace, env, signal);
			if (pushed.code !== 0) {
				if (!/non-fast-forward|fetch first|rejected/i.test(`${pushed.stdout} ${pushed.stderr}`)) {
					throw new AccessError(`GitHub 推送失败：${pushed.stderr || pushed.stdout}`, 'publish-failed');
				}
				const fetched = await runCommand('git', ['-C', workspace, 'fetch', 'origin', branch], workspace, env, signal);
				if (fetched.code !== 0) throw new AccessError(`远程分支 ${branch} 已存在但无法获取：${fetched.stderr || fetched.stdout}`, 'publish-failed');
				const merged = await runCommand('git', ['-C', workspace, 'merge', '--allow-unrelated-histories', '--no-edit', 'FETCH_HEAD'], workspace, env, signal);
				if (merged.code !== 0) {
					await runCommand('git', ['-C', workspace, 'merge', '--abort'], workspace, env, signal);
					throw new AccessError(`远程 ${branch} 分支已有内容，自动合并失败（可能存在文件冲突）。请在项目中手动合并后重试：${merged.stderr || merged.stdout}`, 'merge-conflict');
				}
				const retried = await runCommand('git', ['-C', workspace, 'push', ...pushArgs], workspace, env, signal);
				if (retried.code !== 0) throw new AccessError(`合并远程分支后推送仍失败：${retried.stderr || retried.stdout}`, 'publish-failed');
				result.mergedRemote = true;
			}

			if (input.pushTags === true) {
				r = await runCommand('git', ['-C', workspace, 'push', 'origin', '--tags'], workspace, env, signal);
				if (r.code !== 0) throw new AccessError(`推送 Git 标签失败：${r.stderr || r.stdout}`, 'publish-failed');
				result.tagsPushed = true;
			}
			result.github = { repo, branch, pushed: true, initialized: result.gitInitialized === true };
		}
		if (input.npmPublish === true) {
			const manifestPath = join(workspace, 'package.json');
			let manifest;
			try { manifest = JSON.parse(await (await import('node:fs/promises')).readFile(manifestPath, 'utf8')); }
			catch { throw new AccessError('workspace 缺少有效 package.json，无法发布 npm 包。', 'invalid-package'); }
			if (manifest.private === true) throw new AccessError('package.json 标记为 private，npm 不允许发布；请明确改为 false。', 'private-package');
			if (typeof manifest.name !== 'string' || manifest.name.startsWith('@local/')) throw new AccessError('请先在 package.json 设置正式 npm 包名（不可使用 @local scope）。', 'invalid-package-name');
			const npm = await this.readGrant(this.findSource('registry.npmjs.org'));
			if (!npm?.token) throw new AccessError('npm 尚未连接，请先在插件页面完成连接。', 'not-connected');
			const dir = await mkdtemp(join(tmpdir(), 'dsh-rpa-npm-'));
			const config = join(dir, 'npmrc');
			try {
				await writeFile(config, `//registry.npmjs.org/:_authToken=${npm.token}\nalways-auth=true\n`, { encoding: 'utf8', mode: 0o600 });
				const npmCli = join(dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js');
				const r = await runCommand(process.execPath, [npmCli, 'publish', '--registry', 'https://registry.npmjs.org/'], workspace, { ...process.env, NPM_CONFIG_USERCONFIG: config }, signal);
				if (r.code !== 0) throw new AccessError(`npm 发布失败：${r.stderr || r.stdout}`, 'publish-failed');
				result.npm = { published: true };
			} finally { await rm(dir, { recursive: true, force: true }); }
		}
		if (!result.github && !result.npm) throw new AccessError('至少指定 githubRepo 或 npmPublish=true。', 'invalid-input');
		return result;
	}

	async disconnect(sourceId) {
		const source = this.findSource(sourceId);
		if (!source) throw new AccessError(`未知来源：${sourceId}`, 'unknown-source');
		this.dropDevice(source.id);
		await this.ctx.credentials.deleteRecord(this.keyOf(source));
		return { id: source.id, connected: false };
	}

	async refresh(sourceId, signal) {
		const source = this.findSource(sourceId);
		if (!source) throw new AccessError(`未知来源：${sourceId}`, 'unknown-source');
		const grant = await this.readGrant(source);
		if (!grant) throw new AccessError('当前未连接，无法刷新。', 'not-connected');
		return await this.connect(source.id, String(grant.token ?? ''), String(grant.method ?? 'token') === 'device' ? 'device' : 'token', signal);
	}

	/* ---------------- GitHub device flow ---------------- */

	async startDevice(sourceId) {
		const source = this.findSource(sourceId);
		if (!source || source.kind !== 'github' || !source.deviceClientId) {
			throw new AccessError('该来源不支持浏览器设备授权。', 'unsupported');
		}
		this.dropDevice(source.id);
		const res = await fetchTimed('https://github.com/login/device/code', {
			method: 'POST',
			headers: { accept: 'application/json', 'content-type': 'application/json' },
			body: JSON.stringify({ client_id: source.deviceClientId, scope: source.deviceScopes || 'repo workflow' }),
		});
		if (!res.ok) throw new AccessError(`启动设备授权失败（HTTP ${res.status}）。`, 'upstream-error');
		const data = await res.json();
		for (const field of ['device_code', 'user_code', 'verification_uri', 'expires_in', 'interval']) {
			if (data[field] === undefined) throw new AccessError('GitHub 设备授权响应不完整。', 'upstream-error');
		}
		const txId = `tx-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
		const tx = {
			id: txId,
			sourceId: source.id,
			userCode: String(data.user_code),
			verificationUri: String(data.verification_uri),
			expiresAt: Date.now() + Number(data.expires_in) * 1000,
			interval: Math.max(Number(data.interval) || 5, 5),
			deviceCode: String(data.device_code),
			nextPollAt: 0,
			status: 'pending',
		};
		this.deviceTx.set(this.txKey(source.id, txId), tx);
		return {
			transactionId: txId,
			userCode: tx.userCode,
			verificationUri: tx.verificationUri,
			expiresAt: new Date(tx.expiresAt).toISOString(),
			interval: tx.interval,
		};
	}

	async pollDevice(sourceId, transactionId) {
		const source = this.findSource(sourceId);
		if (!source) throw new AccessError(`未知来源：${sourceId}`, 'unknown-source');
		const key = this.txKey(sourceId, transactionId);
		const tx = this.deviceTx.get(key);
		if (!tx) throw new AccessError('设备授权会话不存在或已结束。', 'no-transaction');
		if (Date.now() > /** @type {number} */ (tx.expiresAt)) {
			this.deviceTx.delete(key);
			return { status: 'expired' };
		}
		if (Date.now() < /** @type {number} */ (tx.nextPollAt)) {
			return { status: /** @type {string} */ (tx.status) };
		}
		tx.nextPollAt = Date.now() + /** @type {number} */ (tx.interval) * 1000;
		const res = await fetchTimed('https://github.com/login/oauth/access_token', {
			method: 'POST',
			headers: { accept: 'application/json', 'content-type': 'application/json' },
			body: JSON.stringify({
				client_id: source.deviceClientId,
				device_code: tx.deviceCode,
				grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
			}),
		});
		const data = await res.json().catch(() => ({}));
		if (typeof data.access_token === 'string' && data.access_token !== '') {
			await this.connect(sourceId, data.access_token, 'device');
			this.deviceTx.delete(key);
			return { status: 'authorized' };
		}
		switch (data.error) {
			case 'authorization_pending': tx.status = 'pending'; return { status: 'pending' };
			case 'slow_down':
				tx.interval = Number(data.interval) || /** @type {number} */ (tx.interval) + 5;
				tx.nextPollAt = Date.now() + /** @type {number} */ (tx.interval) * 1000;
				tx.status = 'pending';
				return { status: 'pending' };
			case 'expired_token':
				this.deviceTx.delete(key);
				return { status: 'expired' };
			case 'access_denied':
				this.deviceTx.delete(key);
				return { status: 'denied' };
			default:
				tx.status = 'pending';
				return { status: 'pending' };
		}
	}

	dropDevice(sourceId) {
		for (const key of [...this.deviceTx.keys()]) {
			if (key.startsWith(`${sourceId}::`)) this.deviceTx.delete(key);
		}
	}

	txKey(sourceId, txId) {
		return `${sourceId}::${txId}`;
	}

	/* ---------------- Permission inspection ---------------- */

	async githubRepos(sourceId, page) {
		const source = this.findSource(sourceId);
		if (!source || source.kind !== 'github') throw new AccessError('该来源不支持仓库列表。', 'unsupported');
		const grant = await this.readGrant(source);
		if (!grant) throw new AccessError('当前未连接。', 'not-connected');
		const pageNum = Math.max(1, Number(page) || 1);
		const url = new URL('/user/repos', source.apiBase);
		url.searchParams.set('per_page', '100');
		url.searchParams.set('page', String(pageNum));
		url.searchParams.set('affiliation', 'collaborator,owner,organization_member');
		url.searchParams.set('sort', 'pushed');
		const res = await fetchTimed(url, {
			headers: {
				authorization: `Bearer ${grant.token}`,
				'user-agent': 'DSH-RepoPushAccess',
				accept: 'application/vnd.github+json',
			},
		});
		if (res.status === 401) throw new AccessError('令牌已失效（401），请重新登录。');
		if (res.status === 403) {
			throw new AccessError('令牌无权读取仓库列表：经典令牌需勾选 repo 权限，细粒度令牌需授予 Repository Metadata 读取权限。');
		}
		if (!res.ok) throw new AccessError(`GitHub HTTP ${res.status}`, 'upstream-error');
		const list = await res.json();
		if (!Array.isArray(list)) throw new AccessError('GitHub 返回内容无法解析。', 'upstream-error');
		const items = list
			.filter((repo) => repo?.permissions && repo.permissions.push === true)
			.map((repo) => ({
				name: repo.full_name,
				private: repo.private === true,
				archived: repo.archived === true,
				admin: repo.permissions.admin === true,
				pushedAt: repo.pushed_at,
				url: repo.html_url,
			}));
		return { items, nextPage: list.length === 100 ? pageNum + 1 : null };
	}

	async check(sourceId, ref) {
		const source = this.findSource(sourceId);
		if (!source) throw new AccessError(`未知来源：${sourceId}`, 'unknown-source');
		const grant = await this.readGrant(source);
		if (!grant) throw new AccessError('当前未连接。', 'not-connected');
		const target = typeof ref === 'string' ? ref.trim() : '';
		if (!target) throw new AccessError('请输入要检测的仓库/包名。');

		if (source.kind === 'github') {
			const repoId = target.replace(/^https?:\/\/github\.com\//, '').replace(/\.git$/, '').replace(/\/+$/, '');
			if (!/^[^/\s]+\/[^/\s]+$/.test(repoId)) throw new AccessError('请输入 owner/repo 形式的仓库标识。');
			const res = await fetchTimed(new URL(`/repos/${repoId}`, source.apiBase), {
				headers: {
					authorization: `Bearer ${grant.token}`,
					'user-agent': 'DSH-RepoPushAccess',
					accept: 'application/vnd.github+json',
				},
			});
			if (res.status === 404) return { ref: repoId, push: false, reason: '仓库不存在或令牌无权查看（404）' };
			if (res.status === 401) throw new AccessError('令牌已失效（401），请重新登录。');
			if (!res.ok) throw new AccessError(`GitHub HTTP ${res.status}`, 'upstream-error');
			const data = await res.json();
			const p = data.permissions || {};
			return {
				ref: repoId,
				push: p.push === true,
				admin: p.admin === true,
				maintain: p.maintain === true,
				private: data.private === true,
				role: p.admin ? 'admin' : p.maintain ? 'maintain' : p.push ? 'write' : 'read/none',
			};
		}

		if (source.kind === 'gitlab') {
			const encoded = encodeURIComponent(target.replace(/^https?:\/\/[^/]+\/?/, '').replace(/\.git$/, ''));
			const res = await fetchTimed(new URL(`/api/v4/projects/${encoded}`, source.apiBase), {
				headers: { 'private-token': grant.token, accept: 'application/json' },
			});
			if (res.status === 404) return { ref: target, push: false, reason: '项目不存在或令牌无权查看（404）' };
			if (!res.ok) throw new AccessError(`${source.label} HTTP ${res.status}`, 'upstream-error');
			const data = await res.json();
			const level = data.permissions?.project_access?.access_level
				?? data.permissions?.group_access?.access_level
				?? 0;
			return { ref: data.path_with_namespace, push: level >= 30, accessLevel: level };
		}

		// npm: collaborators endpoint returns 404/403 for non-collaborators
		const name = target;
		const res = await fetchTimed(new URL(`/-/package/${encodeURIComponent(name)}/collaborators?format=cli`, source.registry), {
			headers: { authorization: `Bearer ${grant.token}`, accept: 'application/json' },
		});
		if (res.status === 404 || res.status === 403) {
			return { ref: name, publish: false, reason: `非协作者（HTTP ${res.status}）` };
		}
		if (!res.ok) throw new AccessError(`${source.label} HTTP ${res.status}`, 'upstream-error');
		const data = await res.json().catch(() => null);
		const username = grant.account;
		const access = data && typeof data === 'object' ? data[username] : undefined;
		return {
			ref: name,
			publish: access === 'write',
			access: typeof access === 'string' ? access : 'unknown',
			collaborators: data,
		};
	}

	async npmPackages(sourceId) {
		const source = this.findSource(sourceId);
		if (!source || source.kind !== 'npm') throw new AccessError('该来源不支持包列表。', 'unsupported');
		const grant = await this.readGrant(source);
		if (!grant) throw new AccessError('当前未连接。', 'not-connected');
		const url = new URL('/-/v1/search', source.registry);
		url.searchParams.set('text', `maintainer:${grant.account}`);
		url.searchParams.set('size', '100');
		const res = await fetchTimed(url, { headers: acceptHeader() });
		if (!res.ok) throw new AccessError(`${source.label} HTTP ${res.status}`, 'upstream-error');
		const data = await res.json().catch(() => null);
		const objects = Array.isArray(data?.objects) ? data.objects : [];
		return {
			account: grant.account,
			items: objects.map((o) => ({
				name: o.package?.name,
				version: o.package?.version,
				description: o.package?.description,
			})).filter((o) => typeof o.name === 'string'),
			note: '搜索索引可能存在延迟，最新包未必立即出现。',
		};
	}
}

function acceptHeader() {
	return { accept: 'application/json' };
}

function maskToken(token) {
	if (!token) return '';
	if (token.length <= 12) return '••••';
	return `${token.slice(0, token.startsWith('github_pat_') ? 11 : 4)}••••${token.slice(-4)}`;
}

/* ------------------------------------------------------------------ */
/* HTTP routes                                                         */
/* ------------------------------------------------------------------ */

const JSON_HEADERS = {
	'content-type': 'application/json; charset=utf-8',
	'referrer-policy': 'no-referrer',
};

function writeJson(res, status, body) {
	res.writeHead(status, { ...JSON_HEADERS, 'cache-control': 'no-store' });
	res.end(JSON.stringify(body));
}

async function readJsonBody(req, maxBytes = 16 * 1024) {
	const chunks = [];
	let size = 0;
	for await (const chunk of req) {
		size += chunk.length;
		if (size > maxBytes) {
			req.destroy();
			return null;
		}
		chunks.push(chunk);
	}
	if (chunks.length === 0) return {};
	try {
		return JSON.parse(Buffer.concat(chunks).toString('utf8'));
	} catch {
		return null;
	}
}

function isLoopbackAddress(address) {
	if (!address) return false;
	if (address === '::1') return true;
	if (address.startsWith('::ffff:')) return isLoopbackAddress(address.slice(7));
	return /^127\./.test(address);
}

function isLoopbackRequest(request) {
	if (!isLoopbackAddress(request.socket.remoteAddress)) return false;
	const host = request.headers.host;
	if (typeof host !== 'string') return false;
	let hostUrl;
	try {
		hostUrl = new URL(`http://${host}`);
	} catch {
		return false;
	}
	if (!['localhost', '[::1]'].includes(hostUrl.hostname) && !/^127\./.test(hostUrl.hostname)) return false;
	if (request.headers['sec-fetch-site'] === 'cross-site') return false;
	const origin = request.headers.origin;
	if (origin === undefined) return true;
	try {
		return new URL(origin).host === hostUrl.host;
	} catch {
		return false;
	}
}

/** @param {(req: any, res: any) => (void|Promise<void>)} handler */
function routeHandler(handler) {
	return async (req, res) => {
		if (!isLoopbackRequest(req)) {
			writeJson(res, 403, { ok: false, error: 'forbidden: loopback-only' });
			return;
		}
		try {
			await handler(req, res);
		} catch (error) {
			writeJson(res, 400, {
				ok: false,
				error: error instanceof Error ? error.message : String(error),
				...error instanceof AccessError ? { code: error.code } : {},
			});
		}
	};
}

function buildRoutes(manager) {
	const prefix = '/api/repo-push-access';
	return [
		{
			kind: 'exact',
			path: `${prefix}/state`,
			handler: routeHandler(async (req, res) => {
				if (req.method !== 'GET') return writeJson(res, 405, { ok: false, error: 'method not allowed' });
				writeJson(res, 200, { ok: true, ...await manager.state() });
			}),
		},
		{
			kind: 'exact',
			path: `${prefix}/connect`,
			handler: routeHandler(async (req, res) => {
				if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method not allowed' });
				const body = await readJsonBody(req);
				if (!body) return writeJson(res, 400, { ok: false, error: 'invalid JSON body' });
				const result = await manager.connect(String(body.sourceId ?? ''), String(body.token ?? ''));
				writeJson(res, 200, { ok: true, ...result });
			}),
		},
		{
			kind: 'exact',
			path: `${prefix}/reveal-token`,
			handler: routeHandler(async (req, res) => {
				if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method not allowed' });
				const body = await readJsonBody(req, 4096);
				if (!body) return writeJson(res, 400, { ok: false, error: 'invalid JSON body' });
				writeJson(res, 200, { ok: true, ...await manager.revealToken(String(body.sourceId ?? '')) });
			}),
		},
		{
			kind: 'exact',
			path: `${prefix}/disconnect`,
			handler: routeHandler(async (req, res) => {
				if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method not allowed' });
				const body = await readJsonBody(req, 4096);
				if (!body) return writeJson(res, 400, { ok: false, error: 'invalid JSON body' });
				writeJson(res, 200, { ok: true, ...await manager.disconnect(String(body.sourceId ?? '')) });
			}),
		},
		{
			kind: 'exact',
			path: `${prefix}/refresh`,
			handler: routeHandler(async (req, res) => {
				if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method not allowed' });
				const body = await readJsonBody(req, 4096);
				if (!body) return writeJson(res, 400, { ok: false, error: 'invalid JSON body' });
				writeJson(res, 200, { ok: true, ...await manager.refresh(String(body.sourceId ?? '')) });
			}),
		},
		{
			kind: 'exact',
			path: `${prefix}/device-start`,
			handler: routeHandler(async (req, res) => {
				if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method not allowed' });
				const body = await readJsonBody(req, 4096);
				if (!body) return writeJson(res, 400, { ok: false, error: 'invalid JSON body' });
				writeJson(res, 200, { ok: true, ...await manager.startDevice(String(body.sourceId ?? '')) });
			}),
		},
		{
			kind: 'exact',
			path: `${prefix}/device-poll`,
			handler: routeHandler(async (req, res) => {
				if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method not allowed' });
				const body = await readJsonBody(req, 4096);
				if (!body) return writeJson(res, 400, { ok: false, error: 'invalid JSON body' });
				writeJson(res, 200, { ok: true, ...await manager.pollDevice(String(body.sourceId ?? ''), String(body.transactionId ?? '')) });
			}),
		},
		{
			kind: 'exact',
			path: `${prefix}/repos`,
			handler: routeHandler(async (req, res) => {
				if (req.method !== 'GET') return writeJson(res, 405, { ok: false, error: 'method not allowed' });
				const params = new URL(req.url, 'http://x').searchParams;
				const result = await manager.githubRepos(params.get('sourceId') ?? '', params.get('page') ?? '1');
				writeJson(res, 200, { ok: true, ...result });
			}),
		},
		{
			kind: 'exact',
			path: `${prefix}/packages`,
			handler: routeHandler(async (req, res) => {
				if (req.method !== 'GET') return writeJson(res, 405, { ok: false, error: 'method not allowed' });
				const params = new URL(req.url, 'http://x').searchParams;
				writeJson(res, 200, { ok: true, ...await manager.npmPackages(params.get('sourceId') ?? '') });
			}),
		},
		{
			kind: 'exact',
			path: `${prefix}/check`,
			handler: routeHandler(async (req, res) => {
				if (req.method !== 'POST') return writeJson(res, 405, { ok: false, error: 'method not allowed' });
				const body = await readJsonBody(req);
				if (!body) return writeJson(res, 400, { ok: false, error: 'invalid JSON body' });
				writeJson(res, 200, { ok: true, ...await manager.check(String(body.sourceId ?? ''), String(body.ref ?? '')) });
			}),
		},
	];
}

/* ------------------------------------------------------------------ */
/* Agent tool                                                          */
/* ------------------------------------------------------------------ */

function buildTool(manager) {
	return {
		name: 'repo_push_access',
		description: [
			'管理已连接的 GitHub、GitLab 与 npm 来源，自动复用 DSH credential storage 中的授权凭据。',
			'state/check/refresh/connect/disconnect 管理连接和权限；publish 可对指定本地项目创建/推送 GitHub 仓库和发布 npm 包。',
			'publish 支持尚未初始化 Git 的全新项目：会自动 git init、首次提交并推送，也可用 pushTags 推送标签。',
			'publish 必须明确指定 workspace、目标并提供固定确认串；dryRun=true 只做本地配置校验，不执行网络发布。',
		].join(' '),
		parameters: {
			type: 'object',
			additionalProperties: false,
			properties: {
				action: {
					type: 'string',
					enum: ['state', 'check', 'refresh', 'connect', 'disconnect', 'publish'],
					description: 'The operation to perform.',
				},
				sourceId: {
					type: 'string',
					description: 'Source id, e.g. github.com or registry.npmjs.org.',
				},
				ref: {
					type: 'string',
					description: 'check: owner/repo for GitHub, project path for GitLab, package name for npm.',
				},
				token: { type: 'string', description: 'connect: the access token supplied by the user.' },
				workspace: { type: 'string', description: 'publish: local workspace path to publish.' },
				githubRepo: { type: 'string', description: 'publish: GitHub owner/repo target.' },
				branch: { type: 'string', description: 'publish: target branch, default main.' },
				commitMessage: { type: 'string', description: 'publish: commit message, default "chore: publish <date>".' },
				pushTags: { type: 'boolean', description: 'publish: also push local Git tags to origin.' },
				private: { type: 'boolean', description: 'publish: whether a newly created GitHub repository is private, default true.' },
				npmPublish: { type: 'boolean', description: 'publish: publish the workspace package to npm.' },
				confirm: { type: 'string', description: 'publish: must exactly equal PUBLISH_REPO_PUSH_ACCESS_1_0_0 to authorize publishing.' },
				dryRun: { type: 'boolean', description: 'publish: validate configuration without making changes.' },
			},
			required: ['action'],
		},
		output: {
			schema: { type: 'object', additionalProperties: true },
			render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
		},
		timeoutMs: 30000,
		async execute(args, exec) {
			const input = typeof args === 'object' && args !== null ? args : {};
			switch (input.action) {
				case 'state':
					return await manager.state();
				case 'check':
					return await manager.check(String(input.sourceId ?? ''), String(input.ref ?? ''), exec.signal);
				case 'refresh':
					return await manager.refresh(String(input.sourceId ?? ''), exec.signal);
				case 'connect':
					return await manager.connect(String(input.sourceId ?? ''), String(input.token ?? ''), 'token', exec.signal);
				case 'publish':
					return await manager.publish(input, exec.signal);
				case 'disconnect':
					return await manager.disconnect(String(input.sourceId ?? ''));
				default:
					return { ok: false, error: `unknown action: ${String(input.action)}` };
			}
	},
	};
}

/* ------------------------------------------------------------------ */
/* Authorization flows                                                 */
/* ------------------------------------------------------------------ */

function registerFlows(ctx, manager) {
	const disposers = [];
	for (const source of manager.sources) {
		const key = manager.keyOf(source);
		const methods = [{ id: 'token', label: `${source.label} access token` }];
		if (source.kind === 'github' && source.deviceClientId) {
			methods.unshift({ id: 'device', label: 'GitHub account authorization' });
		}
		try {
			disposers.push(ctx.authorization.registerFlow({
				key,
				label: source.label,
				methods,
				run: async (session) => {
					if (session.method === 'device') {
						const started = await manager.startDevice(source.id);
						session.notify({ message: 'Open the verification URL and enter the code.', url: started.verificationUri, code: started.userCode });
						const deadline = Date.now() + 15 * 60 * 1000;
						while (Date.now() < deadline) {
							await new Promise((r) => setTimeout(r, started.interval * 1000));
							const polled = await manager.pollDevice(source.id, started.transactionId);
							if (polled.status === 'authorized') {
								session.notify({ message: 'Authorized.' });
								return;
							}
							if (polled.status === 'expired' || polled.status === 'denied') return;
						}
						return;
					}
					const token = await session.prompt({
						kind: 'secret',
						message: `Paste your ${source.label} access token. It will be validated and stored locally.`,
						placeholder: source.kind === 'github' ? 'github_pat_… or ghp_…' : 'access token',
					});
					if (typeof token !== 'string' || token.trim() === '') return;
					await manager.connect(source.id, token.trim());
					session.notify({ message: `Connected to ${source.label}.` });
				},
			}));
		} catch (error) {
			if (!(error instanceof Error) || !error.message.includes('DUPLICATE_FLOW')) throw error;
		}
	}
	return () => {
		for (const dispose of disposers.splice(0)) dispose();
	};
}

/* ------------------------------------------------------------------ */
/* Plugin entry                                                        */
/* ------------------------------------------------------------------ */

export const inject = ['credentials', 'authorization', 'webServer', 'tools'];

/**
 * @param {import('@deepseek-ai/cordis').Context} ctx
 * @param {Record<string, unknown>} config
 */
export function apply(ctx, config) {
	const manager = new RepoPushManager(ctx, config);

	ctx.effect(registerFlows(ctx, manager), 'repo-push-access: authorization flows');

	for (const route of buildRoutes(manager)) {
		ctx.effect(() => ctx.webServer.register(route), `repo-push-access: route ${route.path}`);
	}

	ctx.effect(() => ctx.tools.register(buildTool(manager)), 'repo-push-access: repo_push_access tool');
}
