import {
  CallHandler,
  ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { Observable } from 'rxjs';
import { PATH_METADATA } from '@nestjs/common/constants';
import { finalize, tap } from 'rxjs/operators';

@Injectable()
export class RequestLoggingInterceptor implements NestInterceptor {
  private readonly logger = new Logger(RequestLoggingInterceptor.name);

  intercept(context: ExecutionContext, next: CallHandler): Observable<unknown> {
    const request = context.switchToHttp().getRequest<Request>();
    const response = context.switchToHttp().getResponse<Response>();
    const startedAt = Date.now();
    let paymentErrorStatus: number | undefined;
    const controllerPath = Reflect.getMetadata(
      PATH_METADATA,
      context.getClass(),
    ) as unknown;
    const handlerPath = Reflect.getMetadata(
      PATH_METADATA,
      context.getHandler(),
    ) as unknown;

    return next.handle().pipe(
      tap({
        error: (error: unknown) => {
          if (controllerPath === 'payments/phonepe')
            paymentErrorStatus =
              error instanceof HttpException
                ? error.getStatus()
                : HttpStatus.INTERNAL_SERVER_ERROR;
        },
      }),
      finalize(() => {
        if (controllerPath === 'payments/phonepe') {
          // Declared route template excludes query secrets and untrusted path values.
          this.logger.log({
            operation: 'payment.http',
            method: request.method,
            path: `/${controllerPath}/${typeof handlerPath === 'string' ? handlerPath : ''}`,
            statusCode: paymentErrorStatus ?? response.statusCode,
            durationMs: Date.now() - startedAt,
          });
          return;
        }
        this.logger.log(
          `${request.method} ${request.originalUrl} ${response.statusCode} ${Date.now() - startedAt}ms`,
        );
      }),
    );
  }
}
