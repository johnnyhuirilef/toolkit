import type { MongoClient, Db } from 'mongodb';
import type TsValidMongoDb from 'ts-valid-mongodb';
import { vi } from 'vitest';

/**
 * Creates a mock MongoClient for testing
 */
export function createMockMongoClient(): MongoClient {
  const mockDatabase = {
    command: vi.fn().mockResolvedValue({ ok: 1 }),
    collection: vi.fn().mockReturnValue({
      createIndex: vi.fn().mockResolvedValue('index_name'),
    }),
    stats: vi.fn().mockResolvedValue({ collections: 1 }),
  } as unknown as Db;

  return {
    connect: vi.fn().mockResolvedValue(undefined),
    close: vi.fn().mockResolvedValue(undefined),
    db: vi.fn().mockReturnValue(mockDatabase),
  } as unknown as MongoClient;
}

/**
 * Creates a mock TsValidMongoDb instance
 */
export function createMockTsValidMongoDatabase(): TsValidMongoDb {
  const mockClient = createMockMongoClient();

  return {
    connect: vi.fn().mockResolvedValue(mockClient),
    disconnect: vi.fn().mockResolvedValue(undefined),
    getDb: vi.fn().mockReturnValue(mockClient.db()),
    createModel: vi.fn().mockReturnValue({
      insert: vi.fn(),
      find: vi.fn(),
      findOneBy: vi.fn(),
      findById: vi.fn(),
      updateById: vi.fn(),
      updateOneBy: vi.fn(),
      updateMany: vi.fn(),
      delete: vi.fn(),
      deleteOneBy: vi.fn(),
      deleteById: vi.fn(),
      count: vi.fn(),
    }),
  } as unknown as TsValidMongoDb;
}

/**
 * Waits for all pending promises to resolve
 * Useful for testing async operations
 */
export function flushPromises(): Promise<void> {
  return new Promise((resolve) => setImmediate(resolve));
}
