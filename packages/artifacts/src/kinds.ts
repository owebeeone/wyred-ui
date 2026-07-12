// @wyredjs/artifacts — the wyred contract's artifact kinds.
// Pure domain module: zero dependencies, node-testable, no enums (house
// rule) — a const array + literal types (GrythWyredUiDesignPlan §3.2).

/**
 * The 11 contract artifact kinds — the `<kind>` segment of the emitted
 * `<stem>.<kind>.json` files (one typed grip per kind lands in step 1.3).
 * Order here is the canonical presentation order used by census output.
 */
export const KINDS = [
  'l1',
  'l2',
  'alloc',
  'bom',
  'pinmap',
  'pinmapdiff',
  'records',
  'baseline',
  'connlock',
  'lifecycle',
  'cir',
] as const;

/** One contract artifact kind. */
export type Kind = (typeof KINDS)[number];

/**
 * A parsed JSON value — exactly what `JSON.parse` of an emitted artifact
 * can yield. The fence (WyredUiDesign §2): the UI renders these bytes as
 * parsed, it never derives or fixes them up.
 */
export type Json = null | boolean | number | string | Json[] | { [key: string]: Json };

/** Type guard: is `value` one of the contract artifact kinds? */
export function isKind(value: unknown): value is Kind {
  return typeof value === 'string' && (KINDS as readonly string[]).includes(value);
}
