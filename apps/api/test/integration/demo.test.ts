import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { ALL_SCOPES } from '@neuroflow/contracts';
import { createRedis } from '@neuroflow/bus';
import { authRepo } from '@neuroflow/db';
import { isPostgresReachable } from '@neuroflow/db/testing';
import { api, readSse, startHarness, type Harness } from './harness';

const reachable = await isPostgresReachable();
const TEMPLATE_EMAIL = 'demo-template@example.com';

const cookieOf = (res: Response) =>
  res.headers
    .getSetCookie()
    .map((c) => c.split(';')[0]!)
    .find((c) => c.startsWith('nf_session=') && c.length > 'nf_session='.length) ?? '';

describe.skipIf(!reachable)('one-click demo workspaces', () => {
  let h: Harness;
  let template: { workspaceId: string; conversationId: string; runId: string };

  const as = (cookie: string, path: string) => api(h, path, { key: null, headers: { cookie } });

  async function startDemo() {
    const res = await api(h, '/v1/auth/demo', { method: 'POST', key: null });
    return { res, cookie: cookieOf(res) };
  }

  beforeAll(async () => {
    h = await startHarness({ AUTH_MODE: 'production', DEMO: 'on', DEMO_TEMPLATE_EMAIL: TEMPLATE_EMAIL, DEMO_PER_IP_PER_HOUR: '3' });
    // The template account holds a real conversation: a finished run with its model call and events.
    const ids = await authRepo.ensureUserWithWorkspace(h.db.pool, { email: TEMPLATE_EMAIL, displayName: 'Template', workspaceName: 'Showcase' });
    const { key } = await authRepo.createApiKey(h.db.pool, { workspaceId: ids.workspaceId, userId: ids.userId, name: 'seed', scopes: [...ALL_SCOPES] });
    const created = await (await api(h, '/v1/runs', { method: 'POST', key, json: { messages: [{ role: 'user', content: 'compare queues' }] } })).json();
    const events = (await readSse(await api(h, `/v1/runs/${created.run.id}/events`, { key }))).map((f) => JSON.parse(f) as { type: string });
    expect(events.at(-1)!.type).toBe('run.completed');
    template = { workspaceId: ids.workspaceId, conversationId: created.conversationId, runId: created.run.id };
  }, 90_000);

  afterAll(async () => {
    await h?.close();
  });

  beforeEach(async () => {
    const r = createRedis(h.redisUrl);
    const keys = await r.keys('nf:demo:*');
    if (keys.length) await r.del(...keys);
    r.disconnect();
  });

  it('is offered on the public config route', async () => {
    const res = await api(h, '/v1/auth/config', { key: null });
    expect((await res.json()).demo).toBe(true);
  });

  it('signs the visitor into a private, temporary workspace on the demo plan', async () => {
    const { res, cookie } = await startDemo();
    expect(res.status).toBe(201);
    expect(cookie).not.toBe('');
    const me = await (await as(cookie, '/v1/me')).json();
    expect(me.role).toBe('owner');
    expect(me.user.displayName).toBe('Demo visitor');
    expect(me.workspace.name).toBe('Demo workspace');
    const hours = (new Date(me.workspace.demoExpiresAt).getTime() - Date.now()) / 3_600_000;
    expect(hours).toBeGreaterThan(23.9);
    expect(hours).toBeLessThanOrEqual(24);

    const usage = await (await as(cookie, '/v1/workspace/usage')).json();
    expect(usage.plan).toBe('demo');
    expect(usage.limits.dailyTokens).toBe(30_000);
  });

  it('starts with a copy of the template conversations, inspector details included', async () => {
    const { cookie } = await startDemo();
    const { conversations } = await (await as(cookie, '/v1/conversations')).json();
    expect(conversations).toHaveLength(1);
    expect(conversations[0].id).not.toBe(template.conversationId);
    expect(conversations[0].title).toBe('compare queues');

    const detail = await (await as(cookie, `/v1/conversations/${conversations[0].id}`)).json();
    expect(detail.messages.map((m: { role: string }) => m.role)).toEqual(['user', 'assistant']);
    expect(detail.messages[1].content).toBe('NeuroFlow mock answer to: compare queues');
    const runId = detail.messages[1].runId;
    expect(runId).toBeTruthy();
    expect(runId).not.toBe(template.runId);

    const run = await (await as(cookie, `/v1/runs/${runId}`)).json();
    expect(run.run).toMatchObject({ status: 'completed', output: 'NeuroFlow mock answer to: compare queues' });
    expect(run.details.modelCalls).toHaveLength(1);
    const { rows } = await h.db.pool.query('SELECT count(*)::int AS n FROM run_events WHERE run_id = $1', [runId]);
    expect(rows[0].n).toBeGreaterThan(5);

    // The template itself is untouched.
    const tpl = await h.db.pool.query('SELECT count(*)::int AS n FROM conversations WHERE workspace_id = $1', [template.workspaceId]);
    expect(tpl.rows[0].n).toBe(1);
  });

  it('lets the visitor continue a copied conversation', async () => {
    const { cookie } = await startDemo();
    const { conversations } = await (await as(cookie, '/v1/conversations')).json();
    const id = conversations[0].id;
    const res = await api(h, `/v1/conversations/${id}/runs`, {
      method: 'POST',
      key: null,
      headers: { cookie },
      json: { messages: [{ role: 'user', content: 'and for a small team?' }] },
    });
    expect(res.status).toBe(201);
    const { run } = await res.json();
    const events = (await readSse(await as(cookie, `/v1/runs/${run.id}/events`))).map((f) => JSON.parse(f) as { type: string });
    expect(events.at(-1)!.type).toBe('run.completed');
    const detail = await (await as(cookie, `/v1/conversations/${id}`)).json();
    expect(detail.messages.map((m: { content: string }) => m.content)).toEqual([
      'compare queues',
      'NeuroFlow mock answer to: compare queues',
      'and for a small team?',
      'NeuroFlow mock answer to: and for a small team?',
    ]);
  });

  it('keeps each visitor private from the others', async () => {
    const a = await startDemo();
    const b = await startDemo();
    const { conversations } = await (await as(a.cookie, '/v1/conversations')).json();
    expect((await as(b.cookie, `/v1/conversations/${conversations[0].id}`)).status).toBe(404);
    expect((await as(b.cookie, `/v1/conversations/${template.conversationId}`)).status).toBe(404);
  });

  it('limits demo workspaces per address', async () => {
    for (let i = 0; i < 3; i++) expect((await startDemo()).res.status).toBe(201);
    const fourth = await startDemo();
    expect(fourth.res.status).toBe(429);
    expect(fourth.cookie).toBe('');
  });

  it('deletes expired demo workspaces and their visitors', async () => {
    const { cookie } = await startDemo();
    const me = await (await as(cookie, '/v1/me')).json();
    await h.db.pool.query(`UPDATE workspaces SET demo_expires_at = now() - interval '1 minute' WHERE id = $1`, [me.workspace.id]);

    // The next demo created cleans up expired ones.
    expect((await startDemo()).res.status).toBe(201);
    expect((await as(cookie, '/v1/me')).status).toBe(401);
    const left = await h.db.pool.query('SELECT (SELECT count(*) FROM workspaces WHERE id = $1)::int AS ws, (SELECT count(*) FROM users WHERE id = $2)::int AS users', [
      me.workspace.id,
      me.user.id,
    ]);
    expect(left.rows[0]).toEqual({ ws: 0, users: 0 });
    // The template account is never touched by the cleanup.
    expect((await h.db.pool.query('SELECT 1 FROM workspaces WHERE id = $1', [template.workspaceId])).rowCount).toBe(1);
  });
});

describe.skipIf(!reachable)('demo switched off', () => {
  let h: Harness;
  beforeAll(async () => {
    h = await startHarness({ AUTH_MODE: 'production' });
  }, 60_000);
  afterAll(async () => {
    await h?.close();
  });

  it('is not offered and the route does not exist', async () => {
    expect((await (await api(h, '/v1/auth/config', { key: null })).json()).demo).toBe(false);
    expect((await api(h, '/v1/auth/demo', { method: 'POST', key: null })).status).toBe(404);
  });
});
