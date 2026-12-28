# Security Policy

## Supported Versions

Only the latest minor release of each package receives security fixes.

| Package                              | Supported version |
| ------------------------------------ | ----------------- |
| `@code-lovers/mongo`                 | 0.5.x             |
| `@code-lovers/nest-mongo`            | 0.6.x             |
| `@code-lovers/nest-ts-valid-mongodb` | 0.3.x             |

Older minor versions are not patched — upgrade to the latest minor to receive fixes.

Packages under the old `@wenu` and `@ioni` scopes receive no fixes. Move to their `@code-lovers`
names.

## Reporting a Vulnerability

Please report security vulnerabilities privately using
[GitHub Security Advisories](https://github.com/johnnyhuirilef/toolkit/security/advisories/new) on
this repository. Do not open a public issue for security reports.

You should receive an initial response within a few days. Once a fix is available, it will be
released and the advisory will be published with credit to the reporter (unless anonymity is
requested).

## Trust Boundary: Filters and Raw Updates Are Not Validated

`@code-lovers/mongo` (and by extension `@code-lovers/nest-mongo`) validates **documents** with Zod
on every insert and update. It does **not** validate the shape of MongoDB **filters** or
`unsafeUpdateMany` operators — the filters passed to `find`, `findOne`, `count`, `exists`,
`upsertOne`, `updateOne`, `updateMany`, `deleteOne` and `deleteMany`, and the filters and updates
passed to `unsafeUpdateMany`, are forwarded to the driver as-is. The same is true of the filters and
`advanced` updates of `@code-lovers/nest-ts-valid-mongodb`.

This is a deliberate design choice — validating arbitrary filter shapes would require a parallel
schema system for MongoDB query operators. It also means that passing untrusted input (request
bodies, query strings) directly as a filter or update is a classic
[NoSQL operator injection](https://owasp.org/www-community/Injection_Flaws) vector, for example
`{ password: { $ne: null } }` or `$where` payloads.

The package READMEs document how to avoid this:

- [`@code-lovers/mongo` — Security](packages/zod-mongo/README.md#security)
- [`@code-lovers/nest-mongo` — Security](packages/nest-zod-mongo/README.md#security)
- [`@code-lovers/nest-ts-valid-mongodb` — Security](packages/nest-ts-valid-mongodb/README.md#security)

The short version: never spread request bodies or query params into a filter or update object —
allow-list keys explicitly or build filters as code.
