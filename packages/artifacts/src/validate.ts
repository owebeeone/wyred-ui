// Schema validator for the wyred emit contract (v0) — a faithful TypeScript
// port of `wyred-contract/tools/validate.py` (the oracle; read it first).
//
// Purpose-built for the *exact* draft-2020-12 SUBSET the contract schemas
// (schemas/<kind>.schema.json + schemas/common.defs.json) actually use — no
// more. It is deliberately NOT a general validator: it is coupled to the
// schema-author vocabulary by a hard **fail-closed** rule. On loading a
// schema set it walks every schema-position object and, if it finds any
// keyword outside the whitelist below, it throws `SchemaSetupError` naming
// the keyword rather than silently ignoring it (the classic silent-pass
// failure mode of subset validators — validate.py's exit-2 semantics). The
// same load-time walk eagerly resolves EVERY `$ref` value — checking its
// style (a bare relative filename before '#'; a '#/$defs/...' fragment) AND
// that it resolves — so a rotten/remote $ref buried in a schema branch that
// no instance happens to exercise still aborts at load time instead of
// lurking latent.
//
// Keyword whitelist (fixed by what schemas/*.json actually use):
//   assertions : type enum const required properties additionalProperties
//                items prefixItems minItems maxItems minimum pattern oneOf
//   reference  : $ref  ($defs container) — $ref supports ONLY the two styles
//                the schemas use: local "#/$defs/<name>" and relative-file
//                "<file>.json#/$defs/<name>".
//   annotations: $schema $id title description $comment x-wyred-contract
//
// Anything else -> SchemaSetupError (setup error, distinct from a validation
// failure). Notably absent (and therefore rejected): patternProperties,
// anyOf, allOf, not, if/then/else, maximum, multipleOf, uniqueItems, ...
//
// Error-class mapping vs the oracle:
//   validate.py exit 2 (SetupError)  ->  throw SchemaSetupError
//   validate.py exit 1 (failures)    ->  { ok: false, errors: [...] }
//   validate.py exit 0               ->  { ok: true }
//
// Known, documented divergences from the Python oracle (all cosmetic or
// unreachable on the contract corpus — see the port notes at each site):
//   * `pattern` compiles with JS `RegExp` (unanchored `.test`, no `u` flag)
//     instead of Python `re.search`. On synthetic inputs the two dialects
//     differ where the string contains line terminators: Python `$` also
//     matches just before a single trailing "\n"; JS `.` and `$` treat
//     "\n" "\r" U+2028 U+2029 as line terminators where Python `.` excludes
//     only "\n". So a value like "rail:VBAT\n" or "rail:a\rb" passes
//     validate.py but is rejected here against records.schema.json's
//     "^(rail|bus|role):.+$". This is DELIBERATELY not emulated: the schema
//     author's own $comment on that property flags the Python acceptance as
//     a "shared-oracle blind spot" (ajv/ECMA engines reject it too), so the
//     stricter JS verdict is the intended contract reading, not a bug. No
//     ga019 golden or mutant exercises it (all 114 goldens valid, all 12
//     mutants invalid, in BOTH engines).
//   * Failure *message text* uses JSON.stringify where Python used repr()
//     (single vs double quotes, True vs true); pointers and pass/fail
//     verdicts are identical.
//   * `typeName` reports an integral JSON number as "integer" where Python
//     could distinguish a parsed float `1.0` ("number") — JS JSON has no
//     int/float distinction. Message text only; `type` MATCHING is
//     identical for values representable as finite doubles (Python accepts
//     `1.0` for "integer" via float.is_integer(), JS via Number.isInteger()).
//     One numeric edge lives at the caller's JSON.parse, not here: an integer
//     literal beyond ±(2^53) — or beyond double range, which JSON.parse maps
//     to Infinity — loses exactness/parses differently than Python's
//     arbitrary-precision `int`, so end-to-end file verdicts could diverge on
//     such a literal. No contract artifact carries integers of that scale.
//   * Like the oracle, there is NO $ref cycle detection: a self-referential
//     `$defs` cycle applied to one instance location would exhaust the
//     stack (Python: RecursionError). The eager load-time pass resolves
//     each ref one hop, so cyclic-but-resolvable schemas load, exactly as
//     in validate.py. The contract schemas have no cycles.
//   * `errors` are reported in JS own-property enumeration order (numeric-like
//     keys first, ascending) where Python preserves document order; the error
//     SET and the pass/fail verdict are identical, only array ORDER can differ
//     for objects with integer-like keys (none in the corpus).
//
// This module is self-contained by design (step 1.2): no sibling imports;
// pure functions, no I/O — callers hand in already-parsed JSON documents.

/** A parsed JSON value (what `JSON.parse` produces). */
export type Json =
  | null
  | boolean
  | number
  | string
  | Json[]
  | { [key: string]: Json };

/**
 * A problem with the schemas / invocation itself — the port of
 * validate.py's `SetupError` (exit 2). Distinct from a validation failure,
 * which is reported as `{ ok: false, errors }`.
 */
export class SchemaSetupError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'SchemaSetupError';
  }
}

/** One validation failure: a JSON-pointer into the instance + message. */
export interface ValidationError {
  /** Instance JSON pointer ('/' for the document root), tokens ~-escaped. */
  path: string;
  /** `[<keyword>] <detail>` — mirrors validate.py's per-failure line. */
  message: string;
}

export type ValidationResult =
  | { ok: true }
  | { ok: false; errors: ValidationError[] };

/**
 * A loaded, keyword-scanned, ref-checked schema set. Treat as opaque:
 * produce with `loadSchemaSet`, consume with `validate`.
 */
export interface SchemaSet {
  /** filename (e.g. 'l2.schema.json') -> parsed schema document. */
  readonly docs: ReadonlyMap<string, unknown>;
  /** kind (e.g. 'l2') -> filename of '<kind>.schema.json'. */
  readonly byKind: ReadonlyMap<string, string>;
}

// --------------------------------------------------------------------------
// Keyword universe (mirrors validate.py's frozensets)
// --------------------------------------------------------------------------

/** Keywords whose value is a single subschema. */
const SUBSCHEMA: ReadonlySet<string> = new Set(['items', 'additionalProperties']);
/** Keywords whose value is a list of subschemas. */
const SUBSCHEMA_LIST: ReadonlySet<string> = new Set(['oneOf', 'prefixItems']);
/** Keywords whose value is a map <name> -> subschema (names are NOT keywords). */
const SUBSCHEMA_MAP: ReadonlySet<string> = new Set(['properties', '$defs']);
/** Pure annotations / identifiers — no validation effect. */
const ANNOTATION: ReadonlySet<string> = new Set([
  '$schema', '$id', 'title', 'description', '$comment', 'x-wyred-contract',
]);
/** Leaf assertion keywords whose value is data, never a subschema. */
const LEAF_ASSERT: ReadonlySet<string> = new Set([
  'type', 'enum', 'const', 'required', 'minItems', 'maxItems', 'minimum', 'pattern',
]);

/** The complete whitelist: every keyword the validator understands. */
const WHITELIST: ReadonlySet<string> = new Set([
  ...SUBSCHEMA, ...SUBSCHEMA_LIST, ...SUBSCHEMA_MAP, ...ANNOTATION,
  ...LEAF_ASSERT, '$ref',
]);

// --------------------------------------------------------------------------
// Small helpers
// --------------------------------------------------------------------------

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function hasOwn(obj: object, key: string): boolean {
  // Own-property check, NOT `in`: mirrors Python dict membership so that a
  // property named e.g. "toString" is never satisfied by Object.prototype.
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/** Best-effort value rendering for messages (Python used repr()). */
function repr(v: unknown): string {
  const s = JSON.stringify(v);
  return s === undefined ? String(v) : s;
}

/** JSON-pointer token escaping (RFC 6901): ~ -> ~0, / -> ~1. */
function esc(token: string | number): string {
  return String(token).replace(/~/g, '~0').replace(/\//g, '~1');
}

// --------------------------------------------------------------------------
// JSON value helpers (draft-2020-12 equality + type semantics)
// --------------------------------------------------------------------------

/**
 * Draft-2020-12 instance equality (for enum/const). Booleans are distinct
 * from numbers; 1 == 1.0 (inherent in JS numbers); recurses through
 * arrays/objects with order-insensitive object-key comparison.
 */
function jsonEqual(a: unknown, b: unknown): boolean {
  if (typeof a === 'string' || typeof b === 'string') {
    return typeof a === 'string' && typeof b === 'string' && a === b;
  }
  if (typeof a === 'boolean' || typeof b === 'boolean') {
    return a === b;
  }
  if (a === null || b === null) {
    return a === null && b === null;
  }
  if (Array.isArray(a) && Array.isArray(b)) {
    return a.length === b.length && a.every((x, i) => jsonEqual(x, b[i]));
  }
  if (isPlainObject(a) && isPlainObject(b)) {
    const keysA = Object.keys(a);
    const keysB = Object.keys(b);
    return (
      keysA.length === keysB.length &&
      keysA.every((k) => hasOwn(b, k)) &&
      keysA.every((k) => jsonEqual(a[k], b[k]))
    );
  }
  if (typeof a === 'number' && typeof b === 'number') {
    return a === b;
  }
  return false; // mixed JSON types — unequal (Python fallback, unreachable)
}

function matchesType(inst: unknown, t: unknown): boolean {
  switch (t) {
    case 'integer':
      // Python: bool -> false; int -> true; float only if .is_integer().
      // JS JSON numbers carry no int/float distinction; Number.isInteger
      // accepts exactly the union of Python's two accepting branches.
      return typeof inst === 'number' && Number.isInteger(inst);
    case 'number':
      return typeof inst === 'number';
    case 'boolean':
      return typeof inst === 'boolean';
    case 'string':
      return typeof inst === 'string';
    case 'null':
      return inst === null;
    case 'array':
      return Array.isArray(inst);
    case 'object':
      return isPlainObject(inst);
    default:
      throw new SchemaSetupError(`unknown type name ${repr(t)} in schema`);
  }
}

/** Instance type name for messages (see divergence note in the header). */
function typeName(inst: unknown): string {
  if (typeof inst === 'boolean') return 'boolean';
  if (typeof inst === 'number') return Number.isInteger(inst) ? 'integer' : 'number';
  if (typeof inst === 'string') return 'string';
  if (inst === null) return 'null';
  if (Array.isArray(inst)) return 'array';
  if (isPlainObject(inst)) return 'object';
  return typeof inst; // non-JSON value — message text only
}

// --------------------------------------------------------------------------
// Fail-closed keyword scan (port of _scan_schema)
// --------------------------------------------------------------------------

interface RefSite {
  pointer: string;
  ref: unknown;
}

/**
 * Walk a schema-position value; throw SchemaSetupError on any
 * non-whitelisted keyword. Recurses only into genuine subschema positions
 * so that property names, $defs names, enum members, required entries and
 * const/x-wyred-contract data are never mistaken for keywords. Every $ref
 * value encountered is appended to `refs` so the caller can eagerly
 * validate ref STYLE and RESOLVABILITY at load time.
 */
function scanSchema(node: unknown, filename: string, pointer: string, refs: RefSite[]): void {
  if (typeof node === 'boolean') return;
  if (!isPlainObject(node)) {
    throw new SchemaSetupError(
      `${filename}: schema at ${pointer || '/'} is not an object or boolean`,
    );
  }
  for (const [key, val] of Object.entries(node)) {
    if (!WHITELIST.has(key)) {
      throw new SchemaSetupError(
        `${filename}: unsupported schema keyword ${repr(key)} at ` +
          `${pointer || '/'} (not in validator whitelist)`,
      );
    }
    if (key === '$ref') {
      refs.push({ pointer, ref: val });
    } else if (SUBSCHEMA.has(key)) {
      scanSchema(val, filename, `${pointer}/${key}`, refs);
    } else if (SUBSCHEMA_LIST.has(key)) {
      if (Array.isArray(val)) {
        val.forEach((sub, i) => scanSchema(sub, filename, `${pointer}/${key}/${i}`, refs));
      }
    } else if (SUBSCHEMA_MAP.has(key)) {
      if (isPlainObject(val)) {
        for (const [name, sub] of Object.entries(val)) {
          scanSchema(sub, filename, `${pointer}/${key}/${esc(name)}`, refs);
        }
      }
    }
    // LEAF_ASSERT, ANNOTATION -> value is data: no recurse.
  }
}

// --------------------------------------------------------------------------
// $ref resolution (port of SchemaSet.resolve_ref)
// --------------------------------------------------------------------------

function getDoc(ss: SchemaSet, file: string): unknown {
  if (!ss.docs.has(file)) {
    throw new SchemaSetupError(`schema file not found: ${file}`);
  }
  return ss.docs.get(file);
}

/**
 * Resolve a $ref to [target subschema, target doc filename]. Supports only
 * local "#/$defs/<name>..." and relative-file "<name>.json#/$defs/<name>...";
 * anything else is a SchemaSetupError (fail-closed on ref style too).
 */
function resolveRef(ss: SchemaSet, ref: unknown, curFile: string): [unknown, string] {
  if (typeof ref !== 'string' || !ref.includes('#')) {
    throw new SchemaSetupError(`unsupported $ref ${repr(ref)} (no '#' fragment)`);
  }
  const hash = ref.indexOf('#');
  const filepart = ref.slice(0, hash);
  const frag = ref.slice(hash + 1);
  let doc: unknown;
  let targetFile: string;
  if (filepart === '') {
    doc = getDoc(ss, curFile);
    targetFile = curFile;
  } else {
    // Mirrors validate.py's style gate: no scheme, no absolute path, no
    // path separator (os.sep === '/' where the oracle runs), no '..'.
    if (
      filepart.includes('://') ||
      filepart.startsWith('/') ||
      filepart.includes('/') ||
      filepart.split('/').includes('..')
    ) {
      throw new SchemaSetupError(
        `unsupported $ref ${repr(ref)} (only a bare relative filename is allowed before '#')`,
      );
    }
    targetFile = filepart; // schema set is a flat filename namespace
    doc = getDoc(ss, targetFile);
  }
  if (!frag.startsWith('/$defs/')) {
    throw new SchemaSetupError(
      `unsupported $ref fragment in ${repr(ref)} (only '#/$defs/...' is allowed)`,
    );
  }
  let node: unknown = doc;
  for (const rawToken of frag.split('/').slice(1)) {
    // RFC 6901 unescape, in the oracle's exact order: ~1 -> /, then ~0 -> ~.
    const token = rawToken.replace(/~1/g, '/').replace(/~0/g, '~');
    if (!isPlainObject(node) || !hasOwn(node, token)) {
      throw new SchemaSetupError(`$ref ${repr(ref)} does not resolve (missing ${repr(token)})`);
    }
    node = node[token];
  }
  return [node, targetFile];
}

// --------------------------------------------------------------------------
// Schema-set loading (port of SchemaSet.__init__)
// --------------------------------------------------------------------------

/**
 * Load a schema set from already-parsed documents keyed by filename (e.g.
 * 'l2.schema.json', 'common.defs.json'). Runs the fail-closed keyword scan
 * on EVERY file, indexes '<kind>.schema.json' files by kind, and eagerly
 * resolves EVERY $ref so a bad-style or unresolvable ref in a branch no
 * instance exercises throws now, naming the offender, rather than staying
 * latent until validation happens to reach it.
 *
 * @throws SchemaSetupError on any non-whitelisted keyword, ill-styled or
 *   unresolvable $ref, non-object schema position, or an empty file set.
 */
export function loadSchemaSet(files: Record<string, unknown>): SchemaSet {
  const names = Object.keys(files).sort(); // mirrors sorted(glob(...))
  if (names.length === 0) {
    throw new SchemaSetupError('no schema files in schema set');
  }
  const docs = new Map<string, unknown>();
  const byKind = new Map<string, string>();
  const allRefs: Array<RefSite & { file: string }> = [];
  for (const name of names) {
    const doc = files[name];
    const refs: RefSite[] = [];
    // Fail-closed keyword scan on EVERY schema file at load, so a rogue
    // keyword anywhere aborts before any instance is validated. The same
    // walk collects every $ref value for the eager check below.
    scanSchema(doc, name, '', refs);
    docs.set(name, doc);
    for (const r of refs) allRefs.push({ file: name, ...r });
    const suffix = '.schema.json';
    if (name.endsWith(suffix)) {
      byKind.set(name.slice(0, -suffix.length), name);
    }
  }
  const ss: SchemaSet = { docs, byKind };
  // Fail-closed $ref pass: reuses resolveRef so the eager and lazy checks
  // can never diverge in what ref styles they accept.
  for (const { file, pointer, ref } of allRefs) {
    try {
      resolveRef(ss, ref, file);
    } catch (e) {
      if (e instanceof SchemaSetupError) {
        throw new SchemaSetupError(
          `${file}: unresolvable/ill-styled $ref at ${pointer || '/'}: ${e.message}`,
        );
      }
      throw e;
    }
  }
  return ss;
}

// --------------------------------------------------------------------------
// Validation (port of _validate)
// --------------------------------------------------------------------------

interface Failure {
  pointer: string;
  keyword: string;
  message: string;
}

function fail(out: Failure[], pointer: string, keyword: string, message: string): void {
  out.push({ pointer, keyword, message });
}

/**
 * Compiled-pattern cache (Python's re module caches internally). Patterns
 * compile as plain JS RegExp — see the divergence note at the call site.
 */
const regexCache = new Map<string, RegExp>();

function patternSearch(pattern: string, s: string): boolean {
  let re = regexCache.get(pattern);
  if (re === undefined) {
    re = new RegExp(pattern); // unanchored .test === re.search semantics
    regexCache.set(pattern, re);
  }
  return re.test(s);
}

/**
 * Append Failure records for `instance` under `schema`. `curFile` is the
 * file the current schema lives in (for $ref resolution); `pointer` is the
 * instance JSON pointer. All keywords in one schema object apply
 * conjunctively.
 */
function validateNode(
  instance: unknown,
  schema: unknown,
  ss: SchemaSet,
  curFile: string,
  pointer: string,
  out: Failure[],
): void {
  if (schema === true) return;
  if (schema === false) {
    fail(out, pointer, 'schema', 'value is disallowed (false schema)');
    return;
  }
  if (!isPlainObject(schema)) {
    throw new SchemaSetupError(`schema at instance ${pointer || '/'} is not an object`);
  }

  for (const [key, val] of Object.entries(schema)) {
    if (ANNOTATION.has(key) || key === '$defs') continue;

    switch (key) {
      case 'type': {
        const types = Array.isArray(val) ? val : [val];
        if (!types.some((t) => matchesType(instance, t))) {
          fail(out, pointer, 'type',
            `${typeName(instance)} is not of type ${types.join(', ')}`);
        }
        break;
      }

      case 'enum': {
        if (!(val as unknown[]).some((e) => jsonEqual(instance, e))) {
          fail(out, pointer, 'enum', `${repr(instance)} is not one of ${repr(val)}`);
        }
        break;
      }

      case 'const': {
        if (!jsonEqual(instance, val)) {
          fail(out, pointer, 'const', `${repr(instance)} != ${repr(val)}`);
        }
        break;
      }

      case 'required': {
        if (isPlainObject(instance)) {
          for (const name of val as string[]) {
            if (!hasOwn(instance, name)) {
              fail(out, pointer, 'required', `${repr(name)} is a required property`);
            }
          }
        }
        break;
      }

      case 'properties': {
        if (isPlainObject(instance) && isPlainObject(val)) {
          for (const [name, subschema] of Object.entries(val)) {
            if (hasOwn(instance, name)) {
              validateNode(instance[name], subschema, ss, curFile,
                `${pointer}/${esc(name)}`, out);
            }
          }
        }
        break;
      }

      case 'additionalProperties': {
        if (isPlainObject(instance)) {
          const props = schema['properties'];
          const declared = new Set(isPlainObject(props) ? Object.keys(props) : []);
          for (const name of Object.keys(instance)) {
            if (declared.has(name)) continue;
            if (val === false) {
              fail(out, pointer, 'additionalProperties',
                `additional property ${repr(name)} is not allowed`);
            } else {
              validateNode(instance[name], val, ss, curFile,
                `${pointer}/${esc(name)}`, out);
            }
          }
        }
        break;
      }

      case 'items': {
        if (Array.isArray(instance)) {
          const prefix = schema['prefixItems'];
          const start = Array.isArray(prefix) ? prefix.length : 0;
          for (let i = start; i < instance.length; i++) {
            validateNode(instance[i], val, ss, curFile, `${pointer}/${i}`, out);
          }
        }
        break;
      }

      case 'prefixItems': {
        if (Array.isArray(instance)) {
          (val as unknown[]).forEach((subschema, i) => {
            if (i < instance.length) {
              validateNode(instance[i], subschema, ss, curFile, `${pointer}/${i}`, out);
            }
          });
        }
        break;
      }

      case 'minItems': {
        if (Array.isArray(instance) && instance.length < (val as number)) {
          fail(out, pointer, 'minItems',
            `array length ${instance.length} < minItems ${val}`);
        }
        break;
      }

      case 'maxItems': {
        if (Array.isArray(instance) && instance.length > (val as number)) {
          fail(out, pointer, 'maxItems',
            `array length ${instance.length} > maxItems ${val}`);
        }
        break;
      }

      case 'minimum': {
        if (typeof instance === 'number' && instance < (val as number)) {
          fail(out, pointer, 'minimum', `${instance} < minimum ${val}`);
        }
        break;
      }

      case 'pattern': {
        // DIVERGENCE (documented): Python `re.search` vs JS `RegExp.test`.
        // Unanchored search semantics match; dialects differ at the edges
        // (Python `$` also matches before a final '\n'; named groups,
        // some escapes). The contract's sole pattern
        // '^(rail|bus|role):.+$' behaves identically in both.
        if (typeof instance === 'string' && !patternSearch(val as string, instance)) {
          fail(out, pointer, 'pattern', `${repr(instance)} does not match /${val}/`);
        }
        break;
      }

      case 'oneOf': {
        let matched = 0;
        const branches = val as unknown[];
        for (const branch of branches) {
          const branchFail: Failure[] = [];
          validateNode(instance, branch, ss, curFile, pointer, branchFail);
          if (branchFail.length === 0) matched += 1;
        }
        if (matched !== 1) {
          fail(out, pointer, 'oneOf',
            `${matched} of ${branches.length} subschemas matched, expected exactly 1`);
        }
        break;
      }

      case '$ref': {
        const [target, targetFile] = resolveRef(ss, val, curFile);
        validateNode(instance, target, ss, targetFile, pointer, out);
        break;
      }

      default:
        // unreachable: the fail-closed scan already rejected unknown keywords
        throw new SchemaSetupError(`validator reached unhandled keyword ${repr(key)}`);
    }
  }
}

// --------------------------------------------------------------------------
// Public API
// --------------------------------------------------------------------------

/**
 * Validate one already-parsed artifact document against the schema for
 * `kind` (mapped to '<kind>.schema.json' in the set). Pure — no I/O.
 *
 * @throws SchemaSetupError if the set has no schema for `kind` (mirrors
 *   validate.py's exit-2, distinct from a validation failure).
 */
export function validate(schemaSet: SchemaSet, kind: string, doc: unknown): ValidationResult {
  const schemaFile = schemaSet.byKind.get(kind);
  if (schemaFile === undefined) {
    throw new SchemaSetupError(
      `no schema for kind ${repr(kind)} (expected ${kind}.schema.json in the schema set)`,
    );
  }
  const failures: Failure[] = [];
  validateNode(doc, schemaSet.docs.get(schemaFile), schemaSet, schemaFile, '', failures);
  if (failures.length === 0) return { ok: true };
  return {
    ok: false,
    errors: failures.map((f) => ({
      path: f.pointer || '/',
      message: `[${f.keyword}] ${f.message}`,
    })),
  };
}

/**
 * Derive the artifact kind from a '<name>.<kind>.json' filename (port of
 * validate.py's _kind_of). Accepts a bare filename or a '/'-separated path.
 *
 * @throws SchemaSetupError when the filename does not follow the convention.
 */
export function kindFromFilename(path: string): string {
  const base = path.split('/').pop() ?? path;
  const parts = base.split('.');
  if (parts.length < 3 || parts[parts.length - 1] !== 'json') {
    throw new SchemaSetupError(
      `cannot derive artifact kind from filename ${repr(path)} (expected <name>.<kind>.json)`,
    );
  }
  return parts[parts.length - 2];
}
