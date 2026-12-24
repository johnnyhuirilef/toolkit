import { describe, it, expect, vi } from 'vitest';

import * as healthExports from '../../src/health/index';
import * as packageExports from '../../src/index';

const setup = () => ({ packageExports, healthExports });

describe('package export surface', () => {
  it('does not include DEFAULT_CONNECTION', () => {
    const { packageExports: sut } = setup();

    expect(Object.keys(sut)).not.toContain('DEFAULT_CONNECTION');
  });

  it('exports DEFAULT_CONNECTION_NAME', () => {
    const { packageExports: sut } = setup();

    expect(sut.DEFAULT_CONNECTION_NAME).toBe('default');
  });

  it('should not export the health check, which needs the optional terminus peer', () => {
    const { packageExports: sut } = setup();

    expect(Object.keys(sut)).not.toContain('MongoHealthModule');
    expect(Object.keys(sut)).not.toContain('MongoHealthIndicator');
  });

  it('should export the health check from the health entry point', () => {
    const { healthExports } = setup();

    expect(Object.keys(healthExports).sort()).toStrictEqual([
      'MongoHealthIndicator',
      'MongoHealthModule',
    ]);
  });

  it('should load the root entry point when terminus is not installed', async () => {
    vi.resetModules();
    vi.doMock('@nestjs/terminus', () => {
      throw new Error("Cannot find module '@nestjs/terminus'");
    });

    await expect(import('../../src/index')).resolves.toHaveProperty('MongoModule');

    vi.doUnmock('@nestjs/terminus');
  });
});
