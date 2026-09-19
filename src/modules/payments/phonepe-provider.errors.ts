import { HttpStatus } from '@nestjs/common';
import { ApplicationException } from '../../common/exceptions/application.exception';
import { ERROR_CODES } from '../../common/constants/error-codes.constant';

export function providerHttpError(status: number): ApplicationException {
  if (status >= 400 && status < 500) {
    return new ApplicationException(
      'The payment provider rejected the request.',
      ERROR_CODES.PAYMENT_PROVIDER_REQUEST_ERROR,
      HttpStatus.BAD_GATEWAY,
    );
  }
  return new ApplicationException(
    'The payment provider is unavailable.',
    ERROR_CODES.PAYMENT_PROVIDER_ERROR,
    HttpStatus.BAD_GATEWAY,
  );
}

export function providerTransportError(
  error: unknown,
  signal: AbortSignal,
): ApplicationException {
  if (signal.aborted || hasErrorName(error, 'TimeoutError')) {
    return new ApplicationException(
      'The payment provider request timed out.',
      ERROR_CODES.PAYMENT_PROVIDER_TIMEOUT,
      HttpStatus.GATEWAY_TIMEOUT,
    );
  }
  return new ApplicationException(
    'Could not connect to the payment provider.',
    ERROR_CODES.PAYMENT_PROVIDER_NETWORK_ERROR,
    HttpStatus.BAD_GATEWAY,
  );
}

export function invalidProviderResponse(): ApplicationException {
  return new ApplicationException(
    'The payment provider returned an invalid response.',
    ERROR_CODES.PAYMENT_PROVIDER_RESPONSE_INVALID,
    HttpStatus.BAD_GATEWAY,
  );
}

/** Native fetch exceptions can originate in a different JavaScript realm. */
function hasErrorName(error: unknown, name: string): boolean {
  return (
    typeof error === 'object' &&
    error !== null &&
    'name' in error &&
    error.name === name
  );
}

export function providerBodyError(
  error: unknown,
  signal: AbortSignal,
): ApplicationException {
  return !signal.aborted && hasErrorName(error, 'SyntaxError')
    ? invalidProviderResponse()
    : providerTransportError(error, signal);
}
