import { describe, expect, it } from 'vitest';

import { TsValidMongoConfigurationError } from '../../src';
import { getCollectionName } from '../../src/collection-name';

describe('getCollectionName', () => {
  // Expected values recorded from ts-valid-mongodb 1.0.0, which named the existing collections.
  it.each([
    { modelName: 'users', collectionName: 'users' },
    { modelName: 'User', collectionName: 'users' },
    { modelName: 'orderItem', collectionName: 'order_items' },
    { modelName: 'HTTPRequest', collectionName: 'http_requests' },
    { modelName: 'category', collectionName: 'categories' },
    { modelName: 'person', collectionName: 'people' },
    { modelName: 'audit-log', collectionName: 'audit_logs' },
    { modelName: 'report2024', collectionName: 'report2024s' },
  ])('should name the collection $collectionName when the model is $modelName', (row) => {
    // Act
    const collectionName = getCollectionName(row.modelName);

    // Assert
    expect(collectionName).toBe(row.collectionName);
  });

  it('should throw when the name has no letters or digits', () => {
    expect(() => getCollectionName('--')).toThrow(TsValidMongoConfigurationError);
  });
});
