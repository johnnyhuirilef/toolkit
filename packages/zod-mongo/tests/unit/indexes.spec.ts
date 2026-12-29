import { describe, it, expect, vi } from 'vitest';
import * as z from 'zod';

import type { DatabaseLike } from '../../src/collection-like.js';
import { defineCollection } from '../../src/collection.js';
import { ConfigurationError } from '../../src/errors.js';
import {
  desc,
  generateIndexMigration,
  index,
  indexFields,
  syncIndexes,
  uniqueIndex,
} from '../../src/indexes.js';

const schema = z.object({ email: z.string(), name: z.string() });

const makeDb = () => {
  const mockCreateIndexes = vi.fn().mockResolvedValue([]);
  const mockCollection = vi.fn().mockReturnValue({ createIndexes: mockCreateIndexes });
  const mockDb: DatabaseLike = { collection: mockCollection };
  return { mockDb, mockCollection, mockCreateIndexes };
};

describe('generateIndexMigration()', () => {
  describe('with indexes', () => {
    const col = defineCollection('users', {
      schema,
      indexes: (f) => [uniqueIndex(f.email), index(f.name)],
    });

    it('output contains module.exports', () => {
      const output = generateIndexMigration(col);
      expect(output).toContain('module.exports');
    });

    it('output contains up function', () => {
      const output = generateIndexMigration(col);
      expect(output).toContain('up');
    });

    it('output contains down function', () => {
      const output = generateIndexMigration(col);
      expect(output).toContain('down');
    });

    it('output contains createIndexes', () => {
      const output = generateIndexMigration(col);
      expect(output).toContain('createIndexes');
    });

    it('output contains dropIndex', () => {
      const output = generateIndexMigration(col);
      expect(output).toContain('dropIndex');
    });

    it('collection name appears in output', () => {
      const output = generateIndexMigration(col);
      expect(output).toContain('users');
    });

    it('index spec keys appear in output', () => {
      const output = generateIndexMigration(col);
      expect(output).toContain('email');
      expect(output).toContain('name');
    });

    it('unique option appears in output', () => {
      const output = generateIndexMigration(col);
      expect(output).toContain('unique');
    });

    it('is a valid JS string (parsable)', () => {
      const output = generateIndexMigration(col);
      // Should not throw when evaluated as function body
      // eslint-disable-next-line @typescript-eslint/no-implied-eval
      expect(() => new Function(output)).not.toThrow();
    });
  });

  describe('with empty indexes', () => {
    const emptyCol = defineCollection('logs', { schema });

    it('output still contains module.exports', () => {
      const output = generateIndexMigration(emptyCol);
      expect(output).toContain('module.exports');
    });

    it('output still contains up', () => {
      const output = generateIndexMigration(emptyCol);
      expect(output).toContain('up');
    });

    it('output still contains down', () => {
      const output = generateIndexMigration(emptyCol);
      expect(output).toContain('down');
    });

    it('output does NOT contain createIndexes for empty array', () => {
      const output = generateIndexMigration(emptyCol);
      expect(output).not.toContain('createIndexes');
    });

    it('is a valid JS string (parsable)', () => {
      const output = generateIndexMigration(emptyCol);
      // eslint-disable-next-line @typescript-eslint/no-implied-eval
      expect(() => new Function(output)).not.toThrow();
    });
  });
});

const setupIndexes = () => {
  const accountSchema = z.object({
    email: z.string(),
    createdAt: z.date(),
    address: z.object({ city: z.string() }).optional(),
    tags: z.array(z.object({ label: z.string() })),
  });
  const indexesOf = (
    indexes: Parameters<typeof defineCollection<typeof accountSchema>>[1]['indexes'],
  ) => defineCollection('accounts', { schema: accountSchema, indexes }).indexes;
  return { accountSchema, indexesOf };
};

describe('index()', () => {
  it('should build a compound key in field order when given several fields', () => {
    const { indexesOf } = setupIndexes();

    const [compound] = indexesOf((f) => [index([f.email, desc(f.createdAt)])]);

    expect(Object.entries(compound?.key ?? {})).toStrictEqual([
      ['email', 1],
      ['createdAt', -1],
    ]);
  });

  it('should keep the order when the name of a field is a whole number', () => {
    const totals = defineCollection('totals', {
      schema: z.object({ 'name': z.string(), '2024': z.number() }),
      indexes: (f) => [index([f.name, desc(f['2024'])]), index([f['2024'], f.name])],
    });

    expect(totals.indexes).toStrictEqual([
      {
        key: new Map([
          ['name', 1],
          ['2024', -1],
        ]),
      },
      { key: { '2024': 1, 'name': 1 } },
    ]);
  });

  it('should use dotted paths for nested objects and array elements', () => {
    const { indexesOf } = setupIndexes();

    const indexes = indexesOf((f) => [index(f.address.city), index(f.tags.label)]);

    expect(indexes).toStrictEqual([{ key: { 'address.city': 1 } }, { key: { 'tags.label': 1 } }]);
  });

  it('should keep driver options', () => {
    const { indexesOf } = setupIndexes();

    const indexes = indexesOf((f) => [
      index(f.createdAt, { expireAfterSeconds: 60 }),
      uniqueIndex(f.email, { name: 'by_email' }),
    ]);

    expect(indexes).toStrictEqual([
      { key: { createdAt: 1 }, expireAfterSeconds: 60 },
      { key: { email: 1 }, name: 'by_email', unique: true },
    ]);
  });

  it('should accept special index directions', () => {
    const { indexesOf } = setupIndexes();

    const indexes = indexesOf((f) => [index({ field: f.address, direction: '2dsphere' })]);

    expect(indexes).toStrictEqual([{ key: { address: '2dsphere' } }]);
  });

  it('should accept raw driver index descriptions', () => {
    const { indexesOf } = setupIndexes();

    expect(indexesOf(() => [{ key: { '$**': 1 } }])).toStrictEqual([{ key: { '$**': 1 } }]);
  });

  it.each([
    { scenario: 'a string', keys: 'email' },
    { scenario: 'undefined', keys: undefined },
    { scenario: 'no fields', keys: [] },
    { scenario: 'a field without direction', keys: { field: indexFields<{ a: string }>().a } },
    { scenario: 'the 0.4 object spec', keys: { email: 1 } },
  ])('should throw ConfigurationError when an untyped caller passes $scenario', ({ keys }) => {
    expect(() => {
      Reflect.apply(index, undefined, [keys]);
    }).toThrow(ConfigurationError);
  });
});

const setupMigration = () => ({
  mapOutput: generateIndexMigration(
    defineCollection('users', {
      schema,
      indexes: () => [
        {
          key: new Map([
            ['email', 1],
            ['name', -1],
          ]),
        },
      ],
    }),
  ),
  namedOutput: generateIndexMigration(
    defineCollection('users', { schema, indexes: (f) => [index(f.email, { name: 'by_email' })] }),
  ),
  quotedOutput: generateIndexMigration(
    defineCollection("user's", { schema, indexes: (f) => [index(f.email)] }),
  ),
});

describe('generateIndexMigration() edge cases', () => {
  it('should keep the index keys in up() when the key is a Map', () => {
    const { mapOutput } = setupMigration();
    expect(mapOutput.replaceAll(/\s/g, '')).toContain('"key":{"email":1,"name":-1}');
  });

  it('should drop the index by its MongoDB name in down() when the key is a Map', () => {
    const { mapOutput } = setupMigration();
    expect(mapOutput).toContain('dropIndexes(["email_1_name_-1"])');
  });

  it('should drop a named index by its own name', () => {
    const { namedOutput } = setupMigration();
    expect(namedOutput).toContain('dropIndexes(["by_email"])');
  });

  it('should generate parsable JavaScript when the collection name contains a quote', () => {
    const { quotedOutput } = setupMigration();
    // eslint-disable-next-line @typescript-eslint/no-implied-eval
    expect(() => new Function(quotedOutput)).not.toThrow();
  });
});

describe('syncIndexes()', () => {
  describe('with indexes defined', () => {
    const col = defineCollection('users', { schema, indexes: (f) => [uniqueIndex(f.email)] });

    it('returns ok result', async () => {
      const { mockDb } = makeDb();
      const result = await syncIndexes(col, mockDb);
      expect(result.ok).toBe(true);
    });

    it('calls collection() with correct collection name', async () => {
      const { mockDb, mockCollection } = makeDb();
      await syncIndexes(col, mockDb);
      expect(mockCollection).toHaveBeenCalledWith('users');
    });

    it('calls createIndexes once', async () => {
      const { mockDb, mockCreateIndexes } = makeDb();
      await syncIndexes(col, mockDb);
      expect(mockCreateIndexes).toHaveBeenCalledTimes(1);
    });

    it('calls createIndexes with correct index description', async () => {
      const { mockDb, mockCreateIndexes } = makeDb();
      await syncIndexes(col, mockDb);
      expect(mockCreateIndexes).toHaveBeenCalledWith([{ key: { email: 1 }, unique: true }]);
    });
  });

  describe('with no indexes', () => {
    const emptyCol = defineCollection('logs', { schema });

    it('returns ok result', async () => {
      const { mockDb } = makeDb();
      const result = await syncIndexes(emptyCol, mockDb);
      expect(result.ok).toBe(true);
    });

    it('does NOT call createIndexes', async () => {
      const { mockDb, mockCreateIndexes } = makeDb();
      await syncIndexes(emptyCol, mockDb);
      expect(mockCreateIndexes).not.toHaveBeenCalled();
    });

    it('does NOT call collection()', async () => {
      const { mockDb, mockCollection } = makeDb();
      await syncIndexes(emptyCol, mockDb);
      expect(mockCollection).not.toHaveBeenCalled();
    });
  });

  describe('error handling', () => {
    it('returns err result when createIndexes throws', async () => {
      const mockCreateIndexes = vi.fn().mockRejectedValue(new Error('network error'));
      const mockCollection = vi.fn().mockReturnValue({ createIndexes: mockCreateIndexes });
      const mockDb: DatabaseLike = { collection: mockCollection };
      const col = defineCollection('users', { schema, indexes: (f) => [index(f.email)] });

      const result = await syncIndexes(col, mockDb);
      expect(result.ok).toBe(false);
      if (result.ok) return;
      expect(result.error.kind).toBe('unknown');
    });
  });
});
