import { ConsoleLogger, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import compression from 'compression';
import helmet from 'helmet';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module';
import { NestExpressApplication } from '@nestjs/platform-express';
import { configurePaymentBodyParser } from './modules/payments/http/payment-body-parser';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    rawBody: true,
    logger: new ConsoleLogger({ json: process.env.NODE_ENV === 'production' }),
  });
  const configService = app.get(ConfigService);
  const port = configService.getOrThrow<number>('port');
  const allowedOrigins = configService.getOrThrow<string[]>('frontendOrigins');

  app.use(helmet());
  app.use(compression());
  app.enableCors({
    origin: allowedOrigins,
    credentials: true,
  });
  app.enableShutdownHooks();
  configurePaymentBodyParser(app);

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Ecommerce API')
    .setDescription('Public catalog and platform API')
    .setVersion('1.0')
    .addTag(
      'Internal dashboard endpoints',
      'Reserved internal dashboard structure; no routes exposed. Refunds are handled manually through the PhonePe Merchant Dashboard and are not implemented in the server.',
    )
    .addBearerAuth(
      {
        type: 'http',
        scheme: 'bearer',
        bearerFormat: 'Firebase ID token',
        description: 'Firebase ID token from the Firebase Client SDK',
      },
      'firebase-auth',
    )
    .addApiKey(
      {
        type: 'apiKey',
        in: 'header',
        name: 'X-Order-Access-Token',
        description: 'Guest order access credential',
      },
      'order-access-token',
    )
    .build();
  SwaggerModule.setup(
    'docs',
    app,
    SwaggerModule.createDocument(app, swaggerConfig),
  );

  await app.listen(port, '0.0.0.0');
  Logger.log(`Application listening on port ${port}`, 'Bootstrap');
}

void bootstrap();
