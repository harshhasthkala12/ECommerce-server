import { Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { MongooseModule } from '@nestjs/mongoose';
import { Customer, CustomerSchema } from '../customers/schemas/customer.schema';
import { firebaseProviders } from './firebase/firebase.providers';
import {
  FIREBASE_APP,
  FIREBASE_AUTH,
  FIREBASE_STORAGE_BUCKET,
} from './firebase/firebase.constants';
import { FirebaseAuthGuard } from './guards/firebase-auth.guard';
import { AuthenticatedCustomerService } from './services/authenticated-customer.service';
import { FirebaseStorageService } from './services/firebase-storage.service';
import { FirebaseTokenService } from './services/firebase-token.service';
import { OrdersModule } from '../orders/orders.module';

@Module({
  imports: [
    OrdersModule,
    MongooseModule.forFeature([
      { name: Customer.name, schema: CustomerSchema },
    ]),
  ],
  providers: [
    ...firebaseProviders,
    FirebaseTokenService,
    FirebaseStorageService,
    AuthenticatedCustomerService,
    FirebaseAuthGuard,
    { provide: APP_GUARD, useExisting: FirebaseAuthGuard },
  ],
  exports: [
    FirebaseAuthGuard,
    FirebaseTokenService,
    FirebaseStorageService,
    FIREBASE_APP,
    FIREBASE_AUTH,
    FIREBASE_STORAGE_BUCKET,
  ],
})
export class AuthModule {}
