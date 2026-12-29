import { toDbError } from '@code-lovers/mongo';
import { Injectable } from '@nestjs/common';
import type { HealthIndicatorResult } from '@nestjs/terminus';
import { HealthIndicatorService } from '@nestjs/terminus';
import type { Db } from 'mongodb';
import { tryit } from 'radashi';

import { logFailure } from '../failure-log.js';

const HEALTH_CHECK_FAILED_MESSAGE = 'Database health check failed';

@Injectable()
export class MongoHealthIndicator {
  constructor(private readonly healthIndicatorService: HealthIndicatorService) {}

  async isHealthy(key: string, database: Pick<Db, 'command'>): Promise<HealthIndicatorResult> {
    const indicator = this.healthIndicatorService.check(key);
    const [error] = await tryit(() => database.command({ ping: 1 }))();
    if (error === undefined) return indicator.up();
    const databaseError = toDbError(error);
    logFailure('MongoDB health check failed', databaseError, 'MongoHealthIndicator');
    return indicator.down({ kind: databaseError.kind, message: HEALTH_CHECK_FAILED_MESSAGE });
  }
}
