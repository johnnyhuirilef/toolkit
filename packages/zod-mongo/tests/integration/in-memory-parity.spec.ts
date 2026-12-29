import { randomUUID } from 'node:crypto';

import { MongoDBContainer, type StartedMongoDBContainer } from '@testcontainers/mongodb';
import { BSON, Long, MongoClient, ObjectId } from 'mongodb';
import type { Document } from 'mongodb';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { openCollection } from '../../src/collection-like.js';
import type { CollectionLike, DatabaseLike } from '../../src/collection-like.js';
import { toDbError } from '../../src/errors.js';
import { createInMemoryDatabase } from '../../src/testing/index.js';

const LOW = new ObjectId('650000000000000000000001');
const HIGH = new ObjectId('650000000000000000000002');
const ID = new BSON.UUID('0b4d6cde-6f0b-4b8e-9f0b-0b4d6cde6f0b');
const OTHER_ID = new BSON.UUID('1b4d6cde-6f0b-4b8e-9f0b-0b4d6cde6f0b');
const BIG = Long.fromString('9007199254740993');
const BIGGER = Long.fromString('9007199254740995');
const YESTERDAY = new Date('2026-01-01');
const TODAY = new Date('2026-01-02');

const STORED: readonly Document[] = [
  { _id: 0 },
  { _id: 1, a: null },
  { _id: 2, a: 5, b: { c: 1, d: 2 } },
  { _id: 3, a: 9, b: { d: 2, c: 1 } },
  { _id: 4, a: 'Banana', b: { c: 1 } },
  { _id: 5, a: 'apple' },
  { _id: 6, a: '', list: [] },
  {
    _id: 7,
    a: [5, 20],
    list: [
      { c: 1, d: 1 },
      { c: 2, d: 2 },
    ],
  },
  { _id: 8, a: [6, 9], list: [{ c: 1, d: 2 }, { e: [1, 7] }, { e: [9] }] },
  { _id: 9, a: [[5]], list: [1, 'x', null] },
  { _id: 10, a: LOW },
  { _id: 11, a: HIGH },
  { _id: 12, a: true },
  { _id: 13, a: false },
  { _id: 14, a: YESTERDAY },
  { _id: 15, a: TODAY },
  { _id: 16, a: ID },
  { _id: 17, a: OTHER_ID },
  { _id: 18, a: BIG },
  { _id: 19, a: BIGGER },
  { _id: 20, a: { c: 1, d: 2 } },
  { _id: 21, a: 2.5 },
  { _id: 22, a: [] },
  { _id: 23, a: Number.NaN },
  { _id: 24, a: Infinity },
  { _id: 25, a: -Infinity },
  { _id: 26, a: [Number.NaN, 3] },
];

const FILTERS: Readonly<Record<string, Document>> = {
  'a number': { a: 5 },
  'an item of nested arrays': { a: [5] },
  'null': { a: null },
  'null inside a list': { 'list.c': null },
  'an id': { a: new ObjectId(LOW.toHexString()) },
  'a UUID': { a: new BSON.UUID(ID.toString()) },
  'a big number': { a: BIG },
  'a date': { a: new Date(TODAY) },
  'a subdocument': { b: { c: 1, d: 2 } },
  'a subdocument in another order': { b: { d: 2, c: 1 } },
  'a subdocument of a list': { list: { c: 1, d: 1 } },
  'a path': { 'b.c': 1 },
  'a position': { 'a.1': 20 },
  'a path with a position': { 'list.1.c': 2 },
  'a path that crosses two arrays': { 'list.e': 7 },
  '$eq': { a: { $eq: 9 } },
  '$ne': { a: { $ne: 5 } },
  '$ne of a subdocument': { b: { $ne: { c: 1, d: 2 } } },
  '$ne of null': { a: { $ne: null } },
  '$in': { a: { $in: [5, 'apple', LOW] } },
  '$in with null': { a: { $in: [null] } },
  '$in with a regular expression': { a: { $in: [/^ban/i] } },
  '$in with subdocuments': { b: { $in: [{ c: 1 }, { d: 2, c: 1 }] } },
  '$in with an empty list': { a: { $in: [] } },
  '$in that crosses two arrays': { 'list.e': { $in: [9] } },
  '$nin': { a: { $nin: [5, null] } },
  '$gt a number': { a: { $gt: 5 } },
  '$gte a number': { a: { $gte: 9 } },
  '$lt a number': { a: { $lt: 5 } },
  '$lte a number': { a: { $lte: 5 } },
  '$gt a big number': { a: { $gt: BIG } },
  '$eq NaN': { a: { $eq: Number.NaN } },
  '$ne NaN': { a: { $ne: Number.NaN } },
  '$gt NaN': { a: { $gt: Number.NaN } },
  '$gte NaN': { a: { $gte: Number.NaN } },
  '$lt NaN': { a: { $lt: Number.NaN } },
  '$lte NaN': { a: { $lte: Number.NaN } },
  '$eq Infinity': { a: { $eq: Infinity } },
  '$ne Infinity': { a: { $ne: Infinity } },
  '$gt Infinity': { a: { $gt: Infinity } },
  '$gte Infinity': { a: { $gte: Infinity } },
  '$lt Infinity': { a: { $lt: Infinity } },
  '$lte Infinity': { a: { $lte: Infinity } },
  '$eq -Infinity': { a: { $eq: -Infinity } },
  '$ne -Infinity': { a: { $ne: -Infinity } },
  '$gt -Infinity': { a: { $gt: -Infinity } },
  '$gte -Infinity': { a: { $gte: -Infinity } },
  '$lt -Infinity': { a: { $lt: -Infinity } },
  '$lte -Infinity': { a: { $lte: -Infinity } },
  '$gt a text': { a: { $gt: 'Z' } },
  '$gt an id': { a: { $gt: LOW } },
  '$gte a UUID': { a: { $gte: OTHER_ID } },
  '$lt a date': { a: { $lt: TODAY } },
  '$gt a boolean': { a: { $gt: false } },
  '$gte null': { a: { $gte: null } },
  '$gt a subdocument': { b: { $gt: { c: 1 } } },
  '$gt that crosses two arrays': { 'list.e': { $gt: 8 } },
  'a range': { a: { $gt: 6, $lt: 9 } },
  '$elemMatch of subdocuments': { list: { $elemMatch: { c: 1, d: 2 } } },
  '$elemMatch of values': { a: { $elemMatch: { $gt: 6, $lt: 10 } } },
  '$all': { a: { $all: [6, 9] } },
  '$size': { a: { $size: 2 } },
  '$exists: true': { a: { $exists: true } },
  '$exists: false': { a: { $exists: false } },
  '$type string': { a: { $type: 'string' } },
  '$type objectId': { a: { $type: 'objectId' } },
  '$type number': { a: { $type: 'number' } },
  '$type array': { a: { $type: 'array' } },
  '$type bool': { a: { $type: 'bool' } },
  '$type date': { a: { $type: 'date' } },
  '$type object': { a: { $type: 'object' } },
  '$type null': { a: { $type: 'null' } },
  '$not': { a: { $not: { $gt: 5 } } },
  '$not of a regular expression': { a: { $not: /^B/ } },
  'a regular expression': { a: /AN/i },
  '$regex with options': { a: { $regex: '^APP', $options: 'i' } },
  '$mod': { a: { $mod: [5, 0], $lt: 100 } },
  '$and': { $and: [{ a: { $gt: 1 } }, { 'b.c': 1 }] },
  '$or': { $or: [{ a: 5 }, { 'b.c': 1 }] },
  '$nor': { $nor: [{ a: { $exists: true } }, { _id: 1 }] },
  '$expr of a number': { $expr: { $eq: ['$b.c', 1] } },
  '$expr of an id': { $expr: { $eq: ['$a', LOW] } },
  'an unknown operator': { a: { $nope: 1 } },
  'a list of subdocuments': {
    list: [
      { c: 1, d: 1 },
      { c: 2, d: 2 },
    ],
  },
  'a list of subdocuments in another order': {
    list: [
      { d: 1, c: 1 },
      { c: 2, d: 2 },
    ],
  },
  'an empty list': { a: [] },
  'a list': { a: [5, 20] },
  '$in with a list': { a: { $in: [[5, 20], 9] } },
  '$all with subdocuments': { list: { $all: [{ c: 1, d: 1 }] } },
  '$all with subdocuments in another order': { list: { $all: [{ d: 1, c: 1 }] } },
  '$all, empty': { a: { $all: [] } },
  '$or, empty': { $or: [] },
  '$and, empty': { $and: [] },
  '$not, empty': { a: { $not: {} } },
  '$size of a text': { a: { $size: '2' } },
  '$size: 0': { a: { $size: 0 } },
  '$ne of a list': { a: { $ne: [5, 20] } },
  '$mod of big numbers': { a: { $mod: [5, 0] } },
  '$in with a regular expression and a subdocument': { a: { $in: [{ c: 1, d: 2 }, /an/] } },
  '$nin with a regular expression and a subdocument': { a: { $nin: [{ c: 1, d: 2 }, /an/] } },
  '$ne of a regular expression': { a: { $ne: /an/ } },
  '$expr of an empty text': { $expr: '$a' },
  '$comment': { a: 5, $comment: 'why' },
  '$expr, greater than a missing value': { $expr: { $gt: ['$a', '$nope'] } },
  '$expr, a comparison between types': { $expr: { $lt: ['$a', 'b'] } },
};

const SORTS: Readonly<Record<string, Document>> = {
  'every type, ascending': { a: 1, _id: 1 },
  'every type, descending': { a: -1, _id: 1 },
  'a path in a list': { 'list.c': 1, '_id': 1 },
  'a path in a list, descending': { 'list.c': -1, '_id': 1 },
  'a subdocument': { b: 1, _id: -1 },
};

const PROJECTIONS: Readonly<Record<string, Document>> = {
  'included': { a: true },
  'included without _id': { a: true, _id: false },
  'excluded': { a: false, _id: true },
  'excluded without _id': { a: false, _id: false },
  'only _id': { _id: true },
  'without _id': { _id: false },
  'included inside lists': { 'list.c': true, 'b.d': true },
  'excluded inside lists': { 'list.c': false, 'b.d': false },
};

const UPDATES: Readonly<Record<string, Document | Document[]>> = {
  '$set': { $set: { a: 1 } },
  '$set of a path': { $set: { 'b.new.deep': 1 } },
  '$set of the same value': { $set: { a: 5 } },
  '$set of undefined': { $set: { a: undefined } },
  '$unset': { $unset: { b: '' } },
  '$inc': { $inc: { _version: 1 } },
  '$inc of a text': { $inc: { a: 1 } },
  '$push': { $push: { list: 9 } },
  '$push of several': { $push: { list: { $each: [8, 9] } } },
  '$addToSet': { $addToSet: { list: { c: 1, d: 1 } } },
  '$pull': { $pull: { list: { c: 1 } } },
  '$pull of values': { $pull: { list: { $in: [1, 'x'] } } },
  '$min': { $min: { a: 3 } },
  '$rename': { $rename: { b: 'z' } },
  '$setOnInsert': { $setOnInsert: { a: 1 } },
  'a pipeline': [{ $set: { copyOfB: '$b' } }, { $unset: 'b' }],
  'a new _id': { $set: { _id: 100 } },
  'an unknown operator': { $nope: { a: 1 } },
  'nothing': {},
  'an empty $set': { $set: {} },
  'several new fields': { $set: { 'z': 1, 'd': 2, 'b.z': 1, 'b.a': 2 } },
  '$set through a number': { $set: { 'a.x': 1 } },
  '$unset through a number': { $unset: { 'a.x': '' } },
  '$pull through a number': { $pull: { 'a.x': 1 } },
  '$pop through a number': { $pop: { 'a.x': 1 } },
  '$unset of a missing path': { $unset: { 'n.x.y': '' } },
  '$pull of a missing path': { $pull: { 'n.x': 1 } },
  '$inc of a missing path': { $inc: { 'n.x': 2 } },
  '$inc with a text': { $inc: { a: 'x' } },
  '$mul of a missing field': { $mul: { n: 2 } },
  '$mul': { $mul: { a: 3 } },
  '$max': { $max: { a: 30 } },
  '$max of another type': { $max: { a: 'x' } },
  '$min with NaN': { $min: { a: Number.NaN } },
  '$max with Infinity': { $max: { a: Infinity } },
  '$min of a missing field': { $min: { n: 3 } },
  '$push to a number': { $push: { a: 1 } },
  '$push to a missing path': { $push: { 'n.l': 1 } },
  '$addToSet to a number': { $addToSet: { a: 1 } },
  '$pull from a number': { $pull: { a: 1 } },
  '$pop from a number': { $pop: { a: 1 } },
  '$rename of a missing field': { $rename: { nope: 'z' } },
  '$rename over another field': { $rename: { a: 'b' } },
  'a conflict': { $set: { a: 1 }, $inc: { a: 1 } },
  'a conflict with a nested field': { $set: { 'b': 1, 'b.c': 1 } },
  'a field without an operator': { a: 1 },
  'an empty field name': { $set: { 'b.': 1 } },
  '$addToSet with another modifier': { $addToSet: { list: { $each: [1], $slice: 1 } } },
  'a pipeline that replaces': [{ $replaceWith: { $mergeObjects: ['$$ROOT', { a: 1 }] } }],
  'a pipeline with a stage that cannot update': [{ $match: { a: 1 } }],
};

const STORED_LISTS: readonly Document[] = [
  { _id: 1, l: [1, 2, 3, 2] },
  {
    _id: 2,
    l: [
      { k: 'a', v: 1 },
      { v: 2, k: 'b' },
      { k: 'a', v: 3 },
    ],
  },
  { _id: 3, l: [] },
  { _id: 4 },
  { _id: 5, l: null },
  { _id: 6, l: [1, { k: 'a', v: 1 }, 'x', null] },
];

const LIST_UPDATES: Readonly<Record<string, Document>> = {
  '$inc with NaN': { $inc: { n: Number.NaN } },
  '$mul with NaN': { $mul: { n: Number.NaN } },
  '$push': { $push: { l: { k: 'z' } } },
  '$push at a position': { $push: { l: { $each: [7, 8], $position: 1 } } },
  '$push at the end, backwards': { $push: { l: { $each: [7], $position: -1 } } },
  '$push with a last slice': { $push: { l: { $each: [7, 8], $slice: -3 } } },
  '$push with a first slice': { $push: { l: { $each: [7, 8], $slice: 2 } } },
  '$addToSet': { $addToSet: { l: { k: 'a', v: 1 } } },
  '$addToSet in another order': { $addToSet: { l: { v: 1, k: 'a' } } },
  '$addToSet of several': { $addToSet: { l: { $each: [1, 9, 9] } } },
  '$pull of a value': { $pull: { l: 2 } },
  '$pull with a condition': { $pull: { l: { k: 'a' } } },
  '$pull with two conditions': { $pull: { l: { k: 'a', v: { $gt: 1 } } } },
  '$pull with an operator': { $pull: { l: { $gte: 2 } } },
  '$pull with $not': { $pull: { l: { $not: { $gt: 2 } } } },
  '$pull of null': { $pull: { l: null } },
  '$pullAll': { $pullAll: { l: [2, { k: 'a', v: 1 }] } },
  '$pullAll in another order': { $pullAll: { l: [{ v: 1, k: 'a' }] } },
  '$pop the last': { $pop: { l: 1 } },
  '$pop the first': { $pop: { l: -1 } },
  '$set of a position': { $set: { 'l.1': 9 } },
  '$set of a position beyond the end': { $set: { 'l.6': 9 } },
  '$unset of a position': { $unset: { 'l.0': '' } },
  '$set inside a position': { $set: { 'l.1.v': 9 } },
  '$set of a field of a list': { $set: { 'l.v': 9 } },
  '$unset of a field of a list': { $unset: { 'l.v': '' } },
  '$inc of every item': { $inc: { 'l.$[]': 1 } },
  '$set in every item': { $set: { 'l.$[].v': 9 } },
};

const PIPELINES: Readonly<Record<string, Document[]>> = {
  'sum and average with NaN': [
    { $match: { _id: { $in: [2, 3, 23] } } },
    { $group: { _id: null, total: { $sum: '$a' }, average: { $avg: '$a' } } },
  ],
  'join by a field': [
    { $lookup: { from: 'items', localField: 'a', foreignField: 'a', as: 'same' } },
    { $project: { ids: '$same._id' } },
    { $sort: { _id: 1 } },
  ],
  'join by a field, with a pipeline': [
    {
      $lookup: {
        from: 'items',
        localField: 'b.c',
        foreignField: 'list.c',
        pipeline: [{ $match: { _id: { $gt: 7 } } }, { $project: { a: 1 } }],
        as: 'found',
      },
    },
    { $sort: { _id: 1 } },
  ],
  'join with variables': [
    { $match: { _id: 2 } },
    {
      $lookup: {
        from: 'items',
        let: { mine: '$a' },
        pipeline: [{ $match: { $expr: { $eq: ['$a', '$$mine'] } } }],
        as: 'found',
      },
    },
  ],
  'group and count': [
    { $group: { _id: '$b.c', total: { $sum: 1 }, last: { $max: '$_id' } } },
    { $sort: { _id: 1 } },
  ],
  'unwind': [{ $unwind: '$list' }, { $match: { 'list.c': 1 } }, { $sort: { _id: 1 } }],
  'count': [{ $match: { a: { $exists: true } } }, { $count: 'total' }],
  'count nothing': [{ $match: { a: 'nope' } }, { $count: 'total' }],
  'group nothing': [{ $match: { a: 'nope' } }, { $group: { _id: null, total: { $sum: 1 } } }],
  'group by a subdocument': [
    { $sort: { _id: 1 } },
    { $group: { _id: '$b', ids: { $push: '$_id' } } },
    { $sort: { ids: 1 } },
  ],
  'group by several': [
    { $sort: { _id: 1 } },
    { $group: { _id: { c: '$b.c', nope: '$nope' }, ids: { $push: '$_id' } } },
    { $sort: { ids: 1 } },
  ],
  'group every value': [
    { $sort: { _id: 1 } },
    {
      $group: {
        _id: { $gt: ['$_id', 10] },
        values: { $push: '$a' },
        min: { $min: '$a' },
        max: { $max: '$a' },
        first: { $first: '$a' },
        last: { $last: '$a' },
        average: { $avg: '$_id' },
        noAverage: { $avg: '$nope' },
        sum: { $sum: '$b.c' },
        noSum: { $sum: '$nope' },
        count: { $count: {} },
      },
    },
    { $sort: { _id: 1 } },
  ],
  '$addToSet of one value': [{ $group: { _id: null, all: { $addToSet: '$b.c' } } }],
  '$addToSet counts the order of fields': [
    { $group: { _id: null, all: { $addToSet: '$b' } } },
    { $project: { size: { $size: '$all' } } },
  ],
  'unwind with every option': [
    { $sort: { _id: 1 } },
    { $unwind: { path: '$list', includeArrayIndex: 'at', preserveNullAndEmptyArrays: true } },
  ],
  'unwind a value': [{ $sort: { _id: 1 } }, { $unwind: '$b.c' }],
  'facet': [
    {
      $facet: {
        page: [{ $sort: { _id: 1 } }, { $skip: 1 }, { $limit: 2 }],
        total: [{ $count: 'n' }],
        none: [{ $match: { a: 'nope' } }, { $count: 'n' }],
      },
    },
  ],
  'limit 0': [{ $limit: 0 }],
  'set a field': [{ $sort: { _id: 1 } }, { $set: { x: '$b.c', y: 1 } }],
  'set a missing field': [{ $sort: { _id: 1 } }, { $set: { a: '$nope' } }],
  'set a new subdocument': [
    { $sort: { _id: 1 } },
    { $set: { x: { y: '$b.c', z: { w: '$nope' } } } },
  ],
  'project nothing': [{ $project: {} }],
  'group without _id': [{ $group: { total: { $sum: 1 } } }],
  'count in an invalid name': [{ $count: '$x' }],
  'facet inside a facet': [{ $facet: { x: [{ $facet: { y: [{ $count: 'n' }] } }] } }],
  'set a literal subdocument': [{ $sort: { _id: 1 } }, { $set: { x: { $literal: { y: 1 } } } }],
  'unset inside a list': [{ $sort: { _id: 1 } }, { $unset: ['list.c', 'b.c'] }],
  'replace the root': [
    { $match: { b: { $type: 'object' } } },
    { $sort: { _id: 1 } },
    { $replaceRoot: { newRoot: '$b' } },
  ],
  'replace with a missing root': [{ $replaceWith: '$b' }],
  'join, unwind and group': [
    { $lookup: { from: 'items', localField: 'b.c', foreignField: 'b.c', as: 'x' } },
    { $unwind: '$x' },
    { $group: { _id: '$x._id', times: { $sum: 1 } } },
    { $sort: { _id: 1 } },
  ],
  'join inside a join': [
    { $match: { _id: { $in: [2, 4] } } },
    { $sort: { _id: 1 } },
    {
      $lookup: {
        from: 'items',
        localField: 'b.c',
        foreignField: 'b.c',
        as: 'x',
        pipeline: [
          { $sort: { _id: 1 } },
          { $lookup: { from: 'items', localField: 'a', foreignField: 'a', as: 'y' } },
          { $project: { 'y._id': true } },
        ],
      },
    },
  ],
  'project a nested field': [{ $sort: { _id: 1 } }, { $project: { b: { c: 1 } } }],
  'project a nested computed field': [{ $sort: { _id: 1 } }, { $project: { x: { y: '$a' } } }],
  'project a computed _id': [{ $sort: { _id: 1 } }, { $project: { _id: '$b.c', a: 1 } }],
};

const EXPRESSIONS: Readonly<Record<string, unknown>> = {
  'a missing field': '$nope',
  'a path in a list': '$list.c',
  'a list with a missing field': ['$nope', 1],
  'an object with a missing field': { x: '$nope', y: 1 },
  '$eq null': { $eq: ['$a', null] },
  '$eq a missing field': { $eq: ['$a', '$nope'] },
  '$eq a subdocument': { $eq: ['$b', { $literal: { c: 1, d: 2 } }] },
  '$ne': { $ne: ['$a', 5] },
  '$gt null': { $gt: ['$a', null] },
  '$gte a number': { $gte: ['$a', 5] },
  '$eq NaN': { $eq: ['$a', Number.NaN] },
  '$ne NaN': { $ne: ['$a', Number.NaN] },
  '$gt NaN': { $gt: ['$a', Number.NaN] },
  '$gte NaN': { $gte: ['$a', Number.NaN] },
  '$lt NaN': { $lt: ['$a', Number.NaN] },
  '$lte NaN': { $lte: ['$a', Number.NaN] },
  '$eq Infinity': { $eq: ['$a', Infinity] },
  '$ne Infinity': { $ne: ['$a', Infinity] },
  '$gt Infinity': { $gt: ['$a', Infinity] },
  '$gte Infinity': { $gte: ['$a', Infinity] },
  '$lt Infinity': { $lt: ['$a', Infinity] },
  '$lte Infinity': { $lte: ['$a', Infinity] },
  '$eq -Infinity': { $eq: ['$a', -Infinity] },
  '$ne -Infinity': { $ne: ['$a', -Infinity] },
  '$gt -Infinity': { $gt: ['$a', -Infinity] },
  '$gte -Infinity': { $gte: ['$a', -Infinity] },
  '$lt -Infinity': { $lt: ['$a', -Infinity] },
  '$lte -Infinity': { $lte: ['$a', -Infinity] },
  '$in with NaN': { $in: ['$a', [Number.NaN]] },
  '$in with Infinity': { $in: ['$a', [Infinity]] },
  '$in with -Infinity': { $in: ['$a', [-Infinity]] },
  '$lt a list': { $lt: ['$a', [6]] },
  '$lte a date': { $lte: ['$a', TODAY] },
  '$in': { $in: ['$a', [5, 'apple', null]] },
  '$in of a field that is not a list': { $in: [1, '$a'] },
  '$and': { $and: ['$a', true] },
  '$or': { $or: ['$a', false] },
  '$not': { $not: ['$a'] },
  '$cond': { $cond: ['$a', 'yes', 'no'] },
  '$cond of a missing value': { $cond: [true, '$nope', 'no'] },
  '$ifNull': { $ifNull: ['$a', 'none'] },
  '$ifNull of several': { $ifNull: ['$nope', '$a', 'none'] },
  '$literal': { $literal: '$a' },
  '$add': { $add: ['$b.c', 1] },
  '$add of any type': { $add: ['$a', 1] },
  '$subtract': { $subtract: ['$b.c', 1] },
  '$subtract of any type': { $subtract: ['$a', 1] },
  '$multiply': { $multiply: ['$b.c', 2] },
  '$multiply with a null': { $multiply: ['$a', null] },
  '$multiply of any type': { $multiply: ['$a', 2] },
  '$concat': { $concat: ['x', '$nope'] },
  '$concat of two': { $concat: ['x', 'y'] },
  '$concat of any type': { $concat: ['x', '$a'] },
  '$size of any type': { $size: '$list' },
  '$size of a list': { $size: { $ifNull: ['$list', []] } },
  '$isArray': { $isArray: '$a' },
  '$first': { $first: '$list' },
  '$last': { $last: '$list' },
  '$first of any type': { $first: '$a' },
  '$arrayElemAt': { $arrayElemAt: ['$list', 1] },
  '$arrayElemAt, backwards': { $arrayElemAt: ['$list', -1] },
  '$arrayElemAt, outside': { $arrayElemAt: ['$list', 9] },
  '$slice': { $slice: ['$list', 1] },
  '$slice, backwards': { $slice: ['$list', -2] },
  '$slice of the middle': { $slice: ['$list', 1, 1] },
  '$concatArrays': { $concatArrays: ['$list', [1]] },
  '$filter': { $filter: { input: '$list', as: 'i', cond: { $eq: ['$$i.c', 1] } } },
  '$filter with a limit': { $filter: { input: '$list', cond: '$$this', limit: 1 } },
  '$map': { $map: { input: '$list', as: 'i', in: '$$i.c' } },
  '$mergeObjects': { $mergeObjects: ['$b', { z: 1 }] },
  '$mergeObjects of any type': { $mergeObjects: ['$a', { z: 1 }] },
  '$allElementsTrue': { $allElementsTrue: [{ $ifNull: ['$list', []] }] },
};

// One document of each shape.
const EXPRESSION_IDS = [0, 1, 2, 3, 6, 7, 8, 9, 12, 13, 14, 21, 22, 23, 24, 25, 26];

// A Decimal128 or a big number is not here: the in-memory database refuses to calculate with them.
const OPERANDS: readonly unknown[] = [
  null,
  '$nope',
  'x',
  '',
  2,
  Number.NaN,
  true,
  TODAY,
  { $literal: { a: 1 } },
  { $literal: [1] },
];

const OPERAND_LISTS: readonly (readonly unknown[])[] = [
  ...OPERANDS.map((operand) => [operand]),
  ...OPERANDS.flatMap((left) => OPERANDS.map((right) => [left, right])),
  [2, 'x', null],
  [2, null, 'x'],
  [{ $literal: [1] }, 1, null],
];

/** What a call gives: its value, or the kind of its error. The text of an error can differ. */
const outcomeOf = async (operation: () => Promise<unknown>): Promise<unknown> => {
  try {
    return { value: await operation() };
  } catch (error) {
    return { error: toDbError(error).kind };
  }
};

const runIn = async (
  database: DatabaseLike,
  operation: (items: CollectionLike<Document>) => Promise<unknown>,
  stored: readonly Document[],
) => {
  const items = openCollection<Document>(database, 'items');
  await items.insertMany(stored.map((document) => ({ ...document })));
  const outcome = await outcomeOf(() => operation(items));
  return { outcome, stored: await items.find({}, { sort: { _id: 1 } }).toArray() };
};

describe('the in-memory database gives the same as MongoDB', () => {
  let container: StartedMongoDBContainer;
  let client: MongoClient;
  const memory = createInMemoryDatabase();

  beforeAll(async () => {
    container = await new MongoDBContainer('mongo:7').start();
    client = new MongoClient(container.getConnectionString(), { directConnection: true });
    await client.connect();
    for (const database of [memory, client.db('expressions')])
      await openCollection<Document>(database, 'items').insertMany(
        STORED.map((document) => ({ ...document })),
      );
  }, 90_000);

  afterAll(async () => {
    await client.close();
    await container.stop();
  });

  const compare = async (
    operation: (items: CollectionLike<Document>) => Promise<unknown>,
    stored: readonly Document[] = STORED,
  ) => {
    const database = client.db(randomUUID());
    const [inMemory, inMongo] = await Promise.all([
      runIn(createInMemoryDatabase(), operation, stored),
      runIn(database, operation, stored),
    ]);
    await database.dropDatabase();
    // As text too, because toStrictEqual ignores the order of the fields.
    return {
      inMemory: { ...inMemory, text: BSON.EJSON.stringify(inMemory) },
      inMongo: { ...inMongo, text: BSON.EJSON.stringify(inMongo) },
    };
  };

  const compareExpression = async (_id: number, expression: unknown) => {
    const pipeline = [{ $match: { _id } }, { $project: { x: expression } }];
    const run = (database: DatabaseLike) =>
      outcomeOf(() => openCollection<Document>(database, 'items').aggregate(pipeline).toArray());
    const [inMemory, inMongo] = await Promise.all([run(memory), run(client.db('expressions'))]);
    return {
      inMemory: { inMemory, text: BSON.EJSON.stringify(inMemory) },
      inMongo: { inMemory: inMongo, text: BSON.EJSON.stringify(inMongo) },
    };
  };

  it.each(Object.entries(FILTERS))('should filter by %s', async (_, filter) => {
    const { inMemory, inMongo } = await compare((items) =>
      // eslint-disable-next-line unicorn/no-array-callback-reference, unicorn/no-array-method-this-argument -- a collection, not an array
      items.find(filter, { sort: { _id: 1 }, projection: { _id: true } }).toArray(),
    );
    expect(inMemory).toStrictEqual(inMongo);
  });

  it.each(Object.entries(SORTS))('should sort by %s', async (_, sort) => {
    const { inMemory, inMongo } = await compare((items) =>
      items.find({}, { sort, projection: { _id: true } }).toArray(),
    );
    expect(inMemory).toStrictEqual(inMongo);
  });

  it.each(Object.entries(PROJECTIONS))('should give fields %s', async (_, projection) => {
    const { inMemory, inMongo } = await compare((items) =>
      items.find({}, { sort: { _id: 1 }, projection }).toArray(),
    );
    expect(inMemory).toStrictEqual(inMongo);
  });

  it.each(Object.entries(UPDATES))('should update with %s', async (_, update) => {
    const { inMemory, inMongo } = await compare(async (items) => {
      const { modifiedCount } = await items.updateMany({ _id: 2 }, update);
      return modifiedCount;
    });
    expect(inMemory).toStrictEqual(inMongo);
  });

  it.each(
    Object.entries(LIST_UPDATES).flatMap(([name, update]) =>
      STORED_LISTS.map(({ _id }) => [name, Number(_id), update] as const),
    ),
  )('should update a list with %s, document %i', async (_, _id, update) => {
    const { inMemory, inMongo } = await compare(async (items) => {
      const { modifiedCount } = await items.updateMany({ _id }, update);
      return modifiedCount;
    }, STORED_LISTS);
    expect(inMemory).toStrictEqual(inMongo);
  });

  it.each([
    ['a filter', { $set: { 'l.$[i].v': 9 } }, [{ 'i.k': 'a' }]],
    ['a filter with operators', { $inc: { 'l.$[i].v': 1 } }, [{ 'i.v': { $gte: 2 } }]],
    ['two filters with one name', { $set: { 'l.$[i].v': 9 } }, [{ 'i.k': 'a' }, { 'i.v': 1 }]],
    ['a filter that is not used', { $set: { z: 9 } }, [{ 'i.k': 'a' }]],
    ['a filter that is not given', { $set: { 'l.$[i].v': 9 } }, []],
  ])('should update a list through %s', async (_, update, arrayFilters) => {
    const { inMemory, inMongo } = await compare(async (items) => {
      const { modifiedCount } = await items.updateMany({ _id: 2 }, update, { arrayFilters });
      return modifiedCount;
    }, STORED_LISTS);
    expect(inMemory).toStrictEqual(inMongo);
  });

  it('should keep the changes made before the one that fails', async () => {
    const { inMemory, inMongo } = await compare(
      async (items) => {
        await items.createIndexes([{ key: { n: 1 }, unique: true }]);
        await items.updateMany({}, { $inc: { n: 1 } });
      },
      [
        { _id: 1, n: 1 },
        { _id: 2, n: 5 },
        { _id: 3, n: 6 },
      ],
    );
    expect(inMemory).toStrictEqual(inMongo);
  });

  it.each([
    ['nothing', []],
    ['a list as _id', [{ _id: [1] }]],
    ['a repeated _id', [{ _id: 100 }, { _id: 100 }]],
  ])('should refuse to insert %s', async (_, documents) => {
    const { inMemory, inMongo } = await compare(async (items) => {
      await items.insertMany(documents.map((document) => ({ ...document })));
    });
    expect(inMemory).toStrictEqual(inMongo);
  });

  it.each([
    ['$eq', { _id: { $eq: 7 } }],
    ['$in with one', { _id: { $in: [7] } }],
    ['$in with several', { _id: { $in: [7, 8] } }],
    ['$all with one', { _id: { $all: [7] } }],
    ['$or with one', { $or: [{ _id: 7 }] }],
    ['$and', { $and: [{ _id: { $in: [7] } }, { n: 1 }] }],
    ['two values', { _id: 7, $and: [{ _id: 8 }] }],
  ])('should take the _id of an upsert from %s', async (_, filter) => {
    const { inMemory, inMongo } = await compare(
      async (items) => {
        const options = { upsert: true } as const;
        await items.findOneAndUpdate(filter, { $set: { n: 1 } }, options);
        return items.countDocuments({ _id: 7 });
      },
      [{ _id: 1 }],
    );
    expect(inMemory.outcome).toStrictEqual(inMongo.outcome);
  });

  it.each(
    Object.entries(EXPRESSIONS).flatMap(([name, expression]) =>
      EXPRESSION_IDS.map((_id) => [name, _id, expression] as const),
    ),
  )('should evaluate %s, document %i', async (_, _id, expression) => {
    const { inMemory, inMongo } = await compareExpression(_id, expression);
    expect(inMemory).toStrictEqual(inMongo);
  });

  it.each(Object.entries(PIPELINES))('should aggregate: %s', async (_, pipeline) => {
    const { inMemory, inMongo } = await compare((items) => items.aggregate(pipeline).toArray());
    expect(inMemory).toStrictEqual(inMongo);
  });

  it.each([
    '$add',
    '$arrayElemAt',
    '$concat',
    '$concatArrays',
    '$ifNull',
    '$multiply',
    '$slice',
    '$subtract',
  ])('should give the same for %s with operands of every type', async (operator) => {
    const { inMemory, inMongo } = await compare((items) =>
      Promise.all(
        OPERAND_LISTS.map(async (operands) => ({
          operands,
          outcome: await outcomeOf(() =>
            items
              .aggregate([{ $match: { _id: 0 } }, { $project: { x: { [operator]: operands } } }])
              .toArray(),
          ),
        })),
      ),
    );
    expect(inMemory).toStrictEqual(inMongo);
  });

  it('should page, count and delete', async () => {
    const { inMemory, inMongo } = await compare(async (items) => [
      await items.find({}, { sort: { _id: -1 }, skip: 3, limit: 2 }).toArray(),
      await items.countDocuments({ a: { $gt: 1 } }),
      await items.countDocuments({}, { limit: 1 }),
      await items.deleteMany({ a: { $type: 'string' } }).then(({ deletedCount }) => deletedCount),
    ]);
    expect(inMemory).toStrictEqual(inMongo);
  });

  it.each([
    ['one field', { key: { code: 1 }, unique: true }, [{ code: 1 }, { code: 2 }, { code: 1 }]],
    ['a missing field', { key: { code: 1 }, unique: true }, [{}, { code: null }]],
    [
      'a sparse index, with null',
      { key: { code: 1 }, unique: true, sparse: true },
      [{ code: null }, { code: null }],
    ],
    [
      'a sparse index of two fields',
      { key: { x: 1, y: 1 }, unique: true, sparse: true },
      [{}, {}, { x: null }, { y: null }],
    ],
    ['zero', { key: { code: 1 }, unique: true }, [{ code: 0 }, { code: -0 }]],
    ['a sparse index', { key: { code: 1 }, unique: true, sparse: true }, [{}, {}, { code: 1 }]],
    [
      'two fields',
      { key: { x: 1, y: 1 }, unique: true },
      [
        { x: 1, y: 1 },
        { x: 1, y: 2 },
      ],
    ],
    ['a list', { key: { tags: 1 }, unique: true }, [{ tags: [1, 2, 2] }, { tags: [2, 3] }]],
    ['two empty lists', { key: { tags: 1 }, unique: true }, [{ tags: [] }, { tags: [] }]],
    ['an empty list and null', { key: { tags: 1 }, unique: true }, [{ tags: [] }, { tags: null }]],
    [
      'a list of subdocuments',
      { key: { 'l.c': 1 }, unique: true },
      [{ l: [{ c: 1 }] }, { l: [{ c: 1 }] }],
    ],
    [
      'a partial index',
      { key: { code: 1 }, unique: true, partialFilterExpression: { active: true } },
      [{ code: 1 }, { code: 1 }, { code: 1, active: true }],
    ],
  ])('should keep a unique index of %s', async (_, description, documents) => {
    const insertAll = async (database: DatabaseLike) => {
      const codes = openCollection<Document>(database, 'codes');
      await codes.createIndexes([description]);
      const outcome = await outcomeOf(async () => {
        await codes.insertMany(documents.map((document, _id) => ({ _id, ...document })));
      });
      return { outcome, stored: await codes.find({}, { sort: { _id: 1 } }).toArray() };
    };
    const database = client.db(randomUUID());

    const inMongo = await insertAll(database);
    await database.dropDatabase();

    expect(await insertAll(createInMemoryDatabase())).toStrictEqual(inMongo);
  });
});
