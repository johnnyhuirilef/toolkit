import type { IndexDescription } from 'mongodb';
import { tryit } from 'radashi';
import { describe, expect, it } from 'vitest';
import * as z from 'zod';

import {
  ConfigurationError,
  defineCollection,
  defineRelations,
  index,
  missingIndexes,
  uniqueIndex,
} from '../../src/index.js';
import type { IndexFields } from '../../src/indexes.js';

const commentSchema = z.object({
  text: z.string(),
  post: z.object({ id: z.string() }),
});
type CommentFields = IndexFields<z.infer<typeof commentSchema>>;

// Reflect.apply performs an untyped call, exactly like a plain JS caller.
const callUntyped = (input: unknown): unknown => Reflect.apply(missingIndexes, undefined, [input]);

const setup = (indexes: (f: CommentFields) => readonly IndexDescription[] = () => []) => {
  const Posts = defineCollection('posts', {
    schema: z.object({ title: z.string() }),
    idStrategy: 'string',
  });
  const Comments = defineCollection('app_comments', { schema: commentSchema, indexes });
  return defineRelations({ posts: Posts, comments: Comments }, (r) => ({
    posts: { comments: r.many.comments({ to: r.comments.post.id }) },
    comments: { parent: r.one.posts({ from: r.comments.post.id }) },
  }));
};

describe('missingIndexes()', () => {
  it('should name the relation, the collection and the field that need an index', () => {
    // Arrange
    const relations = setup();

    // Act
    const missing = missingIndexes(relations);

    // Assert
    expect(missing).toStrictEqual([
      { relation: 'posts.comments', collection: 'app_comments', field: 'post.id' },
    ]);
  });

  it.each<{ scenario: string; indexes: (f: CommentFields) => readonly IndexDescription[] }>([
    { scenario: 'an index of the field', indexes: (f) => [index(f.post.id)] },
    { scenario: 'a unique index', indexes: (f) => [uniqueIndex(f.post.id)] },
    {
      scenario: 'a compound index that starts with it',
      indexes: (f) => [index([f.post.id, f.text])],
    },
    { scenario: 'a hashed index', indexes: () => [{ key: { 'post.id': 'hashed' } }] },
    {
      scenario: 'a compound index before a field that is a whole number',
      indexes: () => [
        {
          key: new Map([
            ['post.id', 1],
            ['2024', 1],
          ]),
        },
      ],
    },
    { scenario: 'a raw Map key', indexes: () => [{ key: new Map([['post.id', 1]]) }] },
  ])('should accept $scenario', ({ indexes }) => {
    // Arrange
    const relations = setup(indexes);

    // Act
    const missing = missingIndexes(relations);

    // Assert
    expect(missing).toStrictEqual([]);
  });

  it.each<{ scenario: string; indexes: (f: CommentFields) => readonly IndexDescription[] }>([
    {
      scenario: 'a compound index where it comes later',
      indexes: (f) => [index([f.text, f.post.id])],
    },
    { scenario: 'an index of its parent object', indexes: (f) => [index(f.post)] },
    { scenario: 'a text index', indexes: (f) => [index({ field: f.post.id, direction: 'text' })] },
    {
      scenario: 'a partial index',
      indexes: (f) => [index(f.post.id, { partialFilterExpression: { text: 'a' } })],
    },
  ])('should not accept $scenario', ({ indexes }) => {
    // Arrange
    const relations = setup(indexes);

    // Act
    const missing = missingIndexes(relations);

    // Assert
    expect(missing).toHaveLength(1);
  });

  it('should reject what defineRelations() did not return', () => {
    // Arrange
    const listMissing = tryit(() => callUntyped({}));

    // Act
    const [error] = listMissing();

    // Assert
    expect(error).toBeInstanceOf(ConfigurationError);
  });
});
