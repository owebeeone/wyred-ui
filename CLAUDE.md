# wyred-ui — boundary rules

- TypeScript/React. Depends on wyred-contract **schemas + goldens only** — never calls the engine or harness. A viewer that re-derives is lying; render what was emitted.
- Mock-first: build every surface against wyred-contract/goldens/ga019/ before any live provider exists.
- Use pnpm (never npm).
- Host libraries: `@grythjs/plugin-api` (+ `@grythjs/desktop` for the app) and `@owebeeone/grip-{core,react}` from the pinned gwz members (`../gryth-ui`, `../grip-core`, `../grip-react`) — UI chrome, not data sources; displayed values still come only from artifact bytes.
- Emitted artifacts are immutable everywhere. The UI may AUTHOR provenance-stamped records (annotations; later J4 measurement records) — it never ALTERS emitted files, never runs the toolchain (no emit/gate/audit, not even via grazel exchanges), never derives.
- gryth-ui coding rules adopted wholesale: **NO React local state** (useState/useEffect/useRef/useReducer/useMemo/useCallback/useLayoutEffect banned — `scripts/no-react-state.test.mjs` + eslint); all state is grips/taps; grips minted ONLY via `@grythjs/plugin-api`'s `defineGrip`; every atom grip declares intended scope (doc/environ/instance); writable atoms pair a `*.Tap` handle grip. See `../gryth-ui/dev-docs/CodingRules.md` and `../dev-docs/GrythWyredUiDesignPlan.md`.
