# CLAUDE.md — packages/zod-mongo

> Agent context for `@code-lovers/mongo`. Assumes the root `CLAUDE.md` has already been read.

## Package overview

Declarative, immutable, type-safe MongoDB repository layer. Zero throws, dual ESM/CJS output,
pluggable ID strategies.

Public surface: `defineCollection` + `createRepository` + `Result` + `DbError` +
`index`/`uniqueIndex`/`desc`/`syncIndexes`/`generateIndexMigration` + `Repository.session()`
(ClientSession threading).

Peer dependencies: `mongodb ^5 || ^6 || ^7`, `zod >=3 <5`. Runtime dependency: `radashi ^12.8.1`
(first version tested that has every helper used here).

## Source map

```
src/
  index.ts          — re-exports only; no logic here
  collection.ts     — defineCollection(), CollectionDef<Schema, Id>, internal Doc<Schema, Id>
  repository.ts     — Repository<Definition> interface
  relations.ts      — defineRelations() and the types of relations and `with`
  related-repository.ts — createRepositories(); repositories that accept `with`
  missing-indexes.ts    — missingIndexes(): relations whose `to` has no declared index
  relation-filters.ts   — turns `some` and `none` inside `where` into $in and $nin with ids
  relation-loading.ts   — loads the relations of `with`, by $lookup or by a second query
  field-changes.ts — increment(), append(), remove(), unset(), Patch; turns a patch into operators
  variant.ts       — limits a repository to one variant: every filter goes through it
  schema-fields.ts — the only module that reads inside a schema: its variants, fields and defaults
  mongo-repository.ts — createRepository()
  result.ts         — Result<T, E>, Ok, Err, ok(), err(), isOk(), isErr()
  errors.ts         — DbError, DbErrorKind, toDbError(), ConfigurationError
  id.ts             — IdStrategy, InferIdType<T>, generateId()
  indexes.ts        — index(), uniqueIndex(), desc(), IndexFields<T>, syncIndexes(), generateIndexMigration()
  validation.ts     — ensure*/validate* boundary guards for defineCollection() and createRepository()
  run-safe.ts       — runSafe() internal utility; wraps driver promises as Result<T>
  query.ts          — Where, Sort, FindQuery types and the find()/findOne() query guards
  compat/
    zod.ts          — ZodCompat structural type, Infer<T>, InferInput<T>
    driver.ts       — findOneAndModify() shim for MongoDB v5/v6/v7/v8 API differences
tests/
  unit/             — Vitest unit tests, no Docker
  integration/      — Vitest + @testcontainers/mongodb (requires Docker)
  types/            — type-level inference tests
```

## Development commands

```bash
pnpm nx test zod-mongo               # unit + type tests (Vitest, no Docker)
pnpm nx test:integration zod-mongo   # integration tests (requires Docker)
pnpm nx typecheck zod-mongo          # tsc --build --emitDeclarationOnly
pnpm nx lint zod-mongo               # ESLint
pnpm nx build zod-mongo              # tsdown → packages/zod-mongo/dist (CJS + ESM)
```

Run a single test file:

```bash
cd packages/zod-mongo && pnpm vitest run tests/unit/collection.spec.ts
```

## Architecture invariants

### defineCollection

`defineCollection()` returns an `Object.freeze()`-d `CollectionDef`. Both the object and the
`indexes` array are frozen. Do not mutate. `$inferSelect` and `$inferInsert` are type-only fields
that `Repository<Definition>` reads its types from — they are never set at runtime.

`indexes` is a callback. Its argument is a Proxy that records the field path; only a private symbol
reads that path back, so document fields may have any name.

### Boundary validation

`defineCollection()` and `createRepository()` run `ensure*` guards from `validation.ts` first,
before using any argument. They throw `ConfigurationError` (a synchronous throw, not a `Result`) for
a malformed `name`, `schema`, `id`, `indexes` entry, collection definition, or database — naming the
argument and the fix, instead of a deep `TypeError` from inside a closure or silent acceptance of a
wrong shape. `validateZodCompat` checks only `.parse` — never `_output` (see Gotchas).

### createRepository

Returns a plain object literal — not a class, not an instance. Every method is a closure over the
MongoDB collection handle. Do not add `this` references.

Accepts an internal third param `{ session?: ClientSession }` (defaults to `{}`). This param is NOT
in the public `Repository<Definition>` type and is never re-exported. Use `repo.session(s)` to get a
new repository view that threads `s` into every driver call — the base repo is unaffected.

### Queries

`find` and `findOne` accept only the keys `where`, `sort`, `limit`, `skip` and `options`. An unknown
key returns a `validation` error: a bare filter from an untyped caller would otherwise read as a
query without `where` and match every document. `Where<T>` is the driver's `Filter<T>` without its
catch-all index signature, so misspelled fields do not compile.

### Result type

All repository operations return `Promise<Result<T>>` where
`Result<T, E = DbError> = Ok<T> | Err<E>`. They never throw. Use `ok()` / `err()` constructors.
Discriminate with `.ok` boolean or `isOk()` / `isErr()` helpers.

The internal `runSafe()` helper in `run-safe.ts` wraps driver promises via radashi `tryit`. This is
intentionally private — do not export it.

### toDbError

Maps any throwable to `DbError`. ZodError → `kind: 'validation'`, `NotFoundError` →
`kind: 'not-found'`, MongoDB duplicate-key (code 11000) → `kind: 'duplicate-key'`,
`MongoNetworkError` / `MongoServerSelectionError` (driver network and server-selection failures) →
`kind: 'connection'`, other Error → `kind: 'unknown'`. Uses radashi `isError` and `getErrorMessage`.

`MongoNetworkError` (extends `MongoError`) and `MongoServerSelectionError` (extends
`MongoSystemError` → `MongoError`) sit on separate branches of the hierarchy — neither extends the
other — so both need an explicit `instanceof` check. `MongoNetworkTimeoutError` extends
`MongoNetworkError`, so it's covered without a separate branch. Verified identical across mongodb
v5/v6/v7/v8 (the peer range this package supports).

### ID strategies

`IdStrategy = 'objectid' | 'uuid' | 'string' | ZodCompat`

- `'objectid'` — `generateId` creates a new `ObjectId`; `_id` typed as `ObjectId`
- `'uuid'` — `generateId` creates `randomUUID()`; `_id` typed as `string`
- `'string'` — caller must embed `_id` in the data payload; auto-generation skipped
- `ZodCompat` schema — custom type, caller-supplied `_id`

`InferIdType<T>` flows through `CollectionDef` → `Doc<Schema, Id>` → `Repository` method signatures
end-to-end.

### MongoDB driver compat shim

`src/compat/driver.ts` exports `findOneAndModify()`. It handles the v5/v6/v7/v8 API difference:

- v5: `findOneAndUpdate`/`findOneAndDelete` return `ModifyResult<T>` (`{ value: WithId<T> | null }`)
- v6/v7/v8: return `WithId<T> | null` directly

`MONGO_MAJOR` is detected once at module load via `require('mongodb/package.json')`. It **cannot be
mocked in Vitest ESM**. Tests for this shim must test observable contract (what the function
returns), not which internal branch executed. Do not attempt to inject `MONGO_MAJOR`.

### Zod compat

`ZodCompat = { readonly _output: unknown; parse(data: unknown): unknown }` — structural, not
nominal. Works with Zod 3 and Zod 4 without importing from either. `Infer<T extends ZodCompat>`
extracts `T['_output']`.

`ZodCompat` does not expose `.partial()` nor the definition of a schema. `parseValues` in
`field-changes.ts` looks for `partial()` at runtime, and `schema-fields.ts` reads the definition.
When it cannot tell what a schema does, an update must be refused or must remove nothing: guessing
loses stored data.

## Code standards

### Imports

- `moduleResolution: nodenext` — all relative imports in `src/` use `.js` extension, even for `.ts`
  source files.
- Zod: always `import * as z from 'zod'`, never `import { z } from 'zod'`.

### Naming

- Interfaces: plain noun — `Repository`, `CollectionDef`, not `IRepository`, `ICollectionDef`
- Implementations with a technology identity: `MongoRepository` (not `RepositoryImpl`)
- Generic params: no `T` prefix — `Schema`, `Id`, not `TSchema`, `TId`. Single letter `T` is
  acceptable only for truly unconstrained params.

### ensure* / validate* contract

| Prefix      | Behaviour              | Return                        | Throws            |
| ----------- | ---------------------- | ----------------------------- | ----------------- |
| `ensure*`   | Guarantees a condition | `T`                           | appropriate error |
| `validate*` | Checks silently        | `value is T` (type predicate) | never             |

Do not mix.

### radashi usage

| Need                  | Use                  |
| --------------------- | -------------------- |
| Null/undefined check  | `isNullish(x)`       |
| Error check           | `isError(x)`         |
| Extract error message | `getErrorMessage(x)` |
| Empty collection      | `isEmpty(x)`         |
| Strip undefined keys  | `shake(obj)`         |
| Wrap throwing async   | `tryit(fn)`          |

Do NOT use `toResult`, `isResult`, `isResultOk`, or `isResultErr` from radashi — radashi's `Result`
is a `[error, value]` tuple, incompatible with the `{ ok, value/error }` object type used here.

### Comments

Only non-obvious WHY. Prefix internal constraint notes with `ponytail:` (existing convention in the
codebase). Never comment what the code does.

## Testing

### Test structure

Every test suite must define a `setup()` function that wires dependencies and returns SUT +
collaborators. For unit tests this is typically:

```ts
const setup = () => {
  const collection = defineCollection('users', { schema });
  return { collection };
};
```

Use fakes over mocks for repositories — Map-based classes implementing the real `Repository`
interface. Verify observable state, not method calls.

### Unit tests (no Docker)

Location: `tests/unit/`. Import directly from `../../src/*.js`.

`pnpm nx test zod-mongo` picks these up via the `include` glob in `vitest.config.mts`.

### Integration tests (requires Docker)

Location: `tests/integration/`. Use `@testcontainers/mongodb`. The container is started in
`beforeAll` with a 90s timeout; the hook timeout in `vitest.config.mts` is set to match.

```ts
beforeAll(async () => {
  container = await new MongoDBContainer('mongo:7').start();
  // ...
}, 90_000);
```

Integration tests are included in the same `pnpm nx test zod-mongo` run (same glob). The
`test:integration` target is the separate dedicated target if you need to run them in isolation.

### Type tests

Location: `tests/types/inference.spec.ts`. These test compile-time inference by asserting on
`typeof` and `ReturnType`. They run with the same command.

### Driver compat tests

`tests/unit/driver-compat.spec.ts` must test what `findOneAndModify` returns, not which internal
path ran. Do not mock `MONGO_MAJOR` — it is ESM-loaded at module init and cannot be intercepted in
Vitest.

## Build output

tsdown (rolldown) produces dual-format output to `packages/zod-mongo/dist/`:

- `index.cjs` — CommonJS
- `index.mjs` — ESM
- `index.d.cts` / `index.d.mts` — declarations per format

`mongodb`, `zod`, and `radashi` are all external — nothing is bundled. `radashi` is a runtime
dependency consumers install transitively; `mongodb` and `zod` are peers.

Releases update the package root's own `package.json` (`manifestRootsToUpdate: ["{projectRoot}"]` in
`project.json`); publishing runs from the package directory, not from `dist/`.

## Gotchas

- `Doc<Schema, Id>` adds `_id: InferIdType<Id>` to `Infer<Schema>`. For `'string'` and custom
  `ZodCompat` strategies, the caller is responsible for including `_id` in the schema and the input
  data; `buildDoc` does not generate one. If `_id` is absent, `resolveId` returns a
  `validation`-kind `DbError` (`MissingIdError`) instead of silently writing without one — a schema
  that names its identity field something other than `_id` (e.g. `id`) is caught this way rather
  than letting MongoDB auto-generate a disconnected `ObjectId`.
- `shake()` from radashi strips only `undefined` keys from the patch before `$set`. An explicit
  `null` reaches `$set` and clears the stored field (pinned by the "explicit null field" tests).
- `aggregate()` takes an `outputSchema: Out` parameter and parses every output document through it.
  The schema does not have to match the collection's own schema.
- `syncIndexes` is a no-op when `collection.indexes` is empty (guarded by `isEmpty` from radashi).
- `generateIndexMigration` returns a migrate-mongo-compatible JS module string — it does not execute
  anything against a real database.
- `ZodCompat`'s `_output` field is a TypeScript-only phantom marker (declared for inference, never
  assigned). A real Zod schema instance does not carry it at runtime — verified with `z.object({})`,
  which has `.parse` but no own or inherited `_output` property. Any runtime check for schema
  compatibility (`validateZodCompat` in `validation.ts`) must check `.parse`, never `_output`, or it
  rejects every real schema.
