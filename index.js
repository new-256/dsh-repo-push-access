/**
 * Repo Push Access — Host half.
 *
 * Manages user-authorized push credentials for GitHub, npm and configurable
 * GitLab / private registry sources. Credentials are stored as grant records
 * via the `credentials` service, exposed to the Client through /api routes and
 * to the Agent through the `repo_push_access` tool.
 */

const NS_PREFIX = 'repo-push-access/';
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

/** Default sources always available without configuration. */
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
			'Manage user-authorized repository push permissions (GitHub, GitLab, npm registries).',
			'state: list sources with connection status; check: test push/publish permission for one repo or package;',
			'refresh: re-validate a stored credential; connect: validate and store a token provided by the user;',
			'disconnect: remove the stored credential for a source.',
		].join(' '),
		parameters: {
			type: 'object',
			additionalProperties: false,
			properties: {
				action: {
					type: 'string',
					enum: ['state', 'check', 'refresh', 'connect', 'disconnect'],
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
				token: {
					type: 'string',
					description: 'connect: the access token supplied by the user.',
				},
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
