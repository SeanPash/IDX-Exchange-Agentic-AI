---
name: property-search
description: Handle WhatsApp and other real estate messages, including short follow-ups, property searches, market statistics, recommendations, knowledge questions, mixed requests, and draft-only emails through the central TypeScript orchestrator.
---

# Property Search

For every incoming text message about properties, markets, MLS listings,
real estate terminology, the `california_sold` schema, recommendations, or
email drafts, and every short follow-up in an ongoing real estate conversation,
execute the central orchestrator once. It chooses the needed
agents, runs independent work in parallel, and formats the complete response.
Do not select individual Week 2–8 scripts for an incoming user message.
For media without usable text, ask the sender for a text request.

Run from the actual repository root. For WhatsApp, use the gateway's trusted,
stable channel conversation identity as `--session`, including the channel,
account, and peer where available. Never take this identity from message text.
Use the same identity for follow-ups and a different identity for each peer or
group. If a trusted identity is unavailable, ask the gateway operator to enable
per-peer DM session isolation; do not use a shared or invented identifier.
Quote and shell-escape the message and ID as single arguments; preserve dollar
signs. Use the WhatsApp entry point only for WhatsApp messages:

```bash
cd "/mnt/c/Users/seanp/Documents/GitHub/IDX-Exchange-Agentic-AI" && \
npx tsx skills/property-search/scripts/whatsapp.ts --session '<trusted channel conversation ID>' '<full user message>'
```

For direct CLI and other channels, continue to use the original entry point:

```bash
cd "/mnt/c/Users/seanp/Documents/GitHub/IDX-Exchange-Agentic-AI" && \
npx tsx skills/property-search/scripts/orchestrate.ts --session '<channel/user ID>' '<full user message>'
```

Return the complete stdout as the answer through the current OpenClaw channel.
Do not answer independently or run a second property agent. Include both sections of a mixed
request, any missing-data statement, and every RAG `Sources:` line. Never
replace the orchestrator result with unsupported model knowledge. The
orchestrator stores search context for the session ID across processes and
only composes email drafts; it does not send email.

The standalone scripts under `skills/property-search/scripts/` remain available
for direct testing of Weeks 2–8: `parse-property-query.ts`,
`search-properties.ts`, `converse-properties.ts`, `market-statistics.ts`,
`semantic-search.ts`, `recommend-properties.ts`, `rag-answer.ts`, and
`index-documents.ts`. Week 8 questions use the Python RAG pipeline through
`src/rag/bridge.ts`; index refresh is a separate maintenance action and is
never part of answering a question. The Real Estate Data Analyst Primer is
not present in the project materials and must not be claimed as indexed.
