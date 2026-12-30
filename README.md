# Code Lovers Toolkit

[![CI](https://github.com/johnnyhuirilef/toolkit/actions/workflows/ci.yml/badge.svg)](https://github.com/johnnyhuirilef/toolkit/actions/workflows/ci.yml)
[![license](https://img.shields.io/github/license/johnnyhuirilef/toolkit)](LICENSE)

Type-safe MongoDB for Node.js and NestJS. Describe a collection once with Zod, and get typed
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

Not sure yet? See how it [compares with Mongoose, Papr, Prisma and others](docs/alternatives.md).

Already using `@ioni/nest-ts-valid-mongodb`? It continues as
[`@code-lovers/nest-ts-valid-mongodb`](packages/nest-ts-valid-mongodb), with injected models instead
of repositories. For a new project, prefer `@code-lovers/nest-mongo`.

Moving to these packages:

| You have                        | Do this                                                                                    |
| ------------------------------- | ------------------------------------------------------------------------------------------ |
| `@wenu/mongo`                   | Follow the [migration guide](packages/zod-mongo/MIGRATION.md)                              |
| `@wenu/nest-mongo`              | Follow the [migration guide](packages/nest-zod-mongo/MIGRATION.md)                         |
| Mongoose, or `@nestjs/mongoose` | Follow the [guide from Mongoose](packages/zod-mongo/docs/from-mongoose.md)                 |
| The MongoDB driver              | Follow the [guide from the driver](packages/zod-mongo/docs/from-driver.md)                 |
| `ts-valid-mongodb`              | Follow the [guide from ts-valid-mongodb](packages/zod-mongo/docs/from-ts-valid-mongodb.md) |
| `@ioni/nest-ts-valid-mongodb`   | Follow the [migration guide](packages/nest-ts-valid-mongodb/MIGRATION.md)                  |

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

| Project                 | npm package                          | Folder                           |
| ----------------------- | ------------------------------------ | -------------------------------- |
| `zod-mongo`             | `@code-lovers/mongo`                 | `packages/zod-mongo`             |
| `nest-zod-mongo`        | `@code-lovers/nest-mongo`            | `packages/nest-zod-mongo`        |
| `nest-ts-valid-mongodb` | `@code-lovers/nest-ts-valid-mongodb` | `packages/nest-ts-valid-mongodb` |

### Try a change before its release

Each pull request from a branch of this repository publishes its packages to
[pkg.pr.new](https://pkg.pr.new). A comment on the pull request shows the command to install them:

```bash
npm install https://pkg.pr.new/@code-lovers/mongo@<commit>
```

### Releases

Commit messages follow [Conventional Commits](https://www.conventionalcommits.org), and a Git hook
checks them. [release-please](https://github.com/googleapis/release-please) reads them to open one
release pull request with every package that changed. When a package changes, the packages that
depend on it get a new version too.

Merging that pull request stages each version on npm, without publishing it. A maintainer then
approves each one with 2FA in **Staged Packages** on npm. When you release several packages, approve
`mongo` first, then `nest-mongo`, then `nest-ts-valid-mongodb`: each one depends on the previous.

## Security

Report vulnerabilities privately, as the [security policy](SECURITY.md) explains.
