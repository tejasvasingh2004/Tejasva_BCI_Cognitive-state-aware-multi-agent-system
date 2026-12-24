import { randomBytes } from 'node:crypto';
import type { FastifyInstance, FastifyReply } from 'fastify';
import { z } from 'zod';
import { liveWorkers, pingRedis } from '@neuroflow/bus';
import { authRepo, demoRepo, DEV_USER, pingDb, seedDev } from '@neuroflow/db';
import { LoginBody, SignupBody, type AuthConfig } from '@neuroflow/contracts';
import { audit } from '../audit';
import { fetchGoogleProfile, googleAuthorizeUrl, type GoogleOAuthConfig } from '../google';
import {
  clearSession,
  requirePrincipal,
  sessionCookieOptions,
  sessionCookieValue,
  SESSION_COOKIE,
  type AuthFailureLimiter,
} from '../auth';
import type { AppDeps } from '../deps';
import { HttpError, notFound } from '../errors';

const SIGNUPS_PER_HOUR = 5;
const GOOGLE_STATE_COOKIE = 'nf_google_state';
const GOOGLE_STATE_TTL_S = 600;

export async function systemRoutes(app: FastifyInstance, deps: AppDeps, authLimiter: AuthFailureLimiter) {
  /** Liveness: the process is up. */
  app.get('/health', async () => ({ status: 'ok' }));

  /** Readiness: dependencies needed to accept work are reachable. */
  app.get('/ready', async (_req, reply) => {
    const [db, redis] = await Promise.all([pingDb(deps.pool), pingRedis(deps.redis)]);
    const models = deps.gateway.listModels();
    const body = {
      status: db && redis ? 'ready' : 'not_ready',
      checks: {
        database: db ? 'ok' : 'error',
        redis: redis ? 'ok' : 'error',
        models: models.some((m) => m.available) ? 'ok' : 'no_provider_available',
      },
    };
    return reply.code(db && redis ? 200 : 503).send(body);
  });

  /**
   * Public health summary for uptime monitors and alerts: 200 when the system can serve work end
   * to end, 503 when it cannot (database or Redis down, no live worker, a queue stuck, or no model
   * provider). Only aggregate counts — no tenant data.
   */
  app.get('/status', async (_req, reply) => {
    const [db, redis] = await Promise.all([pingDb(deps.pool), pingRedis(deps.redis)]);
    const problems: string[] = [];
    if (!db) problems.push('database unreachable');
    if (!redis) problems.push('redis unreachable');
    let workers: number | null = null;
    let queues: Record<string, { waiting: number; active: number; oldestWaitingSeconds: number | null }> | null = null;
    if (redis) {
      const [alive, stats, ages] = await Promise.all([liveWorkers(deps.redis), deps.queue.stats(), deps.queue.oldestWaitingAgeMs()]);
      workers = alive.length;
      if (workers === 0) problems.push('no live worker');
      queues = Object.fromEntries(
        Object.entries(stats).map(([kind, s]) => {
          const age = ages[kind as keyof typeof ages];
          const oldestWaitingSeconds = age === null ? null : Math.round(age / 1000);
          if (oldestWaitingSeconds !== null && oldestWaitingSeconds > deps.config.STATUS_MAX_QUEUE_AGE_S) {
            problems.push(`${kind} queue: oldest job waiting ${oldestWaitingSeconds}s`);
          }
          return [kind, { ...s, oldestWaitingSeconds }];
        }),
      );
    }
    const modelsAvailable = deps.gateway.listModels().some((m) => m.available);
    if (!modelsAvailable) problems.push('no model provider available');
    const status = !db || !redis ? 'down' : problems.length ? 'degraded' : 'ok';
    return reply
      .code(status === 'ok' ? 200 : 503)
      .header('cache-control', 'no-store')
      .send({ status, time: new Date().toISOString(), problems, checks: { database: db ? 'ok' : 'error', redis: redis ? 'ok' : 'error', workers, queues, models: modelsAvailable ? 'ok' : 'none_available', modelConcurrency: deps.gateway.adaptiveLimits() } });
  });

  const webUrl = (deps.config.PUBLIC_WEB_URL ?? deps.config.CORS_ORIGINS.split(',')[0]!.trim()).replace(/\/$/, '');
  const production = deps.config.AUTH_MODE === 'production';
  const signupOpen = production && deps.config.SIGNUP === 'open';
  const demoOn = production && deps.config.DEMO === 'on';
  const google: GoogleOAuthConfig | null =
    production && deps.config.GOOGLE_OAUTH_CLIENT_ID && deps.config.GOOGLE_OAUTH_CLIENT_SECRET
      ? {
          clientId: deps.config.GOOGLE_OAUTH_CLIENT_ID,
          clientSecret: deps.config.GOOGLE_OAUTH_CLIENT_SECRET,
          authUrl: deps.config.GOOGLE_AUTH_URL,
          tokenUrl: deps.config.GOOGLE_TOKEN_URL,
          userinfoUrl: deps.config.GOOGLE_USERINFO_URL,
        }
      : null;
  // The browser reaches the API through the web app's /api proxy, so Google returns there.
  const googleRedirectUri = `${webUrl}/api/v1/auth/google/callback`;
  const secureCookies = deps.config.NODE_ENV === 'production';
  const startSession = (reply: FastifyReply, ids: { userId: string; workspaceId: string }) =>
    reply.setCookie(SESSION_COOKIE, sessionCookieValue(ids.userId, ids.workspaceId), sessionCookieOptions(secureCookies));

  /** Public: tells the web app which sign-in experience to show. */
  app.get(
    '/v1/auth/config',
    async (): Promise<AuthConfig> => ({ authMode: deps.config.AUTH_MODE, signup: signupOpen, google: Boolean(google), demo: demoOn }),
  );

  /** Counts one attempt in a fixed window; true while the count is within `max`. */
  const withinLimit = async (key: string, max: number, windowS: number) => {
    const count = await deps.redis.incr(key);
    if (count === 1) await deps.redis.expire(key, windowS);
    return count <= max;
  };

  /**
   * One click, no sign-up: a private workspace on the 'demo' plan that starts with the template
   * account's example conversations and is deleted after DEMO_TTL_HOURS.
   */
  app.post('/v1/auth/demo', async (req, reply) => {
    if (!demoOn) throw notFound('Route');
    if (!(await withinLimit(`nf:demo:ip:${req.ip}`, deps.config.DEMO_PER_IP_PER_HOUR, 3600))) {
      throw new HttpError('rate_limited', 'Too many demo workspaces from this network. Try again in an hour.', undefined, true);
    }
    // A daily ceiling across all visitors bounds what the demo can spend on model providers.
    if (!(await withinLimit(`nf:demo:day:${new Date().toISOString().slice(0, 10)}`, deps.config.DEMO_PER_DAY, 2 * 86_400))) {
      throw new HttpError('rate_limited', 'The demo is busy today. Create a free account instead.', undefined, true);
    }
    // Expired demo workspaces are removed as new ones are created, so no scheduler is needed.
    await demoRepo.deleteExpired(deps.pool).catch((err) => req.log.warn({ err }, 'demo cleanup failed'));
    const demo = await demoRepo.create(deps.pool, { ttlHours: deps.config.DEMO_TTL_HOURS, templateEmail: deps.config.DEMO_TEMPLATE_EMAIL });
    startSession(reply, demo);
    void audit(deps, null, { action: 'auth.demo', workspaceId: demo.workspaceId, actorUserId: demo.userId, actorVia: 'demo', ip: req.ip });
    return reply.code(201).send({ ok: true, expiresAt: demo.expiresAt });
  });

  /** Self-service account (email + password) with its own workspace on the free plan. */
  app.post('/v1/auth/signup', async (req, reply) => {
    if (!signupOpen) throw notFound('Route');
    // At most SIGNUPS_PER_HOUR new accounts per client address, so one person cannot mass-create accounts.
    const key = `nf:signup:${req.ip}`;
    const attempts = await deps.redis.incr(key);
    if (attempts === 1) await deps.redis.expire(key, 3600);
    if (attempts > SIGNUPS_PER_HOUR) throw new HttpError('rate_limited', 'Too many sign-ups from this network. Try again later.', undefined, true);
    const parsed = SignupBody.safeParse(req.body);
    if (!parsed.success) throw new HttpError('bad_request', parsed.error.issues[0]?.message ?? 'Check the form and try again.');
    const { name, email, password } = parsed.data;
    const ids = await authRepo.signUpWithPassword(deps.pool, { email, password, displayName: name });
    if (!ids) throw new HttpError('conflict', 'An account with this email already exists. Sign in instead.');
    startSession(reply, ids);
    void audit(deps, null, { action: 'auth.signup', workspaceId: ids.workspaceId, actorUserId: ids.userId, actorVia: 'password', ip: req.ip });
    return reply.code(201).send({ ok: true });
  });

  /** Starts Google sign-in. The state is single-use and bound to this browser (cookie), so a callback link cannot sign someone into another account. */
  app.get('/v1/auth/google/start', async (_req, reply) => {
    if (!google) throw notFound('Route');
    const state = randomBytes(24).toString('base64url');
    await deps.redis.set(`nf:gauth:${state}`, '1', 'EX', GOOGLE_STATE_TTL_S);
    reply.setCookie(GOOGLE_STATE_COOKIE, state, { path: '/', httpOnly: true, sameSite: 'lax', secure: secureCookies, signed: true, maxAge: GOOGLE_STATE_TTL_S });
    return reply.redirect(googleAuthorizeUrl(google, googleRedirectUri, state));
  });

  app.get('/v1/auth/google/callback', async (req, reply) => {
    if (!google) throw notFound('Route');
    const fail = (message: string) => reply.redirect(`${webUrl}/?auth_error=${encodeURIComponent(message)}`);
    const q = z
      .object({ code: z.string().min(1).max(2048).optional(), state: z.string().min(10).max(200).optional(), error: z.string().max(200).optional() })
      .safeParse(req.query);
    const cookie = req.unsignCookie(req.cookies[GOOGLE_STATE_COOKIE] ?? '');
    reply.clearCookie(GOOGLE_STATE_COOKIE, { path: '/' });
    if (!q.success || q.data.error || !q.data.code || !q.data.state) return fail('Google sign-in was cancelled.');
    const stored = await deps.redis.getdel(`nf:gauth:${q.data.state}`);
    if (!stored || !cookie.valid || cookie.value !== q.data.state) return fail('Google sign-in expired. Try again.');

    let profile;
    try {
      profile = await fetchGoogleProfile(google, q.data.code, googleRedirectUri);
    } catch (err) {
      return fail(err instanceof HttpError ? err.message : 'Google sign-in failed. Try again.');
    }
    const result = await authRepo.signInWithGoogle(deps.pool, { sub: profile.sub, email: profile.email, displayName: profile.name, allowCreate: signupOpen });
    if (result.status === 'signup_closed') return fail('No account uses this Google email yet. Ask the administrator for access.');
    if (result.status === 'linked_elsewhere') return fail('This email is already linked to a different Google account.');
    startSession(reply, result);
    void audit(deps, null, {
      action: result.created ? 'auth.signup' : 'auth.login',
      workspaceId: result.workspaceId,
      actorUserId: result.userId,
      actorVia: 'google',
      ip: req.ip,
    });
    return reply.redirect(`${webUrl}/`);
  });

  /** Email + password sign-in for accounts provisioned with the db CLI (both auth modes). */
  app.post('/v1/auth/login', async (req, reply) => {
    await authLimiter.assertAllowed(req.ip);
    const { email, password } = LoginBody.parse(req.body);
    const ids = await authRepo.verifyLogin(deps.pool, email, password);
    if (!ids) {
      await authLimiter.recordFailure(req.ip, 'login');
      // The email is recorded so repeated targeting of an account is visible; never the password.
      void audit(deps, req, { action: 'auth.login_failed', outcome: 'failure', metadata: { email: email.toLowerCase() } });
      throw new HttpError('unauthorized', 'Incorrect email or password');
    }
    reply.setCookie(SESSION_COOKIE, sessionCookieValue(ids.userId, ids.workspaceId), sessionCookieOptions(deps.config.NODE_ENV === 'production'));
    void audit(deps, null, { action: 'auth.login', workspaceId: ids.workspaceId, actorUserId: ids.userId, actorVia: 'password', ip: req.ip });
    return { ok: true };
  });

  app.post('/v1/auth/dev-login', async (_req, reply) => {
    if (deps.config.AUTH_MODE !== 'dev') throw notFound('Route');
    const ids = await seedDev(deps.pool);
    reply.setCookie(SESSION_COOKIE, sessionCookieValue(ids.userId, ids.workspaceId), sessionCookieOptions(deps.config.NODE_ENV === 'production'));
    return { ok: true, user: { email: DEV_USER.email } };
  });

  app.post('/v1/auth/logout', async (req, reply) => {
    if (req.principal) void audit(deps, req, { action: 'auth.logout' });
    clearSession(reply);
    return { ok: true };
  });

  app.get('/v1/me', async (req) => {
    const p = requirePrincipal(req);
    const me = await authRepo.me(deps.pool, p.userId, p.workspaceId, p.scopes);
    if (!me) throw new HttpError('unauthorized', 'Session is no longer valid');
    return { ...me, authMode: deps.config.AUTH_MODE };
  });
}
