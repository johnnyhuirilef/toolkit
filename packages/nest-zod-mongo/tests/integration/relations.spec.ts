import { Injectable, Module } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ObjectId } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as z from 'zod';

import { clientOptions, getUri, startContainer, stopContainer } from './setup';
import {
  defineCollection,
  defineRelations,
  getConnectionToken,
  InjectRepository,
  isErr,
  MongoModule,
  uniqueIndex,
} from '../../src/index';
import type { RelatedRepository, Result } from '../../src/index';

const Users = defineCollection('users', {
  schema: z.object({ name: z.string() }),
  indexes: (f) => [uniqueIndex(f.name)],
});
const Posts = defineCollection('posts', {
  schema: z.object({ title: z.string(), authorId: z.instanceof(ObjectId) }),
});

const relations = defineRelations({ users: Users, articles: Posts }, (r) => ({
  users: { posts: r.many.articles({ to: r.articles.authorId }) },
  articles: { author: r.one.users({ from: r.articles.authorId }) },
}));

const valueOf = <T>(result: Result<T>): T => {
  if (isErr(result)) throw new Error(result.error.message);
  return result.value;
};

@Injectable()
class PostService {
  constructor(
    @InjectRepository(Users, 'blog')
    private readonly users: RelatedRepository<typeof relations, 'users'>,
    @InjectRepository(Posts, 'blog')
    private readonly posts: RelatedRepository<typeof relations, 'articles'>,
  ) {}

  async publish(title: string, name: string) {
    const author = valueOf(await this.users.insert({ name }));
    return valueOf(await this.posts.insert({ title, authorId: author._id }));
  }

  async authorOf(title: string) {
    const post = valueOf(await this.posts.findOne({ where: { title }, with: { author: true } }));
    return post?.author?.name;
  }

  async titlesOf(name: string) {
    const user = valueOf(await this.users.findOne({ where: { name }, with: { posts: true } }));
    return user?.posts.map(({ title }) => title);
  }
}

@Module({
  imports: [MongoModule.forFeature(relations, 'blog')],
  providers: [PostService],
})
class PostModule {}

const setup = async () => {
  const module = await Test.createTestingModule({
    imports: [
      MongoModule.forRoot({
        uri: getUri(),
        databaseName: 'nest_relations',
        connectionName: 'blog',
        clientOptions,
      }),
      PostModule,
    ],
  }).compile();
  module.enableShutdownHooks();
  return { module, service: module.get(PostService) };
};

describe('forFeature with relations', () => {
  beforeAll(async () => {
    await startContainer();
  }, 90_000);

  afterAll(async () => {
    await stopContainer();
  });

  it('should inject repositories that load relations, and create their indexes', async () => {
    // Arrange
    const { module, service } = await setup();
    await service.publish('Hello', 'Alice');

    // Act
    const author = await service.authorOf('Hello');
    const titles = await service.titlesOf('Alice');
    const indexes = await module
      .get<{
        collection: (name: string) => { indexes: () => Promise<{ name: string }[]> };
      }>(getConnectionToken('blog'))
      .collection('users')
      .indexes();
    await module.close();

    // Assert
    expect(author).toBe('Alice');
    expect(titles).toStrictEqual(['Hello']);
    expect(indexes.map(({ name }) => name)).toContain('name_1');
  });
});
