import { randomUUID } from 'node:crypto';
import { withTransaction, type Pool, type Queryable } from './client';

/**
 * Chat history copied from the template workspace into each new demo workspace, in insertion
 * order (parents before children). Every table except run_events has a uuid `id`.
 */
const CLONED_TABLES = ['conversations', 'runs', 'messages', 'agent_executions', 'model_calls', 'tool_calls', 'evaluations', 'run_events'] as const;
/** Columns holding ids of rows that are copied too: they point at the copies. */
const REMAPPED_REFERENCES = new Set(['conversation_id', 'run_id', 'agent_execution_id', 'source_run_id']);
/** Columns that only make sense in the template workspace. */
const CLEARED = new Set(['provider_key_id', 'summary', 'summary_upto_position', 'idempotency_key']);
const MAX_TEMPLATE_CONVERSATIONS = 20;

const ident = (name: string) => `"${name.replace(/"/g, '""')}"`;

export const demoRepo = {
  /**
   * Creates a private demo workspace (plan 'demo', deleted after `ttlHours`) owned by a new
   * passwordless 'demo' user, and copies the template workspace's conversations into it so the
   * visitor starts with real example runs. The template is the oldest workspace owned by
   * `templateEmail`; everything in it is shown to every demo visitor.
   */
  async create(
    pool: Pool,
    input: { ttlHours: number; templateEmail?: string },
  ): Promise<{ userId: string; workspaceId: string; expiresAt: string; copiedConversations: number }> {
    return withTransaction(pool, async (tx) => {
      const user = await tx.query(`INSERT INTO users (email, display_name, signup_method) VALUES ($1, 'Demo visitor', 'demo') RETURNING id`, [
        `demo-${randomUUID()}@demo.neuroflow.invalid`,
      ]);
      const userId: string = user.rows[0].id;
      const ws = await tx.query(
        `INSERT INTO workspaces (name, owner_id, plan, demo_expires_at)
         VALUES ('Demo workspace', $1, 'demo', now() + make_interval(hours => $2)) RETURNING id, demo_expires_at`,
        [userId, input.ttlHours],
      );
      const workspaceId: string = ws.rows[0].id;
      await tx.query(`INSERT INTO workspace_members (workspace_id, user_id, role) VALUES ($1, $2, 'owner')`, [workspaceId, userId]);

      let copiedConversations = 0;
      if (input.templateEmail) {
        const template = await tx.query(
          `SELECT w.id FROM workspaces w JOIN users u ON u.id = w.owner_id
            WHERE u.email = lower($1) AND w.demo_expires_at IS NULL ORDER BY w.created_at LIMIT 1`,
          [input.templateEmail.trim()],
        );
        if (template.rows[0]) copiedConversations = await copyChats(tx, template.rows[0].id, workspaceId, userId);
      }
      return { userId, workspaceId, expiresAt: new Date(ws.rows[0].demo_expires_at).toISOString(), copiedConversations };
    });
  },

  /** Deletes up to `limit` expired demo workspaces and their demo users. Returns how many workspaces went. */
  async deleteExpired(pool: Pool, limit = 25): Promise<number> {
    return withTransaction(pool, async (tx) => {
      const gone = await tx.query(
        `DELETE FROM workspaces WHERE id IN (
           SELECT id FROM workspaces WHERE demo_expires_at < now() ORDER BY demo_expires_at LIMIT $1 FOR UPDATE SKIP LOCKED
         ) RETURNING owner_id`,
        [limit],
      );
      if (gone.rowCount === 0) return 0;
      await tx.query(
        `DELETE FROM users u WHERE u.id = ANY($1::uuid[]) AND u.signup_method = 'demo'
            AND NOT EXISTS (SELECT 1 FROM workspace_members m WHERE m.user_id = u.id)
            AND NOT EXISTS (SELECT 1 FROM workspaces w WHERE w.owner_id = u.id)`,
        [gone.rows.map((r) => r.owner_id)],
      );
      return gone.rowCount ?? 0;
    });
  },
};

/**
 * Copies the template's recent conversations with their finished runs, messages and run
 * details (events, agents, model and tool calls, evaluations) into another workspace. New ids
 * throughout; timestamps move so the latest conversation reads as an hour old.
 */
async function copyChats(tx: Queryable, fromWorkspace: string, toWorkspace: string, userId: string): Promise<number> {
  await tx.query('CREATE TEMP TABLE demo_idmap (old uuid PRIMARY KEY, new uuid NOT NULL DEFAULT gen_random_uuid()) ON COMMIT DROP');
  const conversations = await tx.query(
    `INSERT INTO demo_idmap (old) SELECT id FROM conversations WHERE workspace_id = $1 AND archived_at IS NULL
      ORDER BY updated_at DESC LIMIT $2`,
    [fromWorkspace, MAX_TEMPLATE_CONVERSATIONS],
  );
  if (!conversations.rowCount) return 0;
  await tx.query(`INSERT INTO demo_idmap (old) SELECT id FROM runs
                   WHERE conversation_id IN (SELECT old FROM demo_idmap) AND status IN ('completed', 'failed', 'cancelled')`);
  await tx.query('INSERT INTO demo_idmap (old) SELECT id FROM messages WHERE conversation_id IN (SELECT old FROM demo_idmap)');
  for (const table of ['agent_executions', 'model_calls', 'tool_calls', 'evaluations']) {
    await tx.query(`INSERT INTO demo_idmap (old) SELECT id FROM ${table} WHERE run_id IN (SELECT old FROM demo_idmap)`);
  }
  const shift = await tx.query(
    `SELECT ((now() - interval '1 hour') - max(updated_at))::text AS shift FROM conversations WHERE id IN (SELECT old FROM demo_idmap)`,
  );

  for (const table of CLONED_TABLES) {
    const { rows: columns } = await tx.query(
      `SELECT column_name, data_type, column_default, is_generated FROM information_schema.columns
        WHERE table_schema = current_schema() AND table_name = $1 ORDER BY ordinal_position`,
      [table],
    );
    const targets: string[] = [];
    const values: string[] = [];
    let orderBy = '';
    for (const c of columns as Array<{ column_name: string; data_type: string; column_default: string | null; is_generated: string }>) {
      const name = c.column_name;
      if (c.is_generated === 'ALWAYS') continue;
      // Serial columns (message order) get fresh values; copying in their order keeps the order.
      if (c.column_default?.startsWith('nextval(')) {
        orderBy = ` ORDER BY t.${ident(name)}`;
        continue;
      }
      let value: string;
      if (name === 'id') value = 'm.new';
      else if (name === 'workspace_id') value = 'p.ws';
      else if (name === 'created_by' || name === 'user_id') value = 'p.usr';
      else if (REMAPPED_REFERENCES.has(name)) value = `(SELECT new FROM demo_idmap WHERE old = t.${ident(name)})`;
      else if (CLEARED.has(name)) value = 'NULL';
      else if (c.data_type.startsWith('timestamp')) value = `t.${ident(name)} + p.shift`;
      else value = `t.${ident(name)}`;
      targets.push(ident(name));
      values.push(value);
    }
    const from = table === 'run_events' ? `${table} t, p WHERE t.run_id IN (SELECT old FROM demo_idmap)` : `${table} t JOIN demo_idmap m ON m.old = t.id, p`;
    // All three parameters are declared once, so each statement may use any subset of them.
    const params = 'WITH p AS (SELECT $1::uuid AS ws, $2::uuid AS usr, $3::interval AS shift) ';
    await tx.query(`${params}INSERT INTO ${table} (${targets.join(', ')}) SELECT ${values.join(', ')} FROM ${from}${orderBy}`, [
      toWorkspace,
      userId,
      shift.rows[0].shift,
    ]);
  }
  return conversations.rowCount;
}
