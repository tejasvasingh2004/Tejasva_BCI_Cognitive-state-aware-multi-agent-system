import { createServer, type Server } from 'node:http';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createRedis } from '@neuroflow/bus';
import { authRepo } from '@neuroflow/db';
import { isPostgresReachable } from '@neuroflow/db/testing';
import { api, startHarness, type Harness } from './harness';

const reachable = await isPostgresReachable();
const PASSWORD = 'correct-horse-battery-staple';

type GoogleProfile = { sub: string; email: string; email_verified: boolean | string; name?: string };

/** Stands in for Google's token and userinfo endpoints. Each test sets the profile the next sign-in returns. */
async function startMockGoogle() {
  let profile: GoogleProfile = { sub: 'g-1', email: 'g@example.com', email_verified: true, name: 'G' };
  const tokenRequests: URLSearchParams[] = [];
  const server: Server = createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      if (req.url === '/token' && req.method === 'POST') {
        const form = new URLSearchParams(body);
        tokenRequests.push(form);
        if (form.get('code') !== 'good-code') return res.writeHead(400).end(JSON.stringify({ error: 'invalid_grant' }));
        return res.end(JSON.stringify({ access_token: 'access-1', token_type: 'Bearer' }));
      }
      if (req.url === '/userinfo' && req.headers.authorization === 'Bearer access-1') return res.end(JSON.stringify(profile));
      res.writeHead(404).end('{}');
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const { port } = server.address() as { port: number };
  return {
    url: `http://127.0.0.1:${port}`,
    tokenRequests,
    setProfile: (p: GoogleProfile) => (profile = p),
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

const cookieOf = (res: Response, name: string) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0]!)
    .find((c) => c.startsWith(`${name}=`) && c.length > name.length + 1) ?? '';

describe.skipIf(!reachable)('self-service sign-up and Google sign-in', () => {
  let h: Harness;
  let google: Awaited<ReturnType<typeof startMockGoogle>>;

  async function clearThrottles() {
    const r = createRedis(h.redisUrl);
    const keys = [...(await r.keys('nf:signup:*')), ...(await r.keys('nf:authfail:*'))];
    if (keys.length) await r.del(...keys);
    r.disconnect();
  }

  async function signup(json: unknown) {
    const res = await api(h, '/v1/auth/signup', { method: 'POST', key: null, json });
    return { res, cookie: cookieOf(res, 'nf_session') };
  }

  /** Runs the browser side of Google sign-in: start → (Google) → callback. Returns the final redirect. */
  async function googleSignIn(opts: { code?: string; tamperState?: boolean; dropStateCookie?: boolean } = {}) {
    const start = await fetch(`${h.baseUrl}/v1/auth/google/start`, { redirect: 'manual' });
    expect(start.status).toBe(302);
    const authorize = new URL(start.headers.get('location')!);
    const state = authorize.searchParams.get('state')!;
    const stateCookie = cookieOf(start, 'nf_google_state');
    const qs = new URLSearchParams({ code: opts.code ?? 'good-code', state: opts.tamperState ? `${state}x` : state });
    const cb = await fetch(`${h.baseUrl}/v1/auth/google/callback?${qs}`, {
      redirect: 'manual',
      headers: opts.dropStateCookie ? {} : { cookie: stateCookie },
    });
    return { authorize, cb, location: cb.headers.get('location') ?? '', cookie: cookieOf(cb, 'nf_session') };
  }

  async function me(cookie: string) {
    return api(h, '/v1/me', { key: null, headers: { cookie } });
  }

  beforeAll(async () => {
    google = await startMockGoogle();
    h = await startHarness({
      AUTH_MODE: 'production',
      SIGNUP: 'open',
      PUBLIC_WEB_URL: 'https://app.example.test',
      GOOGLE_OAUTH_CLIENT_ID: 'client-1',
      GOOGLE_OAUTH_CLIENT_SECRET: 'secret-1',
      GOOGLE_AUTH_URL: `${google.url}/authorize`,
      GOOGLE_TOKEN_URL: `${google.url}/token`,
      GOOGLE_USERINFO_URL: `${google.url}/userinfo`,
    });
  }, 60_000);

  afterAll(async () => {
    await h?.close();
    await google?.close();
  });

  beforeEach(clearThrottles);

  it('advertises sign-up and Google on the public config route', async () => {
    const res = await api(h, '/v1/auth/config', { key: null });
    expect(await res.json()).toEqual({ authMode: 'production', signup: true, google: true, demo: false });
  });

  it('creates an account with its own workspace and signs it in', async () => {
    const { res, cookie } = await signup({ name: 'Asha', email: 'Asha@Example.com', password: PASSWORD });
    expect(res.status).toBe(201);
    expect(cookie).not.toBe('');
    const who = await me(cookie);
    expect(who.status).toBe(200);
    const body = await who.json();
    expect(body.user.email).toBe('asha@example.com');
    expect(body.workspace.name).toBe("Asha's workspace");
    expect(body.role).toBe('owner');

    // The same credentials then work on the normal sign-in route.
    const login = await api(h, '/v1/auth/login', { method: 'POST', key: null, json: { email: 'asha@example.com', password: PASSWORD } });
    expect(login.status).toBe(200);
  });

  it('refuses a duplicate email, a short password and a malformed email', async () => {
    await signup({ name: 'Dup', email: 'dup@example.com', password: PASSWORD });
    const dup = await signup({ name: 'Dup 2', email: 'DUP@example.com', password: `${PASSWORD}!` });
    expect(dup.res.status).toBe(409);
    expect(dup.cookie).toBe('');
    // The first owner's password still works; the second attempt changed nothing.
    expect(await authRepo.verifyLogin(h.db.pool, 'dup@example.com', PASSWORD)).not.toBeNull();

    const short = await signup({ name: 'S', email: 's@example.com', password: 'short' });
    expect(short.res.status).toBe(400);
    expect((await short.res.json()).error.message).toMatch(/at least 12/);
    const bad = await signup({ name: 'B', email: 'not-an-email', password: PASSWORD });
    expect(bad.res.status).toBe(400);
  });

  it('limits sign-ups per client address', async () => {
    for (let i = 0; i < 5; i++) expect((await signup({ name: `R${i}`, email: `r${i}@example.com`, password: PASSWORD })).res.status).toBe(201);
    const sixth = await signup({ name: 'R5', email: 'r5@example.com', password: PASSWORD });
    expect(sixth.res.status).toBe(429);
  });

  it('sends the browser to Google with the web app callback and a single-use state', async () => {
    const start = await fetch(`${h.baseUrl}/v1/auth/google/start`, { redirect: 'manual' });
    const url = new URL(start.headers.get('location')!);
    expect(url.origin + url.pathname).toBe(`${google.url}/authorize`);
    expect(url.searchParams.get('client_id')).toBe('client-1');
    expect(url.searchParams.get('redirect_uri')).toBe('https://app.example.test/api/v1/auth/google/callback');
    expect(url.searchParams.get('scope')).toBe('openid email profile');
    expect(url.searchParams.get('state')!.length).toBeGreaterThan(20);
    expect(cookieOf(start, 'nf_google_state')).not.toBe('');
  });

  it('creates an account on first Google sign-in and reuses it after', async () => {
    google.setProfile({ sub: 'g-new', email: 'New.User@Gmail.com', email_verified: true, name: 'New User' });
    const first = await googleSignIn();
    expect(first.location).toBe('https://app.example.test/');
    const body = await (await me(first.cookie)).json();
    expect(body.user.email).toBe('new.user@gmail.com');
    expect(body.workspace.name).toBe("New User's workspace");

    const second = await googleSignIn();
    expect((await (await me(second.cookie)).json()).user.id).toBe(body.user.id);
    // The code was exchanged with the same redirect URI Google was given.
    expect(google.tokenRequests.at(-1)!.get('redirect_uri')).toBe('https://app.example.test/api/v1/auth/google/callback');
  });

  it('links Google to an existing password account and removes the unverified password', async () => {
    // Someone registered this address with a password before its owner arrived through Google.
    await signup({ name: 'Squatter', email: 'owner@gmail.com', password: PASSWORD });
    google.setProfile({ sub: 'g-owner', email: 'owner@gmail.com', email_verified: true, name: 'Owner' });
    const res = await googleSignIn();
    expect(res.location).toBe('https://app.example.test/');
    expect(await authRepo.verifyLogin(h.db.pool, 'owner@gmail.com', PASSWORD)).toBeNull();
  });

  it('keeps the password of an administrator-created account when linking Google', async () => {
    const ids = await authRepo.ensureUserWithWorkspace(h.db.pool, { email: 'admin-made@gmail.com', displayName: 'A', workspaceName: 'A' });
    await authRepo.setPassword(h.db.pool, ids.userId, PASSWORD);
    google.setProfile({ sub: 'g-admin-made', email: 'admin-made@gmail.com', email_verified: true });
    const res = await googleSignIn();
    expect((await (await me(res.cookie)).json()).user.id).toBe(ids.userId);
    expect(await authRepo.verifyLogin(h.db.pool, 'admin-made@gmail.com', PASSWORD)).not.toBeNull();
  });

  it('refuses an email already linked to another Google account', async () => {
    google.setProfile({ sub: 'g-a', email: 'shared@gmail.com', email_verified: true });
    expect((await googleSignIn()).cookie).not.toBe('');
    google.setProfile({ sub: 'g-b', email: 'shared@gmail.com', email_verified: true });
    const res = await googleSignIn();
    expect(res.cookie).toBe('');
    expect(new URL(res.location).searchParams.get('auth_error')).toMatch(/different Google account/);
  });

  it('refuses unverified Google emails', async () => {
    google.setProfile({ sub: 'g-unverified', email: 'unverified@gmail.com', email_verified: false });
    const res = await googleSignIn();
    expect(res.cookie).toBe('');
    expect(new URL(res.location).searchParams.get('auth_error')).toBeTruthy();
  });

  it('rejects a callback whose state does not match this browser', async () => {
    google.setProfile({ sub: 'g-state', email: 'state@gmail.com', email_verified: true });
    for (const opts of [{ tamperState: true }, { dropStateCookie: true }]) {
      const res = await googleSignIn(opts);
      expect(res.cookie).toBe('');
      expect(new URL(res.location).searchParams.get('auth_error')).toMatch(/expired/);
    }
    // A failed code exchange is reported, not a crash.
    const badCode = await googleSignIn({ code: 'bad-code' });
    expect(badCode.cookie).toBe('');
    expect(badCode.location).toContain('auth_error=');
  });
});

describe.skipIf(!reachable)('sign-up closed', () => {
  let h: Harness;
  let google: Awaited<ReturnType<typeof startMockGoogle>>;

  beforeAll(async () => {
    google = await startMockGoogle();
    h = await startHarness({
      AUTH_MODE: 'production',
      PUBLIC_WEB_URL: 'https://app.example.test',
      GOOGLE_OAUTH_CLIENT_ID: 'client-1',
      GOOGLE_OAUTH_CLIENT_SECRET: 'secret-1',
      GOOGLE_AUTH_URL: `${google.url}/authorize`,
      GOOGLE_TOKEN_URL: `${google.url}/token`,
      GOOGLE_USERINFO_URL: `${google.url}/userinfo`,
    });
  }, 60_000);

  afterAll(async () => {
    await h?.close();
    await google?.close();
  });

  it('hides sign-up and only lets existing accounts in through Google', async () => {
    expect(await (await api(h, '/v1/auth/config', { key: null })).json()).toEqual({ authMode: 'production', signup: false, google: true, demo: false });
    const res = await api(h, '/v1/auth/signup', { method: 'POST', key: null, json: { name: 'X', email: 'x@example.com', password: PASSWORD } });
    expect(res.status).toBe(404);

    google.setProfile({ sub: 'g-stranger', email: 'stranger@gmail.com', email_verified: true });
    const start = await fetch(`${h.baseUrl}/v1/auth/google/start`, { redirect: 'manual' });
    const state = new URL(start.headers.get('location')!).searchParams.get('state')!;
    const cb = await fetch(`${h.baseUrl}/v1/auth/google/callback?code=good-code&state=${state}`, {
      redirect: 'manual',
      headers: { cookie: cookieOf(start, 'nf_google_state') },
    });
    expect(cookieOf(cb, 'nf_session')).toBe('');
    expect(new URL(cb.headers.get('location')!).searchParams.get('auth_error')).toMatch(/No account/);
    const { rows } = await h.db.pool.query('SELECT 1 FROM users WHERE email = $1', ['stranger@gmail.com']);
    expect(rows).toHaveLength(0);
  });
});
