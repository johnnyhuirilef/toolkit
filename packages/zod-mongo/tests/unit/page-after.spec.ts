import { ObjectId } from 'mongodb';
import { describe, expect, it } from 'vitest';

import { toReadRequest } from '../../src/read-request.js';

const setup = () => ({
  _id: new ObjectId('64b7f0c2a1b2c3d4e5f60718'),
  sort: { createdAt: -1, _id: 1 },
  createdAt: new Date('2026-01-01'),
});

type Refused = {
  readonly scenario: string;
  readonly query: Parameters<typeof toReadRequest>[0];
  readonly message: string;
};

const REFUSED: readonly Refused[] = [
  { scenario: 'the sort is missing', query: { after: { _id: 1 } }, message: 'ends in _id' },
  {
    scenario: 'the first page has no _id in its sort',
    query: { sort: { a: 1 }, after: undefined },
    message: 'ends in _id',
  },
  {
    scenario: '_id is not the last field',
    query: { sort: { _id: 1, a: 1 }, after: { _id: 1, a: 1 } },
    message: 'ends in _id',
  },
  {
    scenario: 'it is combined with skip',
    query: { sort: { _id: 1 }, skip: 5, after: { _id: 1 } },
    message: 'cannot be combined with "skip"',
  },
  {
    scenario: 'the direction is unknown',
    query: { sort: { a: { $meta: 'textScore' }, _id: 1 }, after: { a: 1, _id: 1 } },
    message: 'cannot follow the sort of "a"',
  },
  {
    scenario: 'the sort uses a field of a subdocument',
    query: { sort: { 'a.b': 1, '_id': 1 }, after: { 'a.b': 1, '_id': 1 } },
    message: 'cannot follow the sort of "a.b"',
  },
  {
    scenario: 'after is null',
    query: { sort: { _id: 1 }, after: null },
    message: 'as an object',
  },
  {
    scenario: 'after is an id',
    query: { sort: { _id: 1 }, after: 'some-id' },
    message: 'as an object',
  },
  {
    scenario: 'a value is missing',
    query: { sort: { a: 1, _id: 1 }, after: { _id: 1 } },
    message: 'one value for "a"',
  },
  {
    scenario: 'a value is null',
    query: { sort: { a: 1, _id: 1 }, after: { a: null, _id: 1 } },
    message: 'one value for "a"',
  },
  {
    scenario: 'a value is a list',
    query: { sort: { a: 1, _id: 1 }, after: { a: [1], _id: 1 } },
    message: 'one value for "a"',
  },
  {
    scenario: 'a client sends an operator',
    query: { sort: { _id: 1 }, after: { _id: { $ne: null } } },
    message: 'one value for "_id"',
  },
  {
    scenario: 'a value is inherited',
    query: { sort: { constructor: 1, _id: 1 }, after: { _id: 1 } },
    message: 'one value for "constructor"',
  },
];

describe('toReadRequest', () => {
  it('should ask for what comes after the document, in the direction of each field', () => {
    // Arrange
    const { _id, sort, createdAt } = setup();

    // Act
    const page = toReadRequest({
      sort,
      limit: 2,
      after: { createdAt, _id, title: 'not in the sort' },
    });

    // Assert
    expect(page).toMatchObject({
      sort,
      limit: 2,
      where: {
        $and: [
          { createdAt: { $lte: createdAt } },
          {
            $or: [
              { createdAt: { $lt: createdAt } },
              { createdAt: { $eq: createdAt }, _id: { $gt: _id } },
            ],
          },
        ],
      },
    });
  });

  it('should keep the conditions of the query', () => {
    // Arrange
    const { _id } = setup();

    // Act
    const page = toReadRequest({
      where: { $or: [{ a: 1 }] },
      sort: { _id: 'desc' },
      after: { _id },
    });

    // Assert
    expect(page.where).toStrictEqual({
      $and: [{ $or: [{ a: 1 }] }, { _id: { $lte: _id } }, { $or: [{ _id: { $lt: _id } }] }],
    });
  });

  it('should give the first page when after is undefined', () => {
    // Arrange
    const { sort } = setup();

    // Act
    const page = toReadRequest({ where: { a: 1 }, sort, after: undefined });

    // Assert
    expect(page).toMatchObject({ where: { a: 1 }, sort });
  });

  it.each(REFUSED)('should refuse the page when $scenario', ({ query, message }) => {
    // Act
    const act = () => toReadRequest(query);

    // Assert
    expect(act).toThrow(message);
  });
});
