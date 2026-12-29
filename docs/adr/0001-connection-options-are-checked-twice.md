# The connection options are walked twice

`packages/nest-zod-mongo/src/zod-mongo.validation.ts` first decides if the options are valid, and
then walks the same fields again to explain why they are not. One walk that gives either the options
or the reason would be shorter, and the architecture review of December 2026 suggested it.

We keep the two walks. This code rarely changes, its messages are already clear, and each message is
behaviour that users see. Moving it has more risk than benefit.

Review this decision when a new connection option has to be added in both walks.
