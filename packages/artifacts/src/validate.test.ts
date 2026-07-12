// Oracle tests for the validate.py port (GrythWyredUiDesignPlan step 1.2):
// file-for-file agreement with wyred-contract's own validator over the real
// corpus — every ga019 golden valid, every committed mutant fixture invalid,
// and the fail-closed setup semantics (whitelist + $ref styles) intact.
//
// The corpus is read from the sibling wyred-contract checkout; directories
// are ITERATED, never hardcoded counts (the goldens tree grows).

import { describe, it, expect } from 'vitest';
import { readdirSync, readFileSync } from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  loadSchemaSet,
  validate,
  kindFromFilename,
  SchemaSetupError,
  type SchemaSet,
} from './validate';

const here = path.dirname(fileURLToPath(import.meta.url));
// packages/artifacts/src -> wyred-ui -> wyred-wz -> wyred-contract
const contractRoot = path.resolve(here, '../../../..', 'wyred-contract');
const schemasDir = path.join(contractRoot, 'schemas');
const goldensDir = path.join(contractRoot, 'goldens', 'ga019');
const fixturesDir = path.join(contractRoot, 'tests', 'fixtures');

function readJson(file: string): unknown {
  return JSON.parse(readFileSync(file, 'utf8'));
}

function jsonFilesIn(dir: string): string[] {
  return readdirSync(dir)
    .filter((n) => n.endsWith('.json'))
    .sort();
}

function loadContractSchemas(): Record<string, unknown> {
  const files: Record<string, unknown> = {};
  for (const name of jsonFilesIn(schemasDir)) {
    files[name] = readJson(path.join(schemasDir, name));
  }
  return files;
}

const schemaFiles = loadContractSchemas();
const schemaSet: SchemaSet = loadSchemaSet(schemaFiles);

describe('loadSchemaSet over the real contract schemas', () => {
  it('loads and indexes every <kind>.schema.json', () => {
    const kindSchemas = Object.keys(schemaFiles).filter((n) => n.endsWith('.schema.json'));
    expect(kindSchemas.length).toBeGreaterThan(0);
    for (const name of kindSchemas) {
      const kind = name.slice(0, -'.schema.json'.length);
      expect(schemaSet.byKind.get(kind)).toBe(name);
    }
    // common.defs.json is loaded (for cross-file $refs) but is not a kind.
    expect(schemaSet.docs.has('common.defs.json')).toBe(true);
    expect(schemaSet.byKind.has('common.defs')).toBe(false);
  });
});

describe('goldens: every ga019 artifact validates ok (oracle: 114/114 valid)', () => {
  const goldenFiles = jsonFilesIn(goldensDir);

  it('finds golden artifacts to iterate', () => {
    expect(goldenFiles.length).toBeGreaterThan(0);
  });

  for (const name of goldenFiles) {
    it(`${name} -> ok`, () => {
      const kind = kindFromFilename(name);
      const res = validate(schemaSet, kind, readJson(path.join(goldensDir, name)));
      expect(res, `expected ok:true, got ${JSON.stringify(res)}`).toEqual({ ok: true });
    });
  }
});

describe('mutants: every tests/fixtures mut_*.json validates as invalid', () => {
  const mutantFiles = readdirSync(fixturesDir)
    .filter((n) => n.startsWith('mut_') && n.endsWith('.json'))
    .sort();

  // The oracle pins each mutant to the EXACT (JSON pointer, keyword) its FAIL
  // line must carry (wyred-contract/tests/run_schema_tests.py EXPECT). Ported
  // verbatim so a port that rejects a mutant at the WRONG location or via the
  // WRONG keyword fails here, not just "some error somewhere". Messages are
  // '[keyword] detail', so the keyword is the leading bracket token.
  const EXPECT: Record<string, [pointer: string, keyword: string]> = {
    'mut_l1_drop_required.l1.json': ['/', 'required'],
    'mut_l2_bad_enum.l2.json': ['/components/0/terminals/0/role', 'enum'],
    'mut_l2_extra_key.l2.json': ['/', 'additionalProperties'],
    'mut_bom_type.bom.json': ['/component_total', 'type'],
    'mut_l2_three_element_node.l2.json': ['/nets/0/nodes/0', 'maxItems'],
    'mut_l1_layer_const.l1.json': ['/layer', 'const'],
    'mut_bom_f10_authored_derived.bom.json': ['/line_items/3', 'oneOf'],
    'mut_bom_f10_generated_no_derived.bom.json': ['/line_items/0', 'oneOf'],
    'mut_pinmap_f11_both_provenance.pinmap.json': ['/components/0', 'oneOf'],
    'mut_alloc_f11_wiring_net_null.alloc.json': ['/wiring/0/net', 'type'],
    'mut_connlock_f12_third_code.connlock.json': ['/tamper_net_codes/1', 'enum'],
    'mut_lifecycle_f12_sentinel.lifecycle.json': ['/tamper_locked_edit_codes/1', 'enum'],
  };

  it('finds mutant fixtures to iterate', () => {
    expect(mutantFiles.length).toBeGreaterThan(0);
  });

  it('the oracle EXPECT map covers every mutant fixture on disk (no drift)', () => {
    expect([...mutantFiles].sort()).toEqual(Object.keys(EXPECT).sort());
  });

  for (const name of mutantFiles) {
    it(`${name} -> invalid`, () => {
      const kind = kindFromFilename(name); // <name>.<kind>.json
      const res = validate(schemaSet, kind, readJson(path.join(fixturesDir, name)));
      expect(res.ok, `expected ok:false for mutant ${name}`).toBe(false);
      if (!res.ok) {
        expect(res.errors.length).toBeGreaterThan(0);
        for (const err of res.errors) {
          expect(typeof err.path).toBe('string');
          expect(err.path.startsWith('/')).toBe(true); // '/' for root
          expect(typeof err.message).toBe('string');
          expect(err.message.length).toBeGreaterThan(0);
        }
        // Assert the oracle's exact (pointer, keyword) is among the errors —
        // a wrong-location or wrong-keyword rejection would slip past ok:false.
        const [pointer, keyword] = EXPECT[name];
        const hit = res.errors.some(
          (e) => e.path === pointer && e.message.startsWith(`[${keyword}]`),
        );
        expect(
          hit,
          `mutant ${name}: expected an error at ${pointer} via [${keyword}]; got ${JSON.stringify(res.errors)}`,
        ).toBe(true);
      }
    });
  }
});

describe('fail-closed setup semantics (validate.py exit-2 mirror)', () => {
  it('throws SchemaSetupError on a non-whitelisted keyword (anyOf)', () => {
    const bad = {
      'bad.schema.json': { type: 'object', anyOf: [{ type: 'string' }] },
    };
    expect(() => loadSchemaSet(bad)).toThrow(SchemaSetupError);
    expect(() => loadSchemaSet(bad)).toThrow(/anyOf/);
  });

  it('throws on a non-whitelisted keyword nested in a subschema position', () => {
    const bad = {
      'bad.schema.json': {
        type: 'object',
        properties: { a: { items: { patternProperties: {} } } },
      },
    };
    expect(() => loadSchemaSet(bad)).toThrow(/patternProperties/);
  });

  it('does NOT mistake property names / enum members / const data for keywords', () => {
    const fine = {
      'fine.schema.json': {
        type: 'object',
        properties: { anyOf: { type: 'string' } }, // property NAMED anyOf
        required: ['anyOf'],
        additionalProperties: { enum: ['allOf', 'not'], const: 'allOf' },
      },
    };
    expect(() => loadSchemaSet(fine)).not.toThrow();
  });

  it('eagerly rejects an unresolvable $ref at load time (unexercised branch)', () => {
    const bad = {
      'bad.schema.json': {
        type: 'object',
        properties: { never_used: { $ref: '#/$defs/missing' } },
        $defs: {},
      },
    };
    expect(() => loadSchemaSet(bad)).toThrow(SchemaSetupError);
    expect(() => loadSchemaSet(bad)).toThrow(/unresolvable\/ill-styled \$ref/);
  });

  it('rejects ill-styled $refs (absolute, URL, pathed, non-$defs fragment, no fragment)', () => {
    const cases = [
      '/abs/file.json#/$defs/x',
      'https://example.com/s.json#/$defs/x',
      'sub/dir.json#/$defs/x',
      '#/definitions/x',
      'common.defs.json',
    ];
    for (const ref of cases) {
      const bad = { 'bad.schema.json': { $ref: ref }, 'common.defs.json': { $defs: { x: true } } };
      expect(() => loadSchemaSet(bad), `ref ${ref} should be rejected`).toThrow(SchemaSetupError);
    }
  });

  it('throws SchemaSetupError for an unknown kind', () => {
    expect(() => validate(schemaSet, 'nope', {})).toThrow(SchemaSetupError);
  });

  it('throws on an empty schema set', () => {
    expect(() => loadSchemaSet({})).toThrow(SchemaSetupError);
  });
});

describe('keyword semantics spot-checks against validate.py behavior', () => {
  const miniSet = () =>
    loadSchemaSet({
      'mini.schema.json': {
        type: 'object',
        properties: {
          n: { type: 'integer' },
          num: { type: 'number' },
          tag: { pattern: '^(rail|bus|role):.+$' },
          arr: {
            type: 'array',
            prefixItems: [{ type: 'string' }, { type: 'integer' }],
            items: { type: 'boolean' },
            minItems: 1,
            maxItems: 4,
          },
          pick: {
            oneOf: [
              { type: 'object', required: ['a'], properties: { a: { type: 'string' } } },
              { type: 'object', required: ['b'], properties: { b: { type: 'string' } } },
            ],
          },
          shared: { $ref: 'defs.defs.json#/$defs/positive' },
          local: { $ref: '#/$defs/two' },
        },
        additionalProperties: false,
        $defs: { two: { const: 2 } },
      },
      'defs.defs.json': { $defs: { positive: { type: 'number', minimum: 0 } } },
    });

  const check = (doc: unknown) => validate(miniSet(), 'mini', doc);

  it('type integer: accepts integral numbers, rejects fractions and booleans', () => {
    expect(check({ n: 3 }).ok).toBe(true);
    expect(check({ n: 3.0 }).ok).toBe(true); // Python float.is_integer() parity
    expect(check({ n: 3.5 }).ok).toBe(false);
    expect(check({ n: true }).ok).toBe(false); // bool is not integer
    expect(check({ num: true }).ok).toBe(false); // bool is not number
    expect(check({ num: 3.5 }).ok).toBe(true);
  });

  it('additionalProperties:false rejects undeclared keys and reports the path', () => {
    const res = check({ n: 1, rogue: 1 });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors[0].path).toBe('/');
      expect(res.errors[0].message).toContain('additionalProperties');
      expect(res.errors[0].message).toContain('rogue');
    }
  });

  it('prefixItems/items interplay: items applies only past the prefix', () => {
    expect(check({ arr: ['s', 2, true, false] }).ok).toBe(true);
    expect(check({ arr: ['s', 2, 'not-bool'] }).ok).toBe(false);
    expect(check({ arr: [] }).ok).toBe(false); // minItems 1
    expect(check({ arr: ['s', 2, true, false, true] }).ok).toBe(false); // maxItems 4
  });

  it('oneOf requires exactly one branch to match', () => {
    expect(check({ pick: { a: 'x' } }).ok).toBe(true);
    expect(check({ pick: { a: 'x', b: 'y' } }).ok).toBe(false); // matches both
    expect(check({ pick: {} }).ok).toBe(false); // matches none
  });

  it('resolves both supported $ref styles during validation', () => {
    expect(check({ shared: 1 }).ok).toBe(true);
    expect(check({ shared: -1 }).ok).toBe(false); // minimum via cross-file ref
    expect(check({ local: 2 }).ok).toBe(true);
    expect(check({ local: 3 }).ok).toBe(false); // const via local ref
  });

  it('pattern uses unanchored search semantics like re.search', () => {
    expect(check({ tag: 'rail:3v3' }).ok).toBe(true);
    expect(check({ tag: 'net:3v3' }).ok).toBe(false);
  });

  it('reports nested error paths as JSON pointers', () => {
    const res = check({ arr: ['s', 'not-int'] });
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.errors.map((e) => e.path)).toContain('/arr/1');
    }
  });
});

describe('kindFromFilename', () => {
  it('derives <kind> from <name>.<kind>.json, with or without a path', () => {
    expect(kindFromFilename('intent_01_sensor_node.l2.json')).toBe('l2');
    expect(kindFromFilename('some/dir/mut_bom_type.bom.json')).toBe('bom');
  });

  it('throws SchemaSetupError on malformed names', () => {
    expect(() => kindFromFilename('plain.json')).toThrow(SchemaSetupError);
    expect(() => kindFromFilename('notjson.l2.txt')).toThrow(SchemaSetupError);
  });
});
