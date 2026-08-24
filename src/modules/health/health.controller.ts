import { Controller, Get, HttpStatus } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ApplicationException } from '../../common/exceptions/application.exception';
import { Public } from '../../common/decorators/public.decorator';
import {
  DatabaseHealth,
  DatabaseHealthIndicator,
} from '../../database/database-health.indicator';

interface HealthStatus {
  status: 'ok';
  uptime: number;
  timestamp: string;
  environment: string;
  database: DatabaseHealth;
}

@Controller('health')
@Public()
export class HealthController {
  constructor(
    private readonly configService: ConfigService,
    private readonly databaseHealth: DatabaseHealthIndicator,
  ) {}

  @Get()
  async check(): Promise<HealthStatus> {
    const database = await this.databaseHealth.check();
    if (database.status === 'down') {
      throw new ApplicationException(
        database.message ?? 'Database is unavailable',
        'DATABASE_UNAVAILABLE',
        HttpStatus.SERVICE_UNAVAILABLE,
      );
    }

    return {
      status: 'ok',
      uptime: process.uptime(),
      timestamp: new Date().toISOString(),
      environment: this.configService.getOrThrow<string>('nodeEnv'),
      database,
    };
  }
}
