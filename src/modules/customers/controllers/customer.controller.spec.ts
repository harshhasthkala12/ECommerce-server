import { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { CustomerService } from '../services/customer.service';
import { CustomerController } from './customer.controller';

describe('CustomerController Swagger', () => {
  let app: INestApplication;

  afterEach(async () => app?.close());

  it('generates documentation for every customer and address endpoint', async () => {
    const module = await Test.createTestingModule({
      controllers: [CustomerController],
      providers: [{ provide: CustomerService, useValue: {} }],
    }).compile();
    app = module.createNestApplication();
    await app.init();
    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('test').setVersion('1').build(),
    );
    expect(Object.keys(document.paths)).toEqual(
      expect.arrayContaining([
        '/customers',
        '/customers/{id}',
        '/customers/{customerId}/addresses',
        '/customers/{customerId}/addresses/{addressId}',
        '/customers/{customerId}/addresses/{addressId}/default',
      ]),
    );
    expect(document.paths['/customers']?.post?.tags).toContain(
      'Customers (development only)',
    );
  });
});
