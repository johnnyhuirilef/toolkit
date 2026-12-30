import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import type { ClientSession, CommandStartedEvent } from 'mongodb';
import { MongoClient, ObjectId } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as z from 'zod';

import {
  createRepositories,
  createRepository,
  defineCollection,
  defineRelations,
} from '../../src/index.js';
import type { Repository } from '../../src/index.js';

const Teams = defineCollection('teams', { schema: z.object({ name: z.string() }) });
const Users = defineCollection('users', {
  schema: z.object({ name: z.string(), teamId: z.instanceof(ObjectId).optional() }),
});
const relations = defineRelations({ teams: Teams, users: Users }, (r) => ({
  users: { team: r.one.teams({ from: r.users.teamId }) },
}));

type Method = Exclude<keyof Repository<typeof Users>, 'session' | 'variant'>;

const id = new ObjectId();
const where = { name: 'Alice' };
const data = { name: 'Alice' };

// Every method is here by its type: a new one does not compile until it is added.
const CALLS: Readonly<Record<Method, readonly unknown[]>> = {
  findById: [id],
  findOne: [{ where }],
  find: [],
  pages: [],
  count: [where],
  exists: [where],
  insert: [data],
  insertMany: [[data]],
  upsertById: [id, data],
  upsertOne: [where, data],
  updateById: [id, data],
  updateOne: [where, data],
  updateMany: [where, data],
  unsafeUpdateMany: [where, { $set: data }],
  deleteById: [id],
  deleteOne: [where],
  deleteMany: [where],
  aggregate: [[], z.object({ name: z.string() })],
};

type Call = (...values: readonly unknown[]) => Promise<unknown> | AsyncIterable<unknown>;

// Untyped, because the two kinds of repository do not share the types of their reads.
const call = async (users: object, method: string): Promise<void> => {
  const { [method]: operation } = users as Readonly<Record<string, Call>>;
  const result = operation?.(...CALLS[method as Method]);
  if (!result || !(Symbol.asyncIterator in result)) return void (await result);
  const pages = result[Symbol.asyncIterator]();
  await pages.next();
};

describe('the session of a repository', () => {
  let container: StartedMongoDBContainer;
  let client: MongoClient;

  beforeAll(async () => {
    container = await new MongoDBContainer('mongo:7').start();
    client = await new MongoClient(container.getConnectionString(), {
      directConnection: true,
      monitorCommands: true,
    }).connect();
  }, 90_000);

  afterAll(async () => {
    await client.close();
    await container.stop();
  });

  const setup = () => {
    const database = client.db('session-commands');
    type Kind = { readonly session: (session: ClientSession) => object };
    const repositories: Readonly<Record<'plain' | 'related', Kind>> = {
      plain: createRepository(Users, database),
      related: createRepositories(relations, database).users,
    };
    const sessionsUsedBy = async (operation: () => Promise<unknown>) => {
      const used: unknown[] = [];
      const listen = ({ command }: CommandStartedEvent) => used.push(command['lsid']);
      client.on('commandStarted', listen);
      await operation();
      client.off('commandStarted', listen);
      return used;
    };
    return { repositories, plain: createRepository(Users, database), sessionsUsedBy };
  };

  const inSession = async (use: (session: ClientSession) => Promise<void>) =>
    client.withSession(async (session) => use(session));

  describe.each(['plain', 'related'] as const)('in a %s repository', (kind) => {
    it.each(Object.keys(CALLS))('should reach every command of %s', async (method) => {
      await inSession(async (session) => {
        // Arrange
        const { repositories, sessionsUsedBy } = setup();
        const users = repositories[kind].session(session);

        // Act
        const used = await sessionsUsedBy(() => call(users, method));

        // Assert
        expect(used).toStrictEqual([session.id]);
      });
    });
  });

  it('should replace the session before it, and leave the repository without one', async () => {
    await inSession(async (session) => {
      // Arrange
      const { plain, sessionsUsedBy } = setup();
      const other = client.startSession();

      // Act
      const replaced = await sessionsUsedBy(() => plain.session(other).session(session).find());
      const without = await sessionsUsedBy(() => plain.find());
      await other.endSession();

      // Assert
      expect(replaced).toStrictEqual([session.id]);
      expect(without).not.toContainEqual(session.id);
    });
  });
});
