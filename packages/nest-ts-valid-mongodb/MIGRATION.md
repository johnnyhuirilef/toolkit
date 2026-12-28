# Migrating from `@ioni/nest-ts-valid-mongodb` 0.2 to `@code-lovers/nest-ts-valid-mongodb`

> **New name.** `@ioni/nest-ts-valid-mongodb` stays on npm at its last version and receives no
> fixes, so nothing breaks until you decide to migrate.

All the breaking changes came in 0.3.0. Version 0.4 only adds support for NestJS 12, so go straight
to the latest one. Stored documents and collection names do not change.

## Automated migration

Optional. The package includes [ast-grep](https://ast-grep.github.io) rules for the mechanical
changes, and a prompt for your coding agent for the rest. Start without uncommitted changes, and
install the new version as in step 1.

```bash
# Preview: prints the changes and writes nothing
npx --package @ast-grep/cli@0.51.4 ast-grep scan -r node_modules/@code-lovers/nest-ts-valid-mongodb/migrations/0.3.0/rules.yml src

# Apply. Run it twice, because some changes depend on others, and then your formatter
npx --package @ast-grep/cli@0.51.4 ast-grep scan -U -r node_modules/@code-lovers/nest-ts-valid-mongodb/migrations/0.3.0/rules.yml src
```

Then ask your agent, with your own permissions and model:

```text
Read node_modules/@code-lovers/nest-ts-valid-mongodb/migrations/0.3.0/prompt.md and follow it.
```

The rules only change `.ts`, `.mts` and `.cts` files. Review the result as you would review any
other change.

## Steps

### 1. Switch the package

```bash
npm uninstall @ioni/nest-ts-valid-mongodb ts-valid-mongodb
npm install @code-lovers/nest-ts-valid-mongodb mongodb zod
```

Replace `@ioni/nest-ts-valid-mongodb` with `@code-lovers/nest-ts-valid-mongodb` in every import.
`mongodb` must be 5.9 or later. Drivers 6 and 7, and Zod 4, now work too.

### 2. Rename the shutdown option

`shutdownTimeout` is now `shutdownTimeoutMs`. `forceShutdown` keeps its name. If a factory returns
the old name, the compiler may not report it, and the default of 10 seconds applies.

### 3. Use the injected database directly

`@InjectConnection()` now gives the driver's `Db`.

| Before                                              | After                                     |
| --------------------------------------------------- | ----------------------------------------- |
| `MongoDbClientWrapper`                              | `Db`, from `mongodb`                      |
| `wrapper.client.getDb()`                            | `db`                                      |
| `wrapper.client.createModel(new Schema(name, zod))` | `await createModel(db, { name, schema })` |
| `wrapper.close()`                                   | `@InjectClientWrapper()`, then `.close()` |

`.close()` now resolves to `{ ok: false, error }` instead of rejecting.

`new Schema()` also accepted `collection` and `autoCreateCollection`. They have no equivalent: the
collection name always comes from `name`. If you need an exact name, use
[`@code-lovers/nest-mongo`](https://github.com/johnnyhuirilef/toolkit/tree/main/packages/nest-zod-mongo#readme),
which takes it as written.

### 4. Name the connection when you inject from it

Model tokens now include the connection, so two databases can hold the same collection.

```typescript
// Before
class EventsService {
  constructor(@InjectModel('events') private readonly events: Model<Event>) {}
}
```

```typescript
// After, when the model was registered with forFeature([...], 'analytics')
class EventsService {
  constructor(@InjectModel('events', 'analytics') private readonly events: Model<Event>) {}
}
```

- Models of the default connection need no change.
- Connection names are non-empty strings without `/`. Replace any `Symbol`.
- Use `getModelToken('events')` instead of the literal `'eventsModel'`, for example in tests.
- A model with a custom `provide` token is injected with `@Inject(token)`.

### 5. Review the behaviour that changed

**The compiler does not report these changes.**

| Change                                                                                                 | Check                                                              |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------ |
| `insertMany` and basic updates are validated                                                           | Code that stored values the schema rejects now fails               |
| `updateById`, `updateOneBy`, `deleteById` and `deleteOneBy` return the document with driver 6 or later | Code that treated `null` as success                                |
| `insertMany` sets `__v: 0`                                                                             | Nothing, unless you compare whole documents                        |
| `undefined` values are left out of basic updates                                                       | To clear a field, use `mode: 'advanced'` with `$unset`             |
| An `advanced` update keeps its own `$inc`                                                              | Counters that never increased now do                               |
| Indexes are created at startup, not on first use                                                       | An index that cannot be created now stops the application          |
| The options factory of `forRootAsync` runs once                                                        | Nothing                                                            |
| The shutdown log is one line per connection                                                            | Alerts on `shutdown.start`, `connection.closed` and similar events |

### 6. Update the error handling

- **`DbFailure` no longer exists, and the compiler may not tell you.** The model used to wrap every
  failure in it. Now the original error reaches you: `ZodError`, `BSONError` for an invalid id, or
  the driver's error.

  ```typescript
  // Before
  if (error instanceof DbFailure && error.nativeError instanceof ZodError) {
    respondBadRequest();
  }
  ```

  ```typescript
  // After
  if (error instanceof ZodError || error instanceof InvalidUpdateError) {
    respondBadRequest();
  }
  ```

- `TsValidMongoError` no longer exists. Catch `TsValidMongoConnectionError` or
  `TsValidMongoConfigurationError`.
- Their `name` property is now `MongoConnectionError` and `MongoConfigurationError`. `instanceof`
  keeps working.
- An invalid basic update throws `InvalidUpdateError`, with the `ZodError` in `cause`.

### 7. Replace the types that were removed

| Before                                                                            | After                                                   |
| --------------------------------------------------------------------------------- | ------------------------------------------------------- |
| `MongoIndexDefinition`                                                            | `IndexDescription`, from `mongodb`                      |
| `TsValidMongoConnectionOptionsWithUri`, `TsValidMongoConnectionOptionsWithClient` | `TsValidMongoConnectionOptions`                         |
| `ShutdownOptions`                                                                 | The options are part of `TsValidMongoConnectionOptions` |

The fields of `Doc` are now `readonly`. A `mongoClient` that you pass must come from the same copy
of `mongodb` that this package resolves.

## Moving to `@code-lovers/nest-mongo`

Both packages use the same connection tokens. Keep `TsValidMongoModule.forRoot`, add
`MongoModule.forFeature` from `@code-lovers/nest-mongo` for one collection, and move the rest at
your own pace.
