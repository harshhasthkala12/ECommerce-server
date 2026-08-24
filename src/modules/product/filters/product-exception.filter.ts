import {
  ArgumentsHost,
  Catch,
  ExceptionFilter,
  HttpException,
  HttpStatus,
} from '@nestjs/common';
import type { Response } from 'express';
import type {
  ProductErrorCode,
  ProductErrorResponse,
} from '../interfaces/product.interface';

@Catch()
export class ProductExceptionFilter implements ExceptionFilter {
  catch(exception: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const status =
      exception instanceof HttpException
        ? exception.getStatus()
        : HttpStatus.INTERNAL_SERVER_ERROR;
    const body: ProductErrorResponse = {
      success: false,
      timestamp: new Date().toISOString(),
      error: {
        code: this.codeFor(status),
        message: this.messageFor(exception, status),
      },
    };
    response.status(status).json(body);
  }

  private codeFor(status: number): ProductErrorCode {
    if (status === HttpStatus.UNAUTHORIZED) return 'UNAUTHORIZED';
    if (status === HttpStatus.NOT_FOUND) return 'PRODUCT_NOT_FOUND';
    if (status === HttpStatus.CONFLICT) return 'PRODUCT_CONFLICT';
    if (status >= 400 && status < 500) return 'VALIDATION_ERROR';
    return 'INTERNAL_SERVER_ERROR';
  }

  private messageFor(exception: unknown, status: number): string {
    if (!(exception instanceof HttpException)) return 'Internal server error';
    const response = exception.getResponse();
    if (typeof response === 'string') return response;
    if (
      typeof response === 'object' &&
      response !== null &&
      'message' in response
    ) {
      const message = response.message;
      return Array.isArray(message) ? message.join(', ') : String(message);
    }
    return status === HttpStatus.INTERNAL_SERVER_ERROR
      ? 'Internal server error'
      : exception.message;
  }
}
