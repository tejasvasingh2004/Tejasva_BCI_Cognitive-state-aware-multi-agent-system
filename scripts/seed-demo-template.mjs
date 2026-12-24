#!/usr/bin/env node
/* global console, fetch, process, setTimeout */
// Fills the demo template account with example conversations, using the real API and models.
// Every one-click demo workspace starts with a copy of these (DEMO_TEMPLATE_EMAIL on the API).
//
//   NEUROFLOW_PASSWORD=... node scripts/seed-demo-template.mjs <web app or API URL> <template email>
//
// Creates the account if sign-up is open, otherwise signs in to an existing one. Run it once;
// running it again adds the conversations again.

const PROMPTS = [
  'Compare Redis Streams and Kafka for a five-person team building an event pipeline, and recommend one.',
  'Plan a two-week launch for a new developer tool: milestones, owners and the biggest risks.',
  'Explain simply how a B-tree index makes a database query faster, with a small example.',
  'Review this function and fix any bugs:\n\n```js\nfunction average(xs) {\n  let sum = 0;\n  for (let i = 0; i <= xs.length; i++) sum += xs[i];\n  return sum / xs.length;\n}\n```',
];

const [base, email] = process.argv.slice(2);
const password = process.env.NEUROFLOW_PASSWORD;
if (!base || !email || !password) {
  console.error('Usage: NEUROFLOW_PASSWORD=... node scripts/seed-demo-template.mjs <web app or API URL> <template email>');
  process.exit(1);
}
// A web app URL reaches the API through its /api proxy.
const api = base.replace(/\/$/, '') + (/(:5173|vercel\.app)/.test(base) ? '/api' : '');
let cookie = '';

async function call(path, init = {}) {
  const res = await fetch(api + path, {
    ...init,
    headers: { 'content-type': 'application/json', ...(cookie ? { cookie } : {}), ...init.headers },
  });
  const setCookie = res.headers.getSetCookie?.().find((c) => c.startsWith('nf_session='));
  if (setCookie) cookie = setCookie.split(';')[0];
  const body = await res.json().catch(() => ({}));
  return { status: res.status, body };
}

const signup = await call('/v1/auth/signup', { method: 'POST', body: JSON.stringify({ name: 'NeuroFlow showcase', email, password }) });
if (signup.status !== 201) {
  const login = await call('/v1/auth/login', { method: 'POST', body: JSON.stringify({ email, password }) });
  if (login.status !== 200) {
    console.error(`Could not create or sign in to ${email}: ${signup.body.error?.message ?? signup.status} / ${login.body.error?.message ?? login.status}`);
    process.exit(1);
  }
}
console.log(`Signed in as ${email}`);

for (const content of PROMPTS) {
  const created = await call('/v1/runs', { method: 'POST', body: JSON.stringify({ messages: [{ role: 'user', content }] }) });
  if (created.status !== 201) {
    console.error(`Run failed to start: ${created.body.error?.message ?? created.status}`);
    process.exit(1);
  }
  const id = created.body.run.id;
  let status = 'queued';
  for (let i = 0; i < 90 && (status === 'queued' || status === 'running'); i++) {
    await new Promise((r) => setTimeout(r, 2000));
    status = (await call(`/v1/runs/${id}`)).body.run?.status ?? status;
  }
  console.log(`${status.padEnd(9)} ${content.split('\n')[0].slice(0, 70)}`);
}
