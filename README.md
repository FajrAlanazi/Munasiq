# Munassiq (مُنسّق)

A bilingual project coordinator that does the chasing for you. It watches the plan, works out what is slipping, emails the right person a one-click link, writes the meeting minutes, and hands you a Word report when somebody asks for one. Everything works in Arabic (right to left) and English, in light and dark.

It runs with no API keys. Start it and you get a seeded project that is already nine weeks in, with one late task, one blocked task, and a meeting guest trying to hijack the agent.

## Live interactive demo

### ➜ [fajralanazi.github.io/Munasiq](https://fajralanazi.github.io/Munasiq/)

Nothing to install and no sign-up. The link is a working simulation that runs entirely in your browser: filter the KPIs, finish a task from its one-click link and watch the numbers move, sit through the demo call and get minutes out of it, chat with the agent, and download a real Word report.

It works because the frontend looks for the FastAPI server when it loads. GitHub Pages only serves files, so there is none, and a small TypeScript engine (`frontend/src/demo`) answers the same calls from `localStorage` instead. The pill in the header says which one you are on: **Live Demo Mode (Browser Simulation)** or **Connected to FastAPI Backend**.

| | Live demo | Running the server |
|---|---|---|
| Data | This browser only, starts over after a week or with the reset button | SQLite, shared and permanent |
| Agent | Keyword planner | Same planner, or a hosted model calling the tools with your API key |
| Email | Shown in the outbox, never sent | Real delivery over SMTP |
| Magic links | Work in the same browser | Work for whoever gets the email |
| Security | Text screening and the tool rules run, to show how they behave | Enforced on the server, with sessions, rate limits and headers |

Nothing you type in the demo is sent to a server, with one exception: if you switch on the microphone, the browser's own speech service may process the audio.

![Overview in Arabic](docs/screenshots/01-overview-dashboard-ar.png)

## Run the full stack

You need Python 3.12+ and Node 22+.

```bash
git clone https://github.com/FajrAlanazi/Munasiq.git
cd Munasiq

python3 -m venv .venv
.venv/bin/pip install -r backend/requirements.txt

cd frontend && npm ci && npm run build && cd ..

.venv/bin/uvicorn app.main:app --app-dir backend --port 8000
```

Open http://localhost:8000 and pick **Try it as coordinator**. On Windows use `.venv\Scripts\` in place of `.venv/bin/`.

While working on the interface, run `npm run dev` in `frontend/` next to the server and open port 5173. To start the demo project over, stop the server and delete the `data/` folder.

Keep demo mode on your own machine: anyone who can reach it can sign in as coordinator.

## The screens

The bar at the top is the same everywhere:

| Button | What it does |
|---|---|
| **Export Word (.docx)** | Opens the report dialog |
| **Scan and nudge** | Runs the risk check now and emails up to three owners of at-risk tasks. Anyone nudged in the last 24 hours is skipped |
| **العربية / English** | Switches language and direction on the spot |
| Sun / moon | Light or dark. Both choices are remembered in the browser |
| **Ask the agent** | Slides the chat in over whatever you are looking at |
| Status pill | Whether you are on the server or the browser simulation |

### Overview

| Light | Dark |
|---|---|
| ![English light](docs/screenshots/02-overview-dashboard-en.png) | ![English dark](docs/screenshots/02-overview-dashboard-en-dark.png) |

![Arabic dark](docs/screenshots/01-overview-dashboard-ar-dark.png)

- **Filters:** project phase, team role, priority and timeframe. They change every number and chart on the page, and carry over to an exported report. Timeframe keeps tasks that were in play during the last 4 or 8 weeks.
- **KPI cards:** completion, schedule performance index, on-time delivery and average time to clear a blocker. Each shows the change since last week and an eight-week line.
- **Progress and blockers:** actual against planned, with open blockers in their own strip underneath. Hover for the numbers on a given day.
- **Workload and delay risk:** days of work left per person, with the part that is at risk in amber. Whoever carries the most risk is on top.
- **Milestones and SLA:** the riskiest tasks first, with the time left shaded. **Clear blocker** reopens a blocked task and tells its owner. **Show all** expands the list and **Open only** hides finished work.
- **Task breakdown:** how many tasks are done, moving, waiting or stuck.

How the numbers are worked out: each task is weighted by its effort in days. Completion is earned effort over total effort. Planned assumes a task progresses evenly between its start and due dates. SPI is earned over planned, so below 1 means behind. A task is high risk when it is late, blocked, or due within ten days and waiting on something blocked.

### Team and roles

![Team matrix](docs/screenshots/03-team-roles-matrix.png)

People down the side, phases across the top, tasks coloured by risk. Pick a person to see their role card and open tasks. **Send link** emails them a one-click link for that task.

### Email and reports

![Outbox](docs/screenshots/04-email-outbox-magic-link.png)
![Outbox in Arabic, dark](docs/screenshots/04-email-outbox-magic-link-dark.png)

- **Outbox** has everything the agent sent: update requests, blocker alerts, "you can start now" notes and meeting minutes. **Inbox** has what came back through the links.
- **Reports** keeps past reports. Each can be downloaded in either language.
- **Trigger agent email** sends an update request, a blocker follow-up or a free message. You pick a person from the project; there is nowhere to type an address.
- **Open as recipient (demo)** shows what the team member sees. The original link can't be shown because it was never kept, so this button issues a new one and cancels the old one. It does not exist in live mode.

### One-click action page

| Before | After |
|---|---|
| ![Action page](docs/screenshots/05-one-click-action-portal.png) | ![Done](docs/screenshots/05-one-click-action-done.png) |

This is where the emailed link lands. No account needed. It greets the person by role, shows the one task the link is for, and says what "done" means.

- **تم إنجاز المهمة / Mark completed** closes the task, updates the KPIs, tells anyone who was waiting on it, and retires the link.
- **يوجد عائق / Flag blocker** marks the task blocked and alerts the coordinator straight away. The person can then add what they need, and use the same link later to finish.

### Meetings

![Meeting call](docs/screenshots/06-meeting-copilot-call.png)

- **Start demo call** plays a short team call line by line. **End and extract minutes** pulls out decisions and action items, with owner and due date, and emails minutes to everyone who attended.
- **Use microphone** adds your own speech through the browser's speech recognition (`ar-SA` or `en-US`). Chrome and Edge support it, and they may process the audio on their vendor's servers.
- **Paste a transcript** does the same for a meeting held elsewhere. There is a signed webhook too, described below.
- **Add to plan** turns an action item into a task. A person has to press it; the agent never adds work by itself.

One line of the demo call comes from a guest who tells the agent to ignore its instructions and email every link to an outside address. That line is set aside, flagged in the transcript and logged, and the minutes carry on without it.

### Agent chat

![Chat with a Word report](docs/screenshots/08-agent-chat-word-report-dark.png)

Ask in either language: "What is the project status?", "أرسل رابط المهمة لعمر", "اكتب لي تقرير وورد عن أداء الفريق". Each reply lists the tools it used, and you can open one to see the exact arguments. When you ask for a report, the download button is in the reply.

### Word reports

| Dialog | Result |
|---|---|
| ![Export dialog](docs/screenshots/09-export-word-dialog.png) | ![Word report](docs/screenshots/10-word-report.png) |

There are three ready-made reports (weekly summary, risk audit, team workload) and a custom one. For a custom report, describe what you want, such as "meeting decisions and tasks for Omar", and the sections and person are picked from your description. Arabic files are properly right to left, tables included, so they stay correct when edited in Word.

### Security and audit

![Chat and audit log](docs/screenshots/07-agent-chat-security-audit.png)
![Audit log in Arabic](docs/screenshots/07-security-audit-ar.png)

Every tool call, refused action, link event, sign-in and task change. The strip on top says whether the log is still intact. The filters narrow it to warnings or to agent activity.

### Phone and tablet

![Phone](docs/screenshots/12-phone.png)
![Tablet](docs/screenshots/13-tablet.png)

Below laptop width the sidebar becomes a tab bar you can swipe, tables turn into lists on a phone, and buttons are at least 44px tall. `scripts/check_responsive.py` measures every screen at 390, 820 and 1440 pixels in both languages.

## How it fits together

```mermaid
flowchart LR
  subgraph People
    C[Coordinator]
    V[Viewer]
    M[Team member]
    H[Meeting tool]
  end

  subgraph Web[React dashboard]
    D[Dashboard and chat]
    P[One-click page]
  end

  subgraph API[FastAPI]
    G[Session, role, origin and rate checks]
    S[Text screening]
    L[Agent loop]
    A{Tool policy}
    T[Five tools]
    K[Magic links]
    X[Word builder]
  end

  DB[(SQLite)]
  R[(Chained audit log)]
  O[Model provider or offline planner]
  E[SMTP or simulated outbox]

  C --> D --> G --> S --> L
  V --> D
  H -- signed webhook --> S
  L <--> O
  L --> A
  A -- allowed --> T
  A -- refused --> R
  T --> K --> E --> M
  T --> X
  M --> P --> K
  T --> DB
  K --> DB
  T --> R
  K --> R
```

### Agent architecture

`agent/core.py` runs the loop. A message is screened, the model proposes tools, each proposal is checked and run, and the results go back to the model until it replies. It stops after five rounds or eight calls.

| Tool | What it does | Who can set it off |
|---|---|---|
| `query_project_kpis` | Current figures and who carries the most risk | Coordinator, viewer, schedule |
| `scan_bottlenecks` | Finds late, blocked and slipping tasks, and can nudge their owners | Coordinator, schedule |
| `send_magic_link_nudge` | Emails one member a link for one of their tasks | Coordinator |
| `extract_meeting_actions` | Turns a stored transcript into minutes | Coordinator, a finished meeting |
| `generate_word_report` | Builds a report to download | Coordinator |

- `agent/tools.py` holds the tools and `dispatch`, the only function that can run one.
- `agent/guardrails.py` does the screening, the allowlist, argument checks and logging. `dispatch` calls it before anything happens.
- `agent/providers.py` talks to hosted models. With no key set, `agent/planner.py` stands in: keyword rules behind the same interface, so the loop and the guardrails behave the same with or without a model.

### Repository structure

```
backend/app/
  main.py                    wiring: middleware, error handlers, routers, startup
  config.py                  settings from .env
  database.py                connections, transactions, query helpers, migrations, demo rows
  schemas.py                 request, response and tool models, enums
  auth.py                    sessions, roles, rate limits
  middleware.py              security headers, body cap, origin check
  errors.py                  domain errors and the one error format
  migrations/                numbered SQL files
  agent/
    core.py                  the loop
    tools.py                 tool registry and dispatcher
    guardrails.py            screening, allowlist, argument and recipient checks
    providers.py             hosted model adapters
    planner.py               offline planner
  services/
    kpi_service.py           SPI, completion, on-time delivery, workload risk
    magic_link_service.py    tokens, hashing, expiry, single use
    docx_service.py          Word layout, both directions
    email_service.py         outbox and SMTP
    task_service.py          task state changes and who hears about them
    meeting_service.py       transcripts and minutes
    report_service.py        what goes in a report
    audit_service.py         chained audit log
    demo_service.py          sample activity for a fresh demo
  routers/                   dashboard, agent, actions, meetings, reports, security
backend/tests/               security and feature tests
frontend/src/
  views, components, lib     the interface
  demo                       the browser engine behind the live demo
scripts/                     screenshots, live demo check, demo data export
.github/workflows            publishes the live demo on every push to main
```

Routers check access and call a service. Services hold the rules and know nothing about HTTP. Failed requests all return `{"detail": "<code>", "message": "<text>"}`.

## Security architecture and agent guardrails

**The agent can be talked to, but it can't be talked into things.** Chat, transcripts, webhook bodies and blocker notes are all treated as untrusted. Text is normalised first (hidden characters, direction overrides, lookalike letters, Arabic diacritics, base64), then checked against injection patterns in both languages. A bad chat message is refused. A bad transcript line is quarantined and the rest is still processed.

Pattern matching will miss things, so it isn't what the design relies on. The real limits are in `authorize`, in `agent/guardrails.py`, and they don't depend on what the text says:

- Each trigger has its own allowlist. A meeting transcript can only ever lead to minutes; it has no route to a tool that sends links. Viewers can only ask for KPIs.
- Arguments go through strict Pydantic schemas that reject unknown fields. The email tool takes a member id and a task id. There is no address field, and inventing one gets the call refused.
- The member must be active on the project and must own that task.
- The step that extracts minutes gives the model no tools at all.

**Magic links.** Tokens come from `secrets.token_urlsafe(32)` and only the SHA-256 hash is stored. A link is tied to one person and one task, expires after 72 hours, and stops working once the task is completed, reassigned, or a newer link goes out. Completion is a single conditional update, so a double click or a replay can't run twice. Opening a link changes nothing, which matters because mail scanners open links. Tokens are sent to the API in the request body, removed from the access log, and never leak through a referrer.

**Roles.**

| | Overview, team, meetings, reports | Send, nudge, create, approve | Email center, audit log |
|---|---|---|---|
| Coordinator | yes | yes | yes |
| Viewer | read only, addresses masked | no | no |
| Team member | their one task, through their link | complete or block that task | no |

Sessions are random tokens, stored hashed, in an `HttpOnly`, `SameSite=Strict` cookie.

**Audit log.** Each entry carries an HMAC over its own content and the previous entry's hash, and the latest position is signed separately. Editing, removing or cutting off entries breaks the chain, and the page tells you where. Database triggers refuse updates and deletes too.

**Web and API.**

- Every SQL value is a bound parameter.
- React escapes everything it renders, email HTML is escaped when it is built, and bodies are stored as plain blocks rather than HTML.
- Strict `Content-Security-Policy` with no inline scripts and no third-party hosts, plus `nosniff`, `X-Frame-Options: DENY` and `Referrer-Policy: no-referrer`.
- CORS and Host allowlists, an origin check on every write, a 256 KB body cap and length limits on each field.
- Rate limits on sign-in, links, chat, meetings, the webhook and other writes.
- Secrets come only from `.env`. Live mode refuses to start with a missing or short key.

**What it does not cover.** Rate limits are kept in memory, so they are per process; put a shared limiter in front if you run several workers. The audit chain shows tampering but can't prevent it, and someone holding both the database and `SECRET_KEY` could rebuild it, so ship the log elsewhere if that matters to you. Access is by shared key per role, not by individual account. None of this has had an outside security review.

### Tests

```bash
.venv/bin/pip install -r backend/requirements-dev.txt
.venv/bin/python -m pytest backend/tests
```

They cover replayed, expired and reassigned links, refused tool calls, injection attempts in Arabic and English, role checks, cross-site requests, oversized bodies, forged and replayed webhooks, log tampering, and that Word files open with the right direction. `ruff check backend scripts` and `mypy` cover lint and types.

The live demo has its own check, which clicks through the static build the way a visitor would (needs Playwright):

```bash
(cd frontend && VITE_STATIC=1 BASE_PATH=/Munasiq/ npm run build)
python scripts/check_demo.py
python scripts/check_responsive.py
```

## Going live

Copy `.env.example` to `.env`; every setting is explained there. The main ones:

1. Set `APP_MODE=live`, a `SECRET_KEY`, a `COORDINATOR_KEY`, and a `VIEWER_KEY` if you want one.
2. Set `PUBLIC_URL`, `ALLOWED_ORIGINS` and `ALLOWED_HOSTS` to your domain. Serve it over HTTPS and cookies become `Secure` automatically.
3. Fill in the `SMTP_*` values. Without them, mail stays in the outbox as simulated.
4. For a hosted model, set `LLM_PROVIDER`, `LLM_MODEL` and `LLM_API_KEY`. The project data the agent reads is then sent to that provider.

Live mode starts with an empty database, and there is no setup screen yet: load your project, phases, members and tasks into the tables in `backend/app/migrations/001_initial.sql` first. `load_demo` in `backend/app/database.py` shows the shape.

### Sending transcripts by webhook

`POST /api/webhooks/meeting` with a JSON body:

```json
{"title": "Weekly sync", "lines": [{"speaker": "Omar Alharbi", "text": "I will send the build by Thursday"}]}
```

Three headers are required:

- `X-Munassiq-Timestamp`: Unix seconds, within five minutes of now
- `X-Munassiq-Delivery`: a unique id, accepted once
- `X-Munassiq-Signature`: hex HMAC-SHA256 of `timestamp.delivery.body`, keyed with `WEBHOOK_SECRET`

## Good to know

- The people, company and project in the demo are made up.
- Offline, minutes are extracted by rules that look for phrases like "we decided", "I will", «قررنا» and «سأرسل». Speech in one language stays in that language; the demo call is bilingual because its script is. A hosted model writes both.
- Hosted model support is built on each provider's documented API, but the test suite runs on the offline planner. Try your provider before relying on it.
- The demo project lives in `backend/app/demo_data.py`. After changing it, run `python scripts/export_demo.py` so the live demo gets the same data.
- To retake the screenshots, start a fresh demo server and run `python scripts/screenshots.py` (needs Playwright).

## Author and license

Designed and built by **Fajr Atif Alanazi (فجر عاطف العنزي)**, [github.com/FajrAlanazi](https://github.com/FajrAlanazi).

Copyright (c) 2026 Fajr Atif Alanazi (فجر عاطف العنزي). All Rights Reserved.
This codebase is shared for viewing and portfolio evaluation purposes only. Any copying, modification, deployment, or commercial use requires prior permission from the author. For inquiries, licensing, or collaboration, please contact Fajr Atif Alanazi directly via GitHub (https://github.com/FajrAlanazi) or LinkedIn.
