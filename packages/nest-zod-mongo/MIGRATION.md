# Migrating from `@wenu/nest-mongo` 0.5 to `@code-lovers/nest-mongo`

> **New name.** The package moved from `@wenu/nest-mongo` to `@code-lovers/nest-mongo`.
> `@wenu/nest-mongo` stays on npm at its last version and receives no new features, so nothing
> breaks until you decide to migrate.

All the breaking changes came in 0.6.0, with no compatibility layer. Go straight to the latest
version: [what changed after 0.6](#after-06) is short. It requires `mongodb` 5.9 or later. Stored
documents do not change.

## Automated migration

Optional. The package includes [ast-grep](https://ast-grep.github.io) rules for the mechanical
changes, and a prompt for your coding agent for the rest. Start without uncommitted changes, and
install the new version as in step 1.

```bash
# Preview: prints the changes and writes nothing
npx --package @ast-grep/cli@0.51.4 ast-grep scan -r node_modules/@code-lovers/nest-mongo/migrations/0.6.0/rules.yml src
npx --package @ast-grep/cli@0.51.4 ast-grep scan -r node_modules/@code-lovers/mongo/migrations/0.5.0/rules.yml src

# Apply. Run it twice, because some changes depend on others, and then your formatter
npx --package @ast-grep/cli@0.51.4 ast-grep scan -U -r node_modules/@code-lovers/nest-mongo/migrations/0.6.0/rules.yml src
npx --package @ast-grep/cli@0.51.4 ast-grep scan -U -r node_modules/@code-lovers/mongo/migrations/0.5.0/rules.yml src
```

Then ask your agent, with your own permissions and model:

```text
Read node_modules/@code-lovers/nest-mongo/migrations/0.6.0/prompt.md and follow it.
```

The rules only change `.ts`, `.mts` and `.cts` files. Review the result as you would review any
other change.

## Steps

### 1. Switch both packages

```bash
npm uninstall @wenu/nest-mongo @wenu/mongo
npm install @code-lovers/nest-mongo@latest @code-lovers/mongo@latest
```

Replace the `@wenu/` scope with `@code-lovers/` in every import.

### 2. Migrate the collections and queries

Follow the
[`@code-lovers/mongo` guide](https://github.com/johnnyhuirilef/toolkit/blob/main/packages/zod-mongo/MIGRATION.md).
`@code-lovers/nest-mongo` re-exports `defineCollection`, `index`, `uniqueIndex` and `desc`.

### 3. Change the health check import

```typescript
// Before
import { MongoHealthIndicator, MongoHealthModule } from '@wenu/nest-mongo';
```

```typescript
// After
import { MongoHealthIndicator, MongoHealthModule } from '@code-lovers/nest-mongo/health';
```

`@nestjs/terminus` is needed only by this entry point.

### 4. Review every transaction

**This change does not always produce a compile error.** Before 0.6.0, a callback that returned
`err` still committed its writes. Now it rolls them back.

```typescript
// Before: the result was wrapped twice
const result = await transactions.run(async (session) => orders.session(session).insert(order));
if (result.ok && result.value.ok) use(result.value.value);
```

```typescript
// After
const result = await transactions.run(async (session) => orders.session(session).insert(order));
if (result.ok) use(result.value);
```

- Return a `Result` from the callback: `ok(value)`, `err(reason)` or a repository result.
- `run` returns that same result, or `err(DbError)` when the callback throws or the commit fails.
- The driver may run the callback again after a transient error. Keep other side effects, such as
  emails, outside it.

### 5. Check the connection changes

See the table below if you register more than one connection, use `forRootAsync`, or resolve
injection tokens by hand.

## All changes

0.6.0 makes multi-connection registration correct by construction: every `forRoot`/`forRootAsync`
registration now owns and closes its own connection independently.

| Change                                  | Before                                                                                                            | After                                                                                                                              | What to do                                                                                                                                                                  |
| --------------------------------------- | ----------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `connectionName` type                   | `string \| symbol`                                                                                                | `string`                                                                                                                           | Replace any symbol connection names with strings.                                                                                                                           |
| Default connection constant             | `DEFAULT_CONNECTION` (symbol)                                                                                     | `DEFAULT_CONNECTION_NAME` (`'default'`, a string)                                                                                  | Import `DEFAULT_CONNECTION_NAME` instead; `DEFAULT_CONNECTION` is no longer exported.                                                                                       |
| Token string values                     | Ad hoc per-helper formats (e.g. `getConnectionToken(name)` returned the raw `name`)                               | One rule for all helpers: `@code-lovers/nest-mongo/{kind}/{name}[/{collection}]`                                                   | Always resolve tokens via `getConnectionToken`/`getClientWrapperToken`/`getRepositoryToken` or the `@Inject*` decorators — never a literal string or a cached token value.  |
| `MongoModule` scope                     | `MongoModule` itself was `@Global()`                                                                              | `MongoModule` is a plain (non-global) facade; each registration imports its own `@Global()` core module internally                 | No action if you only use decorators/`forFeature`. Code that referenced `MongoModule`'s own providers directly must resolve the exported per-connection tokens instead.     |
| Shutdown scope                          | One shared shutdown path; a second registration could silently take over the first one's bookkeeping              | Every registered connection closes independently on `app.close()`                                                                  | If a `mongoClient` you pass in must stay open after shutdown, set `autoCloseConnection: false` on that registration.                                                        |
| `forRootAsync` factory invocation count | `useFactory` / `createMongoOptions` could run twice for one registration                                          | Runs exactly once per registration                                                                                                 | No action — side-effecting factories now behave correctly.                                                                                                                  |
| `forRootAsync` options mechanism        | Only `useFactory` was supported                                                                                   | Exactly one of `useFactory`, `useClass`, or `useExisting` is required; the resolved options object never carries `connectionName`  | Pass `connectionName` on the `forRootAsync(...)` call itself, not inside the factory's/`createMongoOptions`'s return value.                                                 |
| `mongodb` peer dependency               | `>=5.0.0`                                                                                                         | `>=5.9.0`                                                                                                                          | Upgrade the `mongodb` driver to 5.9 or later before upgrading `@code-lovers/nest-mongo`.                                                                                    |
| Connection name validation              | Any string (including empty or containing `/`) was accepted                                                       | An empty string or a name containing `/` throws `MongoConfigurationError`                                                          | Use a non-empty connection name without `/` everywhere a connection name is passed (`forRoot`, `forRootAsync`, `forFeature`, the `@Inject*` decorators, the token helpers). |
| Connection options validation           | An empty `databaseName`, or a `mongoClient` that is not an instance of `MongoClient`, silently reached the driver | Both throw `MongoConfigurationError` before a connection is attempted                                                              | Pass a non-empty `databaseName`, and pass a `MongoClient` instance built from the same `mongodb` package your app depends on.                                               |
| Collection API                          | `@wenu/mongo` 0.4                                                                                                 | `@code-lovers/mongo` is required                                                                                                   | Follow the [`@code-lovers/mongo` migration guide](https://github.com/johnnyhuirilef/toolkit/blob/main/packages/zod-mongo/MIGRATION.md). `Doc` is no longer re-exported.     |
| Health check import                     | `@wenu/nest-mongo`                                                                                                | `@code-lovers/nest-mongo/health`                                                                                                   | Import `MongoHealthModule` and `MongoHealthIndicator` from the new entry point.                                                                                             |
| `MongoTransactionService.run`           | Returned `ok(value)` with whatever the callback returned, and committed even if that was an `err`                 | The callback must return a `Result`; `err` rolls back, and `run` returns that same `Result`, or `err(DbError)` if the commit fails | Return `ok(value)` or a repository result from the callback, and stop unwrapping the result twice.                                                                          |

## After 0.6

If you already use `@code-lovers/nest-mongo`, nothing needs a change. The new versions add:

| Version | What is new                                                                                                                                 |
| ------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| 0.7     | Support for NestJS 12                                                                                                                       |
| 0.8     | [`forFeature(relations)`](https://github.com/johnnyhuirilef/toolkit/tree/main/packages/nest-zod-mongo#relations), to load related documents |

Update `@code-lovers/mongo` at the same time, and read
[what changed in it](https://github.com/johnnyhuirilef/toolkit/blob/main/packages/zod-mongo/MIGRATION.md#after-05).
