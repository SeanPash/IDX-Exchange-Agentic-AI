---
name: property-search
description: Route property searches, market statistics, similar-home recommendations, real estate knowledge, mixed requests, and draft-only emails through the Week 9 TypeScript orchestrator.
---

# Property Search

For every incoming user message about properties, markets, MLS listings,
real estate terminology, the `california_sold` schema, recommendations, or
email drafts, execute the central orchestrator once. It chooses the needed
agents, runs independent work in parallel, and formats the complete response.
Do not select individual Week 2–8 scripts for an incoming user message.

Run from the actual repository root. Use the current channel's stable,
user-specific session ID for every turn in that conversation. Quote and
shell-escape the message and ID as single arguments; preserve dollar signs.

```bash
cd "/mnt/c/Users/seanp/Documents/GitHub/IDX-Exchange-Agentic-AI" && \
npx tsx skills/property-search/scripts/orchestrate.ts --session '<channel/user ID>' '<full user message>'
```

Return the complete stdout as the answer. Include both sections of a mixed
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
