# Finish the migration to `@code-lovers/nest-mongo`

Move this NestJS application from `@wenu/nest-mongo` 0.5.

Do steps 1 to 3 of `node_modules/@code-lovers/mongo/migrations/0.5.0/prompt.md` first. Its limits
and its **open decisions** also apply here. Its type check may still report errors about health
checks and transactions: leave those for the steps below.

Then read the second guide, `node_modules/@code-lovers/nest-mongo/MIGRATION.md`, and continue.

## 1. Check the starting point

The user has normally run the rules of this package too.

- `@code-lovers/nest-mongo` 0.6 or later is installed. If it is not, follow step 1 of its guide.
- No `.ts` file imports `@wenu/nest-mongo`. If one does, run the commands of "Automated migration"
  in its guide.

## 2. Review every transaction

A `MongoTransactionService.run` callback that returned `err` used to commit its writes. Now it rolls
them back, and the type check may say nothing.

List every `run` call on a `MongoTransactionService`. For each one:

1. Make every path of the callback return a `Result`: `ok(value)`, `err(reason)` or the result of a
   repository.
2. Remove the second unwrap: `result.value.ok` and `result.value.value` become `result.ok` and
   `result.value`.
3. Follow each path that returns `err` after a write. That write used to be saved, so whether it
   must now be undone is an open decision.
4. Look for emails, HTTP calls and queue messages inside the callback. The driver may run it again,
   so each one is an open decision.

Done when every `run` call in your list has been through the four points.

## 3. Fix the module and its connections

- **Health check:** import `MongoHealthModule` and `MongoHealthIndicator` from
  `@code-lovers/nest-mongo/health`, and the other names from the main entry point.
- **Connection names:** replace symbols with strings that are not empty and have no `/`. In
  `forRootAsync`, the name goes in the call, not in what the factory returns.
- **Injection tokens written as strings**, tests included: use `getConnectionToken`,
  `getRepositoryToken` or the `@Inject*` decorators.
- **A `mongoClient` that other code also uses:** it now closes on shutdown unless
  `autoCloseConnection` is `false`. Which one is right is an open decision.

Done when the type check passes as step 2 of the first prompt requires, and you have searched for
every item above.

## 4. Report

Run the project's formatter and tests, if it has them. Then make one report for both packages:

- the files you changed;
- every open decision, with its `file:line` and the question;
- every check that failed or that you could not run.
