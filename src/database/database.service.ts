import {
  Injectable,
  Logger,
  OnApplicationShutdown,
  OnModuleInit,
} from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection, ConnectionStates } from 'mongoose';

@Injectable()
export class DatabaseService implements OnModuleInit, OnApplicationShutdown {
  private readonly logger = new Logger(DatabaseService.name);

  constructor(@InjectConnection() private readonly connection: Connection) {}

  onModuleInit(): void {
    this.connection.on('connected', () => this.logger.log('Connected'));
    this.connection.on('disconnected', () => this.logger.warn('Disconnected'));
    this.connection.on('reconnected', () => this.logger.log('Reconnected'));
    this.connection.on('error', (error: Error) =>
      this.logger.error(`Error: ${error.message}`),
    );

    if (this.connection.readyState === ConnectionStates.connected) {
      this.logger.log('Connected');
    }
  }

  async onApplicationShutdown(signal?: string): Promise<void> {
    this.logger.log(`Application Shutdown${signal ? ` (${signal})` : ''}`);

    if (this.connection.readyState !== ConnectionStates.disconnected) {
      await this.connection.close(false);
    }
  }
}
