import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
  Logger,
} from '@nestjs/common';
import { Request, Response } from 'express';
import { ERROR_CODES } from '../constants/error-codes.constant';

interface ErrorDetails {
  message: string | string[];
  errorCode: string;
}

@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger(AllExceptionsFilter.name);

  catch(exception: unknown, host: ArgumentsHost): void {
    const context = host.switchToHttp();
    const response = context.getResponse<Response>();
    const request = context.getRequest<Request>();
    const statusCode =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;
    const details = this.getErrorDetails(exception);

    if (!(exception instanceof HttpException)) {
      if (request.path.toLowerCase().startsWith('/payments/phonepe/')) {
        // Parser failures can precede controllers/interceptors. Never log query tokens or raw stacks.
        this.logger.error({
          operation: 'payment.http.unhandled',
          method: request.method,
          path: '/payments/phonepe',
          statusCode,
          errorCode: ERROR_CODES.INTERNAL_SERVER_ERROR,
        });
      } else {
        this.logger.error(
          `Unhandled error during ${request.method} ${request.originalUrl}`,
          exception instanceof Error ? exception.stack : undefined,
        );
      }
    }

    response.status(statusCode).json({
      success: false,
      timestamp: new Date().toISOString(),
      path: request.originalUrl,
      statusCode,
      message: details.message,
      errorCode: details.errorCode,
    });
  }

  private getErrorDetails(exception: unknown): ErrorDetails {
    if (!(exception instanceof HttpException)) {
      return {
        message: 'Internal server error',
        errorCode: ERROR_CODES.INTERNAL_SERVER_ERROR,
      };
    }

    const response = exception.getResponse();
    if (typeof response === 'string') {
      return { message: response, errorCode: ERROR_CODES.HTTP_ERROR };
    }

    const body = response as Record<string, unknown>;
    const message = body.message;
    const errorCode = body.errorCode;
    return {
      message:
        typeof message === 'string' ||
        (Array.isArray(message) &&
          message.every((item) => typeof item === 'string'))
          ? message
          : exception.message,
      errorCode:
        typeof errorCode === 'string'
          ? errorCode
          : `HTTP_${exception.getStatus()}`,
    };
  }
}
