import { Module } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MongooseModule } from '@nestjs/mongoose';
import { createMongooseOptions } from './database.providers';
import { DatabaseHealthIndicator } from './database-health.indicator';
import { DatabaseService } from './database.service';

@Module({
  imports: [
    MongooseModule.forRootAsync({
      inject: [ConfigService],
      useFactory: createMongooseOptions,
    }),
  ],
  providers: [DatabaseService, DatabaseHealthIndicator],
  exports: [MongooseModule, DatabaseService, DatabaseHealthIndicator],
})
export class DatabaseModule {}
