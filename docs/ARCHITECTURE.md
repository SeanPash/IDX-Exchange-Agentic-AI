# System architecture

## Integrated flow

```mermaid
flowchart LR
  U[User] -->|WhatsApp message| WA[WhatsApp channel]
  WA --> OC[OpenClaw runtime]
  T[OpenClaw terminal turn] --> OC
  OC --> PL[openclaw-plugin adapter]
  PL --> WCLI[whatsapp.ts CLI]
  DCLI[Direct TypeScript CLI<br/>orchestrate.ts / whatsapp.ts] --> SES[Session store]
  WCLI --> SES
  SES --> ORCH[Central orchestrator]
  ORCH --> CLASS[Intent classification<br/>session context]
  CLASS -->|one or more requests| ROUTE[Agent registry]
  ROUTE --> PS[Property search agent]
  ROUTE --> MS[Market statistics agent]
  ROUTE --> REC[Recommendation agent]
  ROUTE --> RAG[RAG knowledge agent]
  ROUTE --> EMAIL[Email draft agent]
  PS --> PSEARCH[Natural language filters / active search]
  PS --> SEM[Semantic search]
  MS --> SOLD[Sold comps / market trends]
  REC --> RANK[Hybrid similarity ranking]
  REC --> COMP[Comp price validation]
  PSEARCH --> DB[MySQL connection pool]
  SEM --> DB
  SOLD --> DB
  RANK --> DB
  COMP --> DB
  DB --> ACTIVE[(rets_property<br/>active listings)]
  DB --> CLOSED[(california_sold<br/>sold transactions)]
  SEM --> GEM[Gemini embeddings]
  RANK --> GEM
  RAG --> BRIDGE[TypeScript RAG bridge]
  BRIDGE --> PY[Python retrieval pipeline]
  PY --> INDEX[(Local .rag-index.json<br/>indexed knowledge chunks)]
  PY --> GEM
  KNOW[Knowledge Markdown + generated<br/>schema and market documents] --> PY
  ACTIVE --> PSEARCH
  ACTIVE --> SEM
  ACTIVE --> RANK
  CLOSED --> SOLD
  CLOSED --> COMP
  CLOSED --> INDEX
  ROUTE --> AGG[Aggregate successful and failed<br/>agent sections]
  PSEARCH --> AGG
  SEM --> AGG
  MS --> AGG
  REC --> AGG
  RAG --> AGG
  AGG --> FMT[WhatsApp response formatter]
  EMAIL --> DRAFT[(Owner-scoped draft files<br/>OS temp directory)]
  DRAFT --> PREVIEW[Draft preview / edit / cancel]
  PREVIEW -->|exact explicit approval<br/>and pending status| GATE{Approval verified?}
  GATE -->|No| BLOCK[No SMTP send]
  GATE -->|Yes| SMTP[Email transport<br/>Gmail SMTP]
  SMTP --> CONF[Persist sent or failed status<br/>and return confirmation]
  CONF --> FMT
  FMT --> WCLI
  FMT --> DCLI
  WCLI --> PL
  PL --> OC
  OC -->|WhatsApp response| WA
```

The Mermaid diagram reflects the implementation in `src/orchestration`, `src/skills/property-search`, `src/email`, `src/rag`, the CLI scripts, and `openclaw-plugin`. The RAG sub-process is Python; database access, user-facing CLIs, and agent orchestration are TypeScript.

## Request flow

The OpenClaw plugin handles WhatsApp and terminal inbound turns and invokes `skills/property-search/scripts/whatsapp.ts`. Direct callers can use `orchestrate.ts` or the WhatsApp-compatible CLI. The orchestrator classifies intent with the current session and submits independent requests to the agent registry in parallel. A mixed search and market question therefore runs both agents and combines their sections in one response. Email drafting that depends on a market/search result runs after those requests and is suppressed when a required data source failed.

Conversation state is loaded and saved by the CLI around orchestration. OpenClaw derives an owner key from channel, account, session, and sender, while direct CLI users supply `--session`. The property search agent updates that session with parsed filters and its latest results, allowing a later refinement or ordinal recommendation to use context.

## Data and model access

The MySQL pool connects to configured `MYSQL_*` settings. Active property search, semantic search, and recommendation candidate lookup read `rets_property`. Market summaries and sold comps read `california_sold`. Recommendation price validation independently queries recent `california_sold` transactions by city, residential type, and living-area range. No join between the two MLS tables is performed.

Gemini creates query/listing embeddings for semantic matching and recommendations. RAG indexing embeds knowledge chunks; answering retrieves relevant chunks from the local index and asks Gemini for an answer constrained to those sources. Source titles are returned in the response. Knowledge input includes checked-in Markdown and generated schema/market summary documents created by the indexing CLI.

## Email safety flow

The email agent creates an owner-scoped pending draft and shows its contents for review. The recipient can be set or edited, and any change refreshes the preview fingerprint. Only the exact `Send this email` or `Send draft <UUID>` instruction enters `approveAndSend`; a draft must still be pending, have a valid recipient/content, and match the reviewed fingerprint. The sender then marks delivery as sent or failed. A sending/uncertain draft cannot be retried automatically. Without approval, the gate does not call SMTP. Both OpenClaw channel routes reach the same orchestrator, so the adapter does not supply a separate send path.

## Presentation view

Open this document in the repository viewer and present the Mermaid diagram near the top. GitHub renders Mermaid in Markdown. For a screen-sharing backup, zoom the browser to fit the diagram; no generated recording or separate diagram asset is required.
