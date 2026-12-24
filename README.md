<div align="center">

# NeuroFlow

**An AI workspace with a Code Agent that plans, edits, tests and ships — with you approving every change that matters.**

[![Try the demo](https://img.shields.io/badge/Try_the_demo-no_sign--up-7c3aed?style=for-the-badge)](https://tejasva-bci-cognitive-state-aware-m-plum.vercel.app/?demo=1)
[![Website](https://img.shields.io/badge/Website-neuroflow-2563eb?style=for-the-badge)](https://tejasva-bci-cognitive-state-aware-m.vercel.app)

[![CI](https://github.com/tejasvasingh2004/Tejasva_BCI_Cognitive-state-aware-multi-agent-system/actions/workflows/ci.yml/badge.svg)](https://github.com/tejasvasingh2004/Tejasva_BCI_Cognitive-state-aware-multi-agent-system/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Node 22](https://img.shields.io/badge/node-22-339933?logo=node.js&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-5-3178C6?logo=typescript&logoColor=white)
![React 19](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![Fastify 5](https://img.shields.io/badge/Fastify-5-000000?logo=fastify&logoColor=white)

[Live demo](#live-demo) · [Screenshots](#screenshots) · [Features](#features) · [Architecture](#architecture) · [Quick start](#quick-start) · [Documentation](#documentation)

<img src="apps/site/public/screens/review.png" alt="NeuroFlow Code workspace: the agent's fix shown as a diff, waiting for approval" width="900" />

</div>

---

NeuroFlow is a production-oriented AI runtime with two product surfaces on **one** backend:

- **AI Workspace** — chat, research and analysis with routed agents, multiple models, tools, memory,
  evaluation and live execution events you can inspect.
- **Code Workspace** — an AI IDE: connect GitHub, pick a repository and branch, browse and edit in
  Monaco, and ask the Code Agent for a change. It proposes a plan, shows every edit as a diff, runs
  your tests in an isolated sandbox, repairs failures, then commits on its own branch and opens a
  draft pull request.

An optional **Cognitive Mode** adapts how work is presented to the user's current workload, using a
manual setting or an EEG workload classifier (the research origin of the project).

## Live demo

| | |
| --- | --- |
| **Try the demo** | <https://tejasva-bci-cognitive-state-aware-m-plum.vercel.app/?demo=1> — one click, no sign-up: a private workspace with example chats, deleted after a day |
| **Web app** | <https://tejasva-bci-cognitive-state-aware-m-plum.vercel.app> — create an account with email or Google |
| **Website** | <https://tejasva-bci-cognitive-state-aware-m.vercel.app> — features, pricing, docs and changelog |
| **Service status** | <https://tejasva-bci-cognitive-state-aware-m-plum.vercel.app/api/status> |

New accounts get a private workspace on the free plan (daily usage limit); demo workspaces have smaller limits. The hosted worker runs
without Docker, so the Code Agent can read, edit, commit and push there, while running commands and
tests needs a self-hosted worker with Docker ([DEPLOYMENT.md](docs/DEPLOYMENT.md#4-worker-and-sandbox-on-a-vm)).

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="apps/site/public/screens/chat.png" alt="AI Workspace: an answer with the execution inspector showing run timing, cost, execution graph and strategy" /></td>
    <td width="50%"><img src="apps/site/public/screens/plan.png" alt="Plan Review: the Code Agent's plan waiting for approval before it touches the repository" /></td>
  </tr>
  <tr>
    <td align="center"><b>AI Workspace</b> — answers with a live execution inspector: strategy, agents, models, cost and evaluation</td>
    <td align="center"><b>Plan Review</b> — approve, edit or reject the agent's plan before anything changes</td>
  </tr>
  <tr>
    <td><img src="apps/site/public/screens/tests-pass.png" alt="Agent activity: repository loaded, plan approved, patch applied, tests passed" /></td>
    <td><img src="apps/site/public/screens/sandbox.png" alt="Terminal running the test suite inside the sandbox" /></td>
  </tr>
  <tr>
    <td align="center"><b>Agent activity</b> — every step is a real backend event, through to passing tests</td>
    <td align="center"><b>Sandbox</b> — commands run in a throwaway container with no network and no secrets</td>
  </tr>
  <tr>
    <td><img src="apps/site/public/screens/replay.png" alt="Replay of a recorded run with patches, commands, approvals and evaluation signals" /></td>
    <td><img src="apps/site/public/screens/model-lab.png" alt="Model Lab listing the models available through the Model Gateway" /></td>
  </tr>
  <tr>
    <td align="center"><b>Replay</b> — recorded history of a run, never re-executed</td>
    <td align="center"><b>Model Lab</b> — models, providers, parameters, datasets and evaluations</td>
  </tr>
  <tr>
    <td><img src="apps/site/public/screens/connect.png" alt="Open a repository: connect GitHub, choose a repository, branch and approval mode" /></td>
    <td><img src="docs/images/landing.png" alt="NeuroFlow website home page" /></td>
  </tr>
  <tr>
    <td align="center"><b>Open a repository</b> — GitHub, branch and approval mode (Suggest, Review, Auto, Restricted)</td>
    <td align="center"><b>Website</b> — the marketing site, pre-rendered with interactive 3D sections</td>
  </tr>
</table>

## Features

| | |
| --- | --- |
| **Adaptive runtime** | Six execution strategies (direct → supervisor / evaluator-optimizer); the router picks the smallest reliable one and chooses agents and models independently |
| **Model Gateway** | Provider-independent streaming, reasoning budgets, timeouts, retries, fallbacks, shared rate budgets and a circuit breaker per provider — Groq, Qwen, Anthropic, OpenAI, Google, Together, Fireworks and OpenRouter |
| **Safe tool runtime** | Every tool call is schema-validated, authorized and, when consequential, approved by the user; 27 Code Agent tools for repositories, editing, execution, Git and GitHub |
| **Plan Review** | Approve, edit or revise the agent's plan before it touches the repository |
| **Reviewable changes** | Suggest / Review / Auto / Restricted modes; patches are validated before they are shown; deletes and large changes always ask |
| **Sandboxed execution** | Commands run in throwaway Docker containers (optionally microVM or user-space-kernel isolation): no network by default, read-only system, no secrets, CPU / memory / time limits |
| **Safe Git workflow** | Commits only on `neuroflow/agent/*` branches, pushes need authorization, pull requests open as drafts, nothing is ever merged |
| **Replay** | Every run is recorded; replay reads stored history and never re-executes |
| **Model Lab** | Models, providers, parameters, datasets, evaluations and deployments — fine-tuning support stated honestly per provider |
| **Accounts and security** | Email + password or Google sign-in, self-service sign-up, one-click demo workspaces, API keys with scopes, workspace roles, audit trail, rate limits, secrets encrypted at rest (local key, AWS KMS, Vault or GCP KMS) |
| **Built to scale** | Stateless API, fair per-tenant queues, plan-based rate limits and quotas, OpenTelemetry tracing — load-tested with k6 |
| **Fast and self-healing** | Gateway mode (p95 overhead under 6 ms), response and prompt caching, parallel tools, learned routing, same-model failover, adaptive limits, hedged requests, runs that resume after a crash |
| **Developer platform** | OpenAI-compatible `POST /v1/chat/completions`, bring your own provider keys, dollar budgets, signed webhooks and async runs, TypeScript and Python SDKs |
| **Operable** | `GET /status` health summary with worker heartbeats, uptime alerts, error tracking with credentials redacted |

## Architecture

```text
React (apps/web) ──HTTP/SSE──► Fastify API (apps/api)
                                 │ auth · plan rate limits · admission · Run Manager
                                 ▼
                     Redis + BullMQ  (runs | workspace | evals queues)
                                 ▼
                     Worker (apps/worker) ── per-tenant fairness
                                 ▼
                     Orchestrator ─► Context Engine ─► Router ─► Agent Runtime
                                 │                                  │
                                 ├─► Model Gateway ─► Groq, Qwen, Claude, OpenAI, Gemini, …
                                 ├─► Tool Runtime ─► Docker sandbox, Git, GitHub
                                 └─► Evaluation
                                 ▼
                     Realtime events ──► React (live progress, streaming, inspector)

PostgreSQL: runs, events, artifacts, approvals, memory, workspaces, audit
```

The Code Workspace is a specialization of the AI Workspace runtime — the same runs, agents, models,
tools, events and persistence — not a second backend. Details:
[architecture](docs/architecture.md) · [system design](docs/system-design.md) ·
[decisions](docs/decisions.md).

### Tech stack

| Layer | Technology |
| --- | --- |
| Frontend | React 19, TypeScript, Vite 7, Tailwind CSS 4, TanStack Query, Zustand, Framer Motion, Monaco |
| Backend | Node.js 22, Fastify 5, Zod 4, BullMQ |
| Data | PostgreSQL, Redis |
| AI | Groq (GPT-OSS 120B / 20B, Qwen3 32B), Qwen via Ollama, Anthropic Claude, OpenAI, Google Gemini — server keys or each workspace's own |
| Infrastructure | Docker, OpenTelemetry, GitHub Actions, Vercel, Railway, Neon, Upstash |
| Research | Python, MNE, scikit-learn, LightGBM, XGBoost, FastAPI (EEG workload classifier and sidecar) |

## Repository layout

```text
apps/
  api/          Fastify API: auth, rate limits, Run Manager, routes
  worker/       BullMQ workers: runs, repository jobs, evaluations
  web/          Product UI: AI Workspace, Code Workspace, Model Lab, Usage
  site/         Marketing site (pre-rendered static pages)
packages/
  contracts/    Shared types and schemas
  orchestrator/ Router, execution strategies, agent runtime, context engine
  models/       Model Gateway and provider adapters
  tools/        Tool Runtime and core tools
  code/         Code Agent tools, Git, GitHub, sandbox
  memory/       Memory service
  cognitive/    Cognitive Mode policy
  bus/          Queues, events, rate limiting
  db/           PostgreSQL access, migrations runner, admin CLI
  sdk/          TypeScript SDK (@neuroflow/sdk)
  observability/ OpenTelemetry and logging
sdks/python/    Python SDK (neuroflow)
infra/          SQL migrations, Dockerfiles, worker VM setup, load tests
backend/        Python EEG cognitive-state sidecar (optional)
workload_classifier/  EEG preprocessing, features and classifier training
docs/           Product, architecture, design, status and guides
```

## Quick start

**Requirements:** Node.js 22+, pnpm 9 (`corepack enable`), Docker Desktop, and a model provider —
a [Groq API key](https://console.groq.com) or a local [Ollama](https://ollama.com) with a Qwen model.

```bash
git clone https://github.com/tejasvasingh2004/Tejasva_BCI_Cognitive-state-aware-multi-agent-system.git neuroflow
cd neuroflow
cp .env.example .env          # set GROQ_API_KEY or QWEN_BASE_URL
pnpm install
pnpm start                    # Docker → PostgreSQL + Redis → API, worker, web app and website
```

Open <http://localhost:5173> (web app) and <http://localhost:5180> (website). Migrations run on
start; with `AUTH_MODE=dev` a development workspace and user are signed in automatically. Full
guide: [docs/SETUP.md](docs/SETUP.md).

### Tests

```bash
pnpm typecheck && pnpm lint
pnpm test          # unit + integration (real PostgreSQL, Redis, BullMQ, Git and Docker)
pnpm test:e2e      # Playwright end-to-end flows
pnpm screenshots   # regenerate the Code workspace screenshots in this README
```

CI runs typecheck, lint, unit, integration and end-to-end tests on every push and pull request.

## Using the API

```ts
import { NeuroFlow } from '@neuroflow/sdk';

const nf = new NeuroFlow({ apiKey: process.env.NEUROFLOW_API_KEY, baseUrl: 'https://api.example.com' });
for await (const text of nf.runs.stream({ messages: [{ role: 'user', content: 'Plan a launch' }] })) process.stdout.write(text);
```

```python
from neuroflow import NeuroFlow

run = NeuroFlow(base_url="https://api.example.com").runs.run({"messages": [{"role": "user", "content": "Plan a launch"}]})
print(run["output"])
```

SDKs: [TypeScript](packages/sdk/README.md) · [Python](sdks/python/README.md). Webhooks and async
runs: [docs/WEBHOOKS.md](docs/WEBHOOKS.md). Any OpenAI client also works against
`/v1/chat/completions`; add `neuroflow.gateway` for single low-latency calls
([docs/GATEWAY.md](docs/GATEWAY.md)).

## Deployment

The live demo runs on:

| Component | Host |
| --- | --- |
| `apps/web`, `apps/site` | Vercel (`vercel.json` in each; the web app proxies `/api` to the API) |
| `apps/api`, `apps/worker` | Railway (`nixpacks.toml`) |
| PostgreSQL | Neon |
| Redis | Upstash |

For the sandbox, run the worker on a VM with Docker (`infra/scripts/setup-worker-vm.sh` sets it up
in one command). Step-by-step guide: [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md). Self-hosting
everything with Docker Compose: `docker compose --profile app up -d`.

### Horizontal scaling, measured

[`infra/loadtest/`](infra/loadtest/README.md) runs N API replicas and M workers behind an nginx load
balancer and drives them with k6. Same load (100 reads/s + 10 runs/s for 60 s):

| | 1 API + 1 worker | 2 APIs + 2 workers |
| --- | --- | --- |
| Runs admitted | 86 % (rest refused by admission control) | 100 % |
| Run end-to-end p50 / p95 | 20.5 s / 34.8 s | 2.6 s / 5.6 s |
| API read p95 | 16.6 ms | 10.7 ms |
| Requests per API replica | — | 50.1 % / 49.9 % |

## Documentation

| Document | Contents |
| --- | --- |
| [docs/STATUS.md](docs/STATUS.md) | Current state: what is built, verified, deployed and open |
| [docs/prd.md](docs/prd.md) | Product requirements (authoritative) |
| [docs/architecture.md](docs/architecture.md) | Production architecture for both product phases |
| [docs/system-design.md](docs/system-design.md) | Implementation-level contracts |
| [docs/decisions.md](docs/decisions.md) | Design decisions and trade-offs |
| [docs/progress.md](docs/progress.md) | Requirement-by-requirement progress |
| [docs/ROADMAP.md](docs/ROADMAP.md) | Remaining infrastructure and scaling work |
| [docs/SETUP.md](docs/SETUP.md) · [docs/DEPLOYMENT.md](docs/DEPLOYMENT.md) | Local setup and hosting |
| [docs/WEBHOOKS.md](docs/WEBHOOKS.md) · [TypeScript SDK](packages/sdk/README.md) · [Python SDK](sdks/python/README.md) | Building on the API |
| [CHANGELOG.md](CHANGELOG.md) | Notable changes |

## Contributing

Contributions are welcome. Please read [CONTRIBUTING.md](CONTRIBUTING.md) and the
[Code of Conduct](CODE_OF_CONDUCT.md) first. Report security issues privately as described in
[SECURITY.md](SECURITY.md).

## Acknowledgements

- Dr. Mitul Kumar Ahirwal (Department of CSE, MANIT Bhopal) for academic guidance on the original
  BCI research.
- The authors of the **STEW** EEG workload dataset (Wei Lun Lim, Olga Sourina, Lipo Wang), used by
  the workload classifier. The dataset is subject to its own licence.

## License

[MIT](LICENSE) © Tejasva Singh Chouhan
