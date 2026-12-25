export class InvalidUpdateError extends Error {
  override readonly name = 'InvalidUpdateError';
}

export class UnacknowledgedWriteError extends Error {
  override readonly name = 'UnacknowledgedWriteError';
}
