# Week 12 reflection draft

I built the project in stages, adding search, market analysis, semantic matching, recommendations, RAG, and communication workflows before connecting them through one orchestrator. That structure made it easier to test each area, but integration required careful attention to shared session context and to what should happen when one data source fails.

Using the active listing and sold transaction databases gave the assistant useful real-estate context. Natural-language filters can answer practical questions, while conversational state lets a user refine a search. Embeddings make remarks searchable by meaning, and recommendations combine that signal with listing attributes. Sold transactions add a separate price check. The result is useful for exploration, but comp matching is still approximate and should not be treated as a formal valuation.

RAG lets the assistant answer terminology questions from indexed project documents and provide source names. OpenClaw and WhatsApp add a conversational route to the same application logic. The implementation uses Gemini for generation and embeddings, so API quota and service availability can limit live demonstrations. Email drafting also needed a clear boundary: a draft is saved and previewed, and sending requires an explicit approval step.

If I continued the project, I would improve schema validation and data-quality reporting, evaluate retrieval and recommendation quality against a labeled set, and add broader live integration monitoring. I would also explore more precise comparable selection while keeping the result transparent about its assumptions.

**Personal confirmation before submission:** Please confirm that this accurately reflects your own experience, especially the staged build process, challenges during integration, quota impact, and the improvements you personally would prioritize. Edit any first-person statement that does not match your experience.
