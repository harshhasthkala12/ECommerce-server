import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { CustomerService } from '../services/customer.service';
import { CustomerController } from './customer.controller';

describe('CustomerController', () => {
  let app: INestApplication;

  afterEach(async () => app?.close());

  it('documents only authenticated self-service routes', async () => {
    const module = await Test.createTestingModule({
      controllers: [CustomerController],
      providers: [{ provide: CustomerService, useValue: {} }],
    }).compile();
    app = module.createNestApplication();
    await app.init();
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder()
        .setTitle('test')
        .setVersion('1')
        .addBearerAuth({ type: 'http', scheme: 'bearer' }, 'firebase-auth')
        .build(),
    );
    expect(Object.keys(document.paths).sort()).toEqual([
      '/customers/me',
      '/customers/me/orders',
    ]);
    expect(document.paths['/customers/me']?.get?.security).toEqual([
      { 'firebase-auth': [] },
    ]);
  });
});
