import { Test, TestingModule } from '@nestjs/testing';
import { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { App } from 'supertest/types';
import { AppModule } from './../src/app.module';

jest.mock('firebase-admin/app', () => ({
  cert: jest.fn().mockReturnValue({}),
  getApps: jest.fn().mockReturnValue([]),
  getApp: jest.fn().mockReturnValue({}),
  initializeApp: jest.fn().mockReturnValue({}),
}));
jest.mock('firebase-admin/auth', () => ({
  getAuth: jest.fn().mockReturnValue({ verifyIdToken: jest.fn() }),
}));
jest.mock('firebase-admin/storage', () => ({
  getStorage: jest.fn().mockReturnValue({
    bucket: jest.fn().mockReturnValue({ name: 'test-bucket' }),
  }),
}));

interface HealthEnvelope {
  success: boolean;
  timestamp: string;
  data: {
    status: string;
    environment: string;
    timestamp: string;
    uptime: number;
    database: {
      status: string;
      responseTimeMs: number;
    };
  };
}

describe('AppController (e2e)', () => {
  let app: INestApplication<App>;

  beforeEach(async () => {
    const moduleFixture: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    }).compile();

    app = moduleFixture.createNestApplication();
    await app.init();
  });

  afterEach(async () => {
    await app.close();
  });

  it('/health (GET)', () => {
    return request(app.getHttpServer())
      .get('/health')
      .expect(200)
      .expect((response) => {
        const body = response.body as HealthEnvelope;
        expect(body.success).toBe(true);
        expect(body.data.status).toBe('ok');
        expect(typeof body.data.environment).toBe('string');
        expect(typeof body.data.timestamp).toBe('string');
        expect(typeof body.data.uptime).toBe('number');
      });
  });
});
