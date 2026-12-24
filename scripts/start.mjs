#!/usr/bin/env node
/* global console, process, setTimeout */
// One command for local development (`pnpm start`):
//   Docker → PostgreSQL + Redis (healthy) → API, worker, web app and marketing site.
// The API moves to the next free port when its configured one is taken, and the web app's
// /api proxy follows it. Ctrl+C stops the app servers; the containers keep running
// (`pnpm infra:down` stops them).
import { spawn, spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import net from 'node:net';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const isWindows = process.platform === 'win32';

const log = (msg) => console.log(`\x1b[36m[start]\x1b[0m ${msg}`);
const fail = (msg) => {
  console.error(`\x1b[31m[start]\x1b[0m ${msg}`);
  process.exit(1);
};
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const docker = (args, stdio = 'pipe') => spawnSync('docker', args, { cwd: root, encoding: 'utf8', stdio });
const dockerReady = () => docker(['info', '--format', '{{.ServerVersion}}']).status === 0;

/** Starts Docker Desktop on Windows/macOS. On Linux the daemon is a system service. */
function launchDockerDesktop() {
  if (isWindows) {
    const exe = [
      process.env.LOCALAPPDATA && path.join(process.env.LOCALAPPDATA, 'Programs', 'DockerDesktop', 'Docker Desktop.exe'),
      process.env.ProgramFiles && path.join(process.env.ProgramFiles, 'Docker', 'Docker', 'Docker Desktop.exe'),
    ].find((p) => p && existsSync(p));
    if (!exe) return false;
    spawn(exe, [], { detached: true, stdio: 'ignore' }).unref();
    return true;
  }
  if (process.platform === 'darwin') {
    spawn('open', ['-a', 'Docker'], { detached: true, stdio: 'ignore' }).unref();
    return true;
  }
  return false;
}

async function ensureDocker() {
  if (dockerReady()) return;
  if (!launchDockerDesktop()) {
    fail(
      isWindows || process.platform === 'darwin'
        ? 'Docker is not running and Docker Desktop was not found. Start Docker, then run `pnpm start` again.'
        : 'Docker is not running. Start it (e.g. `sudo systemctl start docker`), then run `pnpm start` again.',
    );
  }
  log('Starting Docker Desktop...');
  const deadline = Date.now() + 180_000;
  while (Date.now() < deadline) {
    await sleep(3_000);
    if (dockerReady()) return log('Docker is ready');
  }
  fail('Docker did not become ready within 3 minutes. Open Docker Desktop, wait for it to start, then run `pnpm start` again.');
}

/** Reads one non-secret key (PORT/HOST) from .env, without loading the rest of the file. */
function envFileValue(key) {
  const file = path.join(root, '.env');
  if (!existsSync(file)) return undefined;
  const match = readFileSync(file, 'utf8').match(new RegExp(`^\\s*${key}\\s*=\\s*(.*)$`, 'm'));
  return match?.[1]?.trim().replace(/^['"]|['"]$/g, '') || undefined;
}

/** True when a server could bind host:port right now (the same check the API's listen makes). */
function canListen(port, host) {
  return new Promise((resolve) => {
    const server = net.createServer();
    server.once('error', () => resolve(false));
    server.listen({ port, host }, () => server.close(() => resolve(true)));
  });
}

/**
 * True when some program already answers on 127.0.0.1:port. Windows lets a second program bind
 * 127.0.0.1 next to another's 0.0.0.0 listener, so a successful bind alone does not mean the port is free.
 */
function answers(port) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' });
    const done = (result) => {
      socket.destroy();
      resolve(result);
    };
    socket.setTimeout(500, () => done(false));
    socket.once('connect', () => done(true));
    socket.once('error', () => done(false));
  });
}

async function pickApiPort(host) {
  const preferred = Number(process.env.PORT || envFileValue('PORT') || 8080);
  for (let port = preferred; port < preferred + 20; port++) {
    if (!(await answers(port)) && (await canListen(port, host))) {
      if (port !== preferred) log(`Port ${preferred} is in use by another program, so the API will use ${port}`);
      return port;
    }
  }
  fail(`Ports ${preferred}–${preferred + 19} are all in use. Free one or set PORT in .env.`);
}

await ensureDocker();

log('Starting PostgreSQL and Redis...');
const infra = docker(['compose', 'up', '-d', '--wait', '--wait-timeout', '120', 'postgres', 'redis'], 'inherit');
if (infra.status !== 0) fail('PostgreSQL/Redis did not become healthy. See the Docker output above.');

const host = process.env.HOST || envFileValue('HOST') || '127.0.0.1';
const port = await pickApiPort(host);
const apiUrl = `http://127.0.0.1:${port}`;

log('Starting the app (Ctrl+C to stop; containers keep running, `pnpm infra:down` stops them)');
log(`  Web app       http://localhost:5173`);
log(`  Landing page  http://localhost:5180`);
log(`  API           ${apiUrl}`);

// pnpm (not turbo): turbo's strict env mode would drop PORT and NEUROFLOW_API_URL.
// The dev scripts load .env with --env-file, which keeps values already set here.
const app = spawn(
  'pnpm --parallel --filter @neuroflow/api --filter @neuroflow/worker --filter @neuroflow/web --filter @neuroflow/site run dev',
  { cwd: root, stdio: 'inherit', shell: true, env: { ...process.env, PORT: String(port), NEUROFLOW_API_URL: apiUrl } },
);

// Ctrl+C reaches the servers directly; wait for them to exit instead of leaving them orphaned.
for (const signal of ['SIGINT', 'SIGTERM']) process.on(signal, () => {});
app.on('exit', (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
