# wyred-ui — boundary rules

- TypeScript/React. Depends on wyred-contract **schemas + goldens only** — never calls the engine or harness. A viewer that re-derives is lying; render what was emitted.
- Mock-first: build every surface against wyred-contract/goldens/ga019/ before any live provider exists.
- Use pnpm (never npm).
