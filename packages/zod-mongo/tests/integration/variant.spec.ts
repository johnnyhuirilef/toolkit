import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import type { CommandStartedEvent } from 'mongodb';
import { MongoClient } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as z from 'zod';

import { createRepository, defineCollection, increment, unset } from '../../src/index.js';

const Places = defineCollection('places', {
  schema: z.discriminatedUnion('type', [
    z.object({
      type: z.literal('shop'),
      at: z.array(z.number()),
      visits: z.number(),
      note: z.string().optional(),
    }),
    z.object({ type: z.literal('park'), at: z.array(z.number()), size: z.number() }),
  ]),
  idStrategy: 'uuid',
});

const SHOP = { _id: 'shop-1', type: 'shop', at: [0, 0], visits: 1, note: 'old' };
const PARK = { _id: 'park-1', type: 'park', at: [0, 0], size: 9 };

describe('variant() on MongoDB', () => {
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

  const setup = async (name: string) => {
    const database = client.db(name);
    const collection = database.collection<{ _id: string }>('places');
    await collection.insertMany([PARK, SHOP]);
    const shops = createRepository(Places, database).variant('shop');
    return { collection, shops, read: () => collection.find().sort({ _id: 1 }).toArray() };
  };

  it('should update some fields of its variant and none of another', async () => {
    // Arrange
    const { shops, read } = await setup('variant-update');

    // Act
    const own = await shops.updateById('shop-1', { visits: increment(2), note: unset() });
    const other = await shops.updateById('park-1', { visits: 5 });

    // Assert
    const updated = { _id: 'shop-1', type: 'shop', at: [0, 0], visits: 3 };
    expect(own).toStrictEqual({ ok: true, value: updated });
    expect(other).toStrictEqual({ ok: true, value: null });
    expect(await read()).toStrictEqual([PARK, updated]);
  });

  it('should upsert its variant and refuse the id of another', async () => {
    // Arrange
    const { shops, read } = await setup('variant-upsert');

    // Act
    const created = await shops.upsertOne({ visits: 50 }, { at: [1, 1], visits: 7 });
    const replaced = await shops.upsertById('shop-1', { at: [2, 2], visits: 0 });
    const refused = await shops.upsertById('park-1', { at: [2, 2], visits: 0 });

    // Assert
    expect(created).toMatchObject({ ok: true, value: { type: 'shop', visits: 7 } });
    expect(replaced).toMatchObject({ ok: true, value: { _id: 'shop-1', visits: 0 } });
    expect(refused).toMatchObject({ ok: false, error: { kind: 'duplicate-key' } });
    expect(await read()).toHaveLength(3);
    expect(await read()).toContainEqual(PARK);
  });

  it('should keep $geoNear at the start of a pipeline', async () => {
    // Arrange
    const { collection, shops } = await setup('variant-geo');
    await collection.createIndex({ at: '2dsphere' });
    const near = { type: 'Point', coordinates: [0, 0] };

    // Act
    const result = await shops.aggregate(
      [{ $geoNear: { near, distanceField: 'distance' } }],
      z.object({ _id: z.string() }),
    );

    // Assert
    expect(result).toStrictEqual({ ok: true, value: [{ _id: 'shop-1' }] });
  });

  it('should read only its variant inside a session', async () => {
    // Arrange
    const { shops } = await setup('variant-session');
    const sessions: unknown[] = [];
    const record = ({ command }: CommandStartedEvent) => sessions.push(command['lsid']?.id);
    client.on('commandStarted', record);
    // The driver 5 does not return the result of the function given to withSession().
    const session = client.startSession();

    // Act
    const found = await shops.session(session).find();
    const id = session.id?.id;
    client.off('commandStarted', record);
    await session.endSession();

    // Assert
    expect(found).toStrictEqual({ ok: true, value: [SHOP] });
    expect(sessions[0]).toStrictEqual(id);
  });
});
