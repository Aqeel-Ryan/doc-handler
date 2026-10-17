// Records model output for every corpus document. Needs ANTHROPIC_API_KEY. Run once; commit fixtures/llm-cassettes.
process.env.LLM_MODE = 'record';
await import('./run-corpus.ts');
