import { Test } from '@nestjs/testing';
import { vi, describe, it, expect } from 'vitest';

import { TsValidMongoModule } from '../../src/lib/core/module';
import { TsValidMongoConfigurationError } from '../../src/lib/errors';
import type { TsValidMongoConnectionOptions } from '../../src/lib/interfaces';
import { createMockMongoClient } from '../setup/test-helpers';

describe('TsValidMongoModule', () => {
  describe('Configuration Validation', () => {
    it('should throw ConfigurationError if neither uri nor client provided', async () => {
      // Suppress logs
      vi.spyOn(console, 'error').mockImplementation(vi.fn());

      const invalidOptions = {
        databaseName: 'test_db',
      } as unknown as TsValidMongoConnectionOptions;

      const modulePromise = Test.createTestingModule({
        imports: [TsValidMongoModule.forRoot(invalidOptions)],
      }).compile();

      await expect(modulePromise).rejects.toThrow(TsValidMongoConfigurationError);
    });
  });

  // TODO: Fix mocking of external 'ts-valid-mongodb' library to test successful connection
  describe('Connection Logic', () => {
    it('should resolve the module when a client is provided', async () => {
      const mongoClient = createMockMongoClient();

      const module = await Test.createTestingModule({
        imports: [TsValidMongoModule.forRoot({ mongoClient, databaseName: 'test_db' })],
      }).compile();

      expect(module.get(TsValidMongoModule)).toBeInstanceOf(TsValidMongoModule);
    });
  });
});
