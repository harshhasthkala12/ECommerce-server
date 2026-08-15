import { ConfigService } from '@nestjs/config';
import { MongooseModuleOptions } from '@nestjs/mongoose';

export function createMongooseOptions(
  configService: ConfigService,
): MongooseModuleOptions {
  const environment = configService.getOrThrow<string>('nodeEnv');

  return {
    uri: configService.getOrThrow<string>('database.uri'),
    autoIndex: environment === 'development',
    retryWrites: true,
    retryAttempts: configService.getOrThrow<number>('database.retryAttempts'),
    retryDelay: configService.getOrThrow<number>('database.retryDelayMs'),
    connectTimeoutMS: configService.getOrThrow<number>(
      'database.connectTimeoutMs',
    ),
    socketTimeoutMS: configService.getOrThrow<number>(
      'database.socketTimeoutMs',
    ),
    serverSelectionTimeoutMS: configService.getOrThrow<number>(
      'database.serverSelectionTimeoutMs',
    ),
    minPoolSize: configService.getOrThrow<number>('database.minPoolSize'),
    maxPoolSize: configService.getOrThrow<number>('database.maxPoolSize'),
    maxIdleTimeMS: configService.getOrThrow<number>('database.maxIdleTimeMs'),
    waitQueueTimeoutMS: configService.getOrThrow<number>(
      'database.waitQueueTimeoutMs',
    ),
  };
}
