export class MongoConnectionError extends Error {
  override readonly name = 'MongoConnectionError';
}

// Internal: only makes the driver roll back. The caller gets the callback's own err.
export class TransactionRolledBack extends Error {
  override readonly name = 'TransactionRolledBack';
}

export class MongoConfigurationError extends Error {
  override readonly name = 'MongoConfigurationError';
}
