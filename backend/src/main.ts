import { NestFactory } from '@nestjs/core';
import { type INestApplication, ValidationPipe } from '@nestjs/common';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import { AppModule } from './app.module.js';

/** §96: interactive API reference at /api/docs (the raw OpenAPI document at /api/docs-json).
 * Request bodies are described by the @nestjs/swagger compiler plugin (nest-cli.json), which reads
 * the DTO classes and their class-validator rules — so the docs can't drift from the code.
 * Off in production unless SWAGGER_ENABLED=true: it lists every endpoint to anyone who asks. */
function setupApiDocs(app: INestApplication) {
  const config = new DocumentBuilder()
    .setTitle('CRM дистрибуции — API')
    .setDescription(
      'Все запросы, кроме /auth/login и /auth/refresh, требуют заголовок Authorization: Bearer <accessToken>. ' +
        'Получите токен через POST /auth/login и нажмите «Authorize».',
    )
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, config);
  document.security = [{ bearer: [] }];
  SwaggerModule.setup('api/docs', app, document, { swaggerOptions: { persistAuthorization: true } });
}

async function bootstrap() {
  const app = await NestFactory.create(AppModule);
  // Content-Disposition carries the file name of templates/exports/reports; without exposing it
  // the browser hides the header from the frontend's fetch().
  app.enableCors({ origin: true, credentials: true, exposedHeaders: ['Content-Disposition'] });
  app.setGlobalPrefix('api/v1');
  app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
  if (process.env.NODE_ENV !== 'production' || process.env.SWAGGER_ENABLED === 'true') setupApiDocs(app);
  await app.listen(process.env.PORT ?? 3000);
}
await bootstrap();
