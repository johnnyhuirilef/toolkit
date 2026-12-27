import type { Db } from 'mongodb';
import { ObjectId } from 'mongodb';

export type UserFields = {
  readonly name: string;
  readonly email: string;
  readonly age: number;
  readonly tags: string[];
  readonly address: { readonly city: string; readonly zip: string };
  readonly createdAt: Date;
};

const CITIES = ['Santiago', 'Lima', 'Bogota', 'Quito', 'Montevideo'];
const FIRST_DAY = Date.UTC(2026, 0, 1);
const MINUTE = 60_000;

const range = (length: number): readonly number[] => Array.from({ length }, (_, index) => index);

// Ids and dates come from the position, so every run and every library reads the same documents.
const idOf = (kind: number, position: number): ObjectId =>
  new ObjectId(`${String(kind).padStart(8, '0')}${position.toString(16).padStart(16, '0')}`);

const dateOf = (position: number): Date => new Date(FIRST_DAY + position * MINUTE);

export const userFields = (position: number): UserFields => ({
  name: `User ${String(position)}`,
  email: `user${String(position)}@example.com`,
  age: 18 + (position % 60),
  tags: ['news', 'sports', 'music'].slice(0, 1 + (position % 3)),
  address: { city: CITIES[position % CITIES.length] ?? 'Santiago', zip: String(10_000 + position) },
  createdAt: dateOf(position),
});

const USERS = 5000;
const AUTHORS = 200;
const POSTS = 1000;
const COMMENTS_PER_POST = 30;

export const userId = (position: number): ObjectId => idOf(1, position % USERS);

export const seed = async (database: Db): Promise<void> => {
  const posts = range(POSTS).map((position) => ({
    _id: idOf(2, position),
    title: `Post ${String(position)}`,
    authorId: idOf(1, position % AUTHORS),
  }));
  const comments = posts.flatMap((post, position) =>
    range(COMMENTS_PER_POST).map((offset) => ({
      _id: idOf(3, position * COMMENTS_PER_POST + offset),
      postId: post._id,
      authorId: idOf(1, (position + offset * 7) % AUTHORS),
      text: 'A comment of an ordinary length, as people write them. '.repeat(2),
      createdAt: dateOf(offset),
    })),
  );
  const users = range(USERS).map((position) => ({
    _id: userId(position),
    ...userFields(position),
  }));
  await Promise.all([
    database.collection('users').insertMany(users),
    database.collection('papr_users').insertMany(users),
    database.collection('posts').insertMany(posts),
    database.collection('comments').insertMany(comments),
  ]);
  await Promise.all([
    database.collection('users').createIndex({ 'address.city': 1, 'createdAt': -1 }),
    database.collection('papr_users').createIndex({ 'address.city': 1, 'createdAt': -1 }),
    database.collection('comments').createIndex({ postId: 1, createdAt: -1 }),
  ]);
};
