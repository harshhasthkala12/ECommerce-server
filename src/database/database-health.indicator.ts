import { Injectable } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection, ConnectionStates } from 'mongoose';

export interface DatabaseHealth {
  status: 'up' | 'down';
  responseTimeMs: number;
  message?: string;
}

@Injectable()
export class DatabaseHealthIndicator {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  async check(): Promise<DatabaseHealth> {
    const startedAt = Date.now();

    if (
      this.connection.readyState !== ConnectionStates.connected ||
      !this.connection.db
    ) {
      return {
        status: 'down',
        responseTimeMs: Date.now() - startedAt,
        message: 'Database connection is not ready',
      };
    }

    try {
      await this.connection.db.admin().ping();
      return {
        status: 'up',
        responseTimeMs: Date.now() - startedAt,
      };
    } catch {
      return {
        status: 'down',
        responseTimeMs: Date.now() - startedAt,
        message: 'Database ping failed',
      };
    }
  }
}
