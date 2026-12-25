import { describe, expect, it } from 'vitest';

import { getModelToken } from '../../src';

describe('getModelToken', () => {
  it('should return the default connection token when no connection is given', () => {
    expect(getModelToken('users')).toBe(getModelToken('users', 'default'));
  });

  it('should differ when the same model belongs to another connection', () => {
    expect(getModelToken('users', 'a')).not.toBe(getModelToken('users', 'b'));
  });
});
