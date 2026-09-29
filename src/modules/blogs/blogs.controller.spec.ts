import { INestApplication } from '@nestjs/common';
import { IS_PUBLIC_KEY } from '../../common/decorators/public.decorator';
import { Test } from '@nestjs/testing';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { BlogsController } from './blogs.controller';
import { BlogsService } from './blogs.service';

describe('BlogsController', () => {
  let app: INestApplication;

  afterEach(async () => app?.close());

  it('exposes exactly the four public customer-facing operations', async () => {
    const module = await Test.createTestingModule({
      controllers: [BlogsController],
      providers: [{ provide: BlogsService, useValue: {} }],
    }).compile();
    app = module.createNestApplication();
    await app.init();

    const document = SwaggerModule.createDocument(
      app,
      new DocumentBuilder().setTitle('test').setVersion('1').build(),
    );

    expect(Reflect.getMetadata(IS_PUBLIC_KEY, BlogsController)).toBe(true);
    expect(Object.keys(document.paths).sort()).toEqual([
      '/blogs',
      '/blogs/{slug}',
      '/blogs/{slug}/comment',
      '/blogs/{slug}/like',
    ]);
    expect(Object.keys(document.paths['/blogs'] ?? {})).toEqual(['get']);
    expect(Object.keys(document.paths['/blogs/{slug}'] ?? {})).toEqual(['get']);
    expect(Object.keys(document.paths['/blogs/{slug}/like'] ?? {})).toEqual([
      'post',
    ]);
    expect(Object.keys(document.paths['/blogs/{slug}/comment'] ?? {})).toEqual([
      'post',
    ]);
  });
});
