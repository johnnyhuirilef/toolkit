# Benchmarks

Compares `@code-lovers/mongo` with the MongoDB driver, Mongoose and Papr. The last results are in
[results.md](results.md).

## Run them

You need Docker. It takes about 80 seconds and writes `results.md`:

```bash
pnpm nx bench benchmarks
```

Close other programs first. CI does not run them, because shared machines give unstable times.

## How to read the results

- **Median (ms)** is the time of one operation. Half of the samples fall in **Middle half**: if two
  libraries overlap there, treat them as equal.
- **Compared** divides each median by the first row. A value of `2.00x` takes twice as long.
- The database is on the same machine, so there is almost no network time. In production the network
  usually hides most of these differences. The last section adds it for relations, where the number
  of round trips changes the result.

## What each library does

They do not do the same work, and that explains part of the difference:

| Library              | Writes                                      | Reads                                 |
| -------------------- | ------------------------------------------- | ------------------------------------- |
| Driver               | No validation                               | Plain objects                         |
| `@code-lovers/mongo` | Validates with Zod in the application       | Plain objects, not validated with Zod |
| Mongoose             | Casts and validates in the application      | Mongoose documents                    |
| Mongoose `lean()`    | Not applicable                              | Plain objects                         |
| Papr                 | Validates in the server, with a JSON schema | Plain objects                         |

For relations, `with` runs one `$lookup` aggregation. `populate()` runs one more query for each
relation, and with `perDocumentLimit` one for each parent document. The `query` strategy of
`@code-lovers/mongo` also runs one more query, only for the relations that ask for it.

## How they are measured

- All libraries use the same version of the driver, the same documents and the same indexes.
- Papr has its own copy of the collections. Its validator runs in the server, so in a shared
  collection it would slow down the writes of every library.
- Before it measures, each benchmark checks that every library returns the same data, and that there
  is some.
- After a warm-up there are 15 rounds of at least 50 ms for each library. Each round starts with a
  different library.
- `@code-lovers/mongo` asks MongoDB for all the documents in one reply. The others use their
  default, which needs a second one after 101 documents.
- Aggregations are not compared: `@code-lovers/mongo` leaves them to the driver.

To add a case, edit [`src/benchmarks.ts`](src/benchmarks.ts).
