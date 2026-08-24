import { ConfigService } from '@nestjs/config';
import { getApp, getApps, initializeApp, cert } from 'firebase-admin/app';
import type { App } from 'firebase-admin/app';
import { getAuth } from 'firebase-admin/auth';
import type { Auth } from 'firebase-admin/auth';
import type { Bucket } from '@google-cloud/storage';
import { getStorage } from 'firebase-admin/storage';
import {
  FIREBASE_APP,
  FIREBASE_AUTH,
  FIREBASE_STORAGE_BUCKET,
} from './firebase.constants';

export const firebaseProviders = [
  {
    provide: FIREBASE_APP,
    inject: [ConfigService],
    useFactory: (config: ConfigService): App => {
      if (getApps().length > 0) return getApp();
      return initializeApp({
        credential: cert({
          projectId: config.getOrThrow<string>('firebase.projectId'),
          clientEmail: config.getOrThrow<string>('firebase.clientEmail'),
          privateKey: config.getOrThrow<string>('firebase.privateKey'),
        }),
        storageBucket: config.getOrThrow<string>('firebase.storageBucket'),
      });
    },
  },
  {
    provide: FIREBASE_AUTH,
    inject: [FIREBASE_APP],
    useFactory: (app: App): Auth => getAuth(app),
  },
  {
    provide: FIREBASE_STORAGE_BUCKET,
    inject: [FIREBASE_APP],
    useFactory: (app: App): Bucket => getStorage(app).bucket(),
  },
];
