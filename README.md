<div align="center">

# IDX Multi-Agent Real Estate Assistant

Conversational property discovery, market intelligence, and automated reporting powered by real-world MLS data.

[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Node.js](https://img.shields.io/badge/Node.js-339933?logo=node.js&logoColor=white)](https://nodejs.org/)
[![MySQL](https://img.shields.io/badge/MySQL-4479A1?logo=mysql&logoColor=white)](https://www.mysql.com/)
[![Gemini](https://img.shields.io/badge/Gemini-8E75B2?logo=googlegemini&logoColor=white)](https://ai.google.dev/)
[![OpenClaw](https://img.shields.io/badge/OpenClaw-222222?logoColor=white)](https://openclaw.ai/)

</div>

## Overview

The IDX Multi-Agent Real Estate Assistant combines natural-language property search, market analytics, semantic recommendations, retrieval-augmented generation (RAG), conversational memory, and guarded email workflows through a centralized multi-agent orchestrator. It uses active and sold MLS data alongside Gemini models and indexed knowledge documents.

The assistant has OpenClaw terminal and WhatsApp integrations, plus direct TypeScript CLI entry points. Live integrations require the corresponding local database, Gemini, OpenClaw, and channel configuration; automated tests do not verify external service delivery.

## Key features

| Feature | Description |
|---|---|
| Natural-language property search | Parses listing criteria and searches active records in `rets_property`. |
| Conversational memory | Carries search preferences and recent results across messages in the same session, including separate CLI invocations. Unrelated sessions remain separate. |
| Sold comparable analysis | Retrieves recent residential transactions from `california_sold`. |
| Market analytics | Summarizes completed-month sales, price, days on market, price per square foot, and list-to-close trends. |
| Semantic similarity search | Compares Gemini embeddings for a user description and active listing remarks. |
| Comp-validated recommendations | Ranks similar active listings and estimates a comp-supported value using qualifying sold transactions. |
| Retrieval-augmented generation | Answers knowledge questions from indexed documents and includes source attribution. |
| Multi-agent orchestration | Classifies intent, dispatches one or more specialized agents, and aggregates their results. |
| WhatsApp integration | Routes admitted WhatsApp messages through OpenClaw to the assistant and formats responses for the channel. |
| Email drafting and approval | Creates owner-scoped drafts; SMTP delivery requires explicit approval. |

## System architecture

```mermaid
flowchart LR
  WA[WhatsApp] --> OC[OpenClaw]
  OT[OpenClaw terminal] --> OC
  OC --> PL[OpenClaw plugin]
  PL --> WCLI[WhatsApp CLI]
  WCLI --> ORCH[Multi-agent orchestrator]
  DCLI[Direct TypeScript CLI] --> ORCH
  ORCH --> INTENT[Intent classification]
  INTENT <--> SESSION[Session management]
  INTENT --> SEARCH[Property search agent]
  INTENT --> MARKET[Market analytics agent]
  INTENT --> RECOMMEND[Recommendation agent]
  INTENT --> RAG[RAG knowledge agent]
  INTENT --> EMAIL[Email draft agent]
  SEARCH --> ACTIVE[(MySQL<br/>rets_property)]
  MARKET --> SOLD[(MySQL<br/>california_sold)]
  RECOMMEND --> ACTIVE
  RECOMMEND --> SOLD
  SEARCH --> GEM[Gemini embeddings]
  RECOMMEND --> GEM
  RAG --> PY[Python RAG pipeline]
  KNOW[Indexed knowledge documents] --> PY
  PY --> GEM
  SEARCH --> AGG[Response aggregation]
  MARKET --> AGG
  RECOMMEND --> AGG
  RAG --> AGG
  EMAIL --> DRAFT[Owner-scoped draft]
  DRAFT --> PREVIEW[Draft preview]
  PREVIEW --> APPROVAL{Explicit approval?}
  APPROVAL -->|Approved| SMTP[SMTP delivery]
  APPROVAL -->|Cancel| STOP[Cancelled; no delivery]
  SMTP --> AGG
  AGG --> REPLY[Formatted response]
  REPLY --> WCLI
  REPLY --> DCLI
  WCLI --> PL
  PL --> OC
  OC --> WA
```

Direct TypeScript CLI calls enter the orchestrator directly. OpenClaw terminal and WhatsApp requests pass through the plugin and its WhatsApp-compatible CLI. Search and recommendation agents read active listings; market analytics and recommendation validation read sold transactions. RAG combines repository knowledge documents with its Python retrieval pipeline. Memory persists across messages within a session, including CLI invocations that reuse its session identifier; separate sessions are isolated. The diagram is a simplified view; see [the complete architecture](docs/ARCHITECTURE.md).

## Technology stack

| Technology | Role |
|---|---|
| TypeScript | CLI, orchestration, database access, agent integrations, and email workflow. |
| Node.js | Runtime for TypeScript scripts and OpenClaw plugin adapter. |
| MySQL | Stores active listing and closed transaction records. |
| Gemini | Text embeddings for semantic search/recommendations and grounded RAG generation. |
| OpenClaw | Terminal and WhatsApp channel integration. |
| Python | RAG indexing, retrieval, and generation pipeline. |
| Nodemailer | Gmail SMTP transport after explicit email approval. |
| Vitest | Automated TypeScript test runner. |

## Database architecture

| Table | Data | Project use |
|---|---|---|
| `rets_property` | Active listings | Natural-language search, semantic search, and recommendation candidates. |
| `california_sold` | Historical closed transactions | Sold comp retrieval, market analytics, and recommendation price validation. |

The tables are queried independently; there is no direct MLS-table join. Price validation compares a candidate listing with recent residential sales in the same city and a living-area band. See [schema annotations](docs/SCHEMA_ANNOTATIONS.md) for the actual fields, formulas, matching criteria, and query limits.

## Repository structure

```text
knowledge/                         RAG source documents
openclaw-plugin/                   OpenClaw integration
skills/property-search/scripts/    TypeScript CLI entry points
src/email/                         Drafts, templates, and SMTP transport
src/orchestration/                 Intent, agents, orchestration, sessions
src/rag/                            Python RAG pipeline and TypeScript bridge
src/skills/property-search/         Search, analytics, semantic matching, recommendations
src/tools/                           MySQL connection and tools
tests/                               Vitest and Python tests
docs/                                Architecture, schema notes, reflection
```

## Getting started

### Prerequisites

- Node.js and npm.
- Python 3.12 and the packages listed in `requirements.txt` for RAG.
- Access to a MySQL database containing the expected `rets_property` and `california_sold` fields.
- A Gemini API key with access to the configured models.
- OpenClaw if using its terminal or WhatsApp integration.

### Install dependencies

```sh
npm install
python -m venv venv
```

Activate the virtual environment and install the existing Python requirements:

```sh
# macOS/Linux
source venv/bin/activate
pip install -r requirements.txt
```

```powershell
# Windows PowerShell
venv\Scripts\Activate.ps1
pip install -r requirements.txt
```

The RAG bridge uses `venv/bin/python` on macOS/Linux or `venv/Scripts/python.exe` on Windows. It also accepts `PYTHON_EXECUTABLE` if a different interpreter path is needed.

### Configure environment

Copy `.env.example` to `.env` and provide local values. Do not commit `.env`.

```dotenv
GEMINI_API_KEY=<your Gemini API key>
MYSQL_HOST=<MySQL host>
MYSQL_USER=<MySQL user>
MYSQL_PASSWORD=<MySQL password>
MYSQL_DATABASE=<database name>
EMAIL_USER=<authorized sender email, if sending approved drafts>
EMAIL_PASSWORD=<Gmail app password, if sending approved drafts>
```

`MYSQL_*` configures the application database pool. `GEMINI_API_KEY` is used for embeddings and RAG generation. `EMAIL_USER` and `EMAIL_PASSWORD` are only needed for SMTP transmission; draft creation and preview do not require them. Model names are configured in source. The repository does not provide a database creation or MLS import command.

### Index knowledge documents

From the repository root, run:

```sh
npx tsx skills/property-search/scripts/index-documents.ts
```

This command reads available `california_sold` schema and market data, combines it with Markdown in `knowledge/`, and builds the local ignored `.rag-index.json`. It requires MySQL and Gemini access.

## Using the assistant

### OpenClaw terminal

Configure the plugin's required `repoRoot` to this checkout and use the configured OpenClaw terminal conversation. The plugin routes terminal turns through the WhatsApp-compatible CLI and the same orchestrator. Use a continuing conversation when testing multi-turn memory.

### WhatsApp

The OpenClaw plugin routes admitted WhatsApp messages through the assistant. OpenClaw terminal and WhatsApp use require a configured runtime; WhatsApp delivery additionally requires a paired channel. Automated tests cover routing/formatting behavior but do not verify phone delivery or actual SMTP transmission.

### Direct TypeScript CLI

Run the integrated orchestrator from the repository root. Use the same `--session` value across calls to carry conversational context:

```sh
npx tsx skills/property-search/scripts/orchestrate.ts --session "demo" --debug "Find homes in Pasadena under $1.5M and tell me whether prices are rising."
npx tsx skills/property-search/scripts/orchestrate.ts --session "demo" --debug "Only show properties with at least 3 bedrooms."
npx tsx skills/property-search/scripts/orchestrate.ts --session "demo" --debug "Find properties similar to the first listing."
npx tsx skills/property-search/scripts/orchestrate.ts --session "demo" --debug "What is a list-to-close ratio?"
npx tsx skills/property-search/scripts/orchestrate.ts --session "demo" --debug "Draft a weekly market report for Pasadena."
```

The CLI loads and saves its session around each request. `--debug` reports the agents selected for that request. For other available direct commands and examples, inspect the scripts in `skills/property-search/scripts/`.

## Email safety and approval

Drafts are scoped to their conversation owner. Creating a draft only stores and previews it; it does not send. The recipient and content must be valid, and the reviewed draft must still match its stored preview fingerprint before transmission.

```mermaid
flowchart LR
  U[User request] --> D[Create owner-scoped draft]
  D --> P[Preview draft]
  P --> A{Explicit approval?}
  A -->|Yes: Send this email| S[Approved SMTP delivery]
  A -->|No: Cancel this email| C[Cancel draft; no delivery]
```

Supported approval syntax is exactly `Send this email` or `Send draft <UUID>`. Cancellation syntax is `Cancel this email` or `Cancel draft <UUID>`. After editing recipient, subject, or body, review the updated preview before approval. A failed or uncertain transmission is not automatically retried.

## Testing

Run the existing automated TypeScript test suite:

```sh
npm test
```

Latest verified result: **132 tests passed across 12 test files**. Automated tests cover property search, conversational state, market calculations, semantic/recommendation logic, orchestration, RAG bridge behavior, WhatsApp formatting/adapter routing, and email draft/transport workflows. External services are mocked where applicable, so passing tests do not establish live database/Gemini availability, WhatsApp delivery, or actual SMTP transmission.

## Documentation

- [Architecture](docs/ARCHITECTURE.md) — detailed multi-agent flow and system relationships.
- [Schema annotations](docs/SCHEMA_ANNOTATIONS.md) — MLS field usage, calculations, and query limits.
- [Reflection](docs/REFLECTION.md) — capstone reflection draft.
