# Ioni's Toolkit

[![CI](https://github.com/johnnyhuirilef/toolkit/actions/workflows/ci.yml/badge.svg)](https://github.com/johnnyhuirilef/toolkit/actions/workflows/ci.yml)
[![license](https://img.shields.io/github/license/johnnyhuirilef/toolkit)](LICENSE)

TypeScript libraries for working with MongoDB: describe a collection once with Zod, and get typed
repositories that return errors instead of throwing them.

```typescript
const Users = defineCollection('users', {
  schema: z.object({ name: z.string(), email: z.string().email() }),
  indexes: (f) => [uniqueIndex(f.email)],
});

const users = createRepository(Users, db);
const result = await users.insert({ name: 'Alice', email: 'alice@example.com' });

if (!result.ok) console.error(result.error.kind); // 'duplicate-key', 'validation'...
```

## Which package do I need?

| You are using          | Install                                              |                                                                                                                       |
| ---------------------- | ---------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| Node.js, any framework | [`@code-lovers/mongo`](packages/zod-mongo)           | [![npm](https://img.shields.io/npm/v/@code-lovers/mongo)](https://www.npmjs.com/package/@code-lovers/mongo)           |
| NestJS                 | [`@code-lovers/nest-mongo`](packages/nest-zod-mongo) | [![npm](https://img.shields.io/npm/v/@code-lovers/nest-mongo)](https://www.npmjs.com/package/@code-lovers/nest-mongo) |

```bash
npm install @code-lovers/mongo mongodb zod

# With NestJS
npm install @code-lovers/nest-mongo @code-lovers/mongo mongodb zod
```

Upgrading from an older package:

| You have                                                        | Do this                                                                           |
| --------------------------------------------------------------- | --------------------------------------------------------------------------------- |
| `@wenu/mongo`                                                   | Follow the [migration guide to 0.5](packages/zod-mongo/MIGRATION.md)              |
| `@wenu/nest-mongo`                                              | Follow the [migration guide to 0.6](packages/nest-zod-mongo/MIGRATION.md)         |
| [`@ioni/nest-ts-valid-mongodb`](packages/nest-ts-valid-mongodb) | Move to `@code-lovers/nest-mongo`. This package is no longer developed or patched |

## Development

You need Node.js 22 or later, pnpm 9 and a running Docker: the integration tests start MongoDB in a
container.

```bash
pnpm install
pnpm build:all
pnpm lint:all
pnpm test:all
```

[Nx](https://nx.dev) runs the tasks. To work on one package, use its project name:

```bash
pnpm nx test zod-mongo
pnpm nx build nest-zod-mongo
```

| Project                 | npm package                   | Folder                           |
| ----------------------- | ----------------------------- | -------------------------------- |
| `zod-mongo`             | `@code-lovers/mongo`          | `packages/zod-mongo`             |
| `nest-zod-mongo`        | `@code-lovers/nest-mongo`     | `packages/nest-zod-mongo`        |
| `nest-ts-valid-mongodb` | `@ioni/nest-ts-valid-mongodb` | `packages/nest-ts-valid-mongodb` |

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org), and a Git hook
checks them. [release-please](https://github.com/googleapis/release-please) reads them to open one
release pull request per package. Merging that pull request publishes the package to npm.

## Security

Report vulnerabilities privately, as the [security policy](SECURITY.md) explains.
