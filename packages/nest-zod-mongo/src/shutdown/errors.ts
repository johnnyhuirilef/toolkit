import type { DbError } from '@code-lovers/mongo';

export const unknownError = (message: string): DbError => ({ kind: 'unknown', message });
