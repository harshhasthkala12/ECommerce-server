import {
  Body,
  Controller,
  Get,
  Headers,
  HttpException,
  HttpCode,
  HttpStatus,
  Param,
  Post,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiConflictResponse,
  ApiHeader,
  ApiInternalServerErrorResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiResponse,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { Public } from '../../../common/decorators/public.decorator';
import { ApplicationException } from '../../../common/exceptions/application.exception';
import { ERROR_CODES } from '../../../common/constants/error-codes.constant';
import { ORDER_ACCESS_HEADER } from '../../orders/constants/order.constants';
import {
  InitiatePaymentDto,
  PaymentOrderNumberParamDto,
} from '../dto/initiate-payment.dto';
import {
  InitiatePaymentResponseDto,
  PaymentStatusResponseDto,
} from '../dto/payment-status-response.dto';
import { PaymentMapper } from '../mappers/payment.mapper';
import { PaymentService } from '../payment.service';

@ApiTags('Payments')
@ApiHeader({
  name: 'X-Order-Access-Token',
  required: true,
  description:
    'Existing guest scope token. Required even when Firebase Bearer authentication is present.',
})
@ApiBadRequestResponse({
  description:
    'Strict validation failed; client amounts/unknown fields are rejected.',
})
@ApiUnauthorizedResponse({
  description:
    'Missing/malformed guest token or invalid supplied Firebase Authorization header.',
})
@ApiNotFoundResponse({
  description: 'Order absent/outside guest scope, or no payment attempt.',
})
@ApiConflictResponse({
  description:
    'Already paid, non-payable, attempt cap, initiation in progress or persistence conflict.',
})
@ApiUnprocessableEntityResponse({
  description: 'Unsupported payment method or invalid saved amount/identifier.',
})
@ApiResponse({
  status: 502,
  description: 'Provider rejection, availability or response error.',
})
@ApiResponse({
  status: 503,
  description: 'Checkout response temporarily unavailable.',
})
@ApiResponse({
  status: 504,
  description: 'Provider timeout; retry status instead of assuming no payment.',
})
@ApiInternalServerErrorResponse({
  description: 'Unexpected persistence failure.',
})
@Public()
@Controller('payments/phonepe')
export class PaymentController {
  constructor(private readonly payments: PaymentService) {}
  @Post('initiate')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({
    summary: 'Initiate or reuse an authorized PhonePe checkout',
    description:
      'UPI sends the full saved Order amount to PhonePe. Partial COD sends 30%; the remaining 70% is collected on delivery. Standard response envelope applies; this schema describes data only.',
  })
  @ApiBody({ type: InitiatePaymentDto })
  @ApiOkResponse({ type: InitiatePaymentResponseDto })
  async initiate(
    @Body() dto: InitiatePaymentDto,
    @Headers(ORDER_ACCESS_HEADER) token?: string,
  ): Promise<InitiatePaymentResponseDto> {
    return this.safeResponse(async () =>
      PaymentMapper.initiate(
        await this.payments.initiate(dto.orderNumber, token),
      ),
    );
  }
  @Get('status/:orderNumber')
  @ApiParam({
    name: 'orderNumber',
    required: true,
    description:
      'Existing persisted Order number in the authorized guest scope.',
    example: 'ORD-20260918-ABCDEF123456',
    schema: { type: 'string', pattern: '^ORD-\\d{8}-[A-F0-9]{12}$' },
  })
  @ApiOperation({
    summary: 'Read canonical payment state within the existing guest scope',
    description:
      'Reconciles through PaymentService and returns the canonical Order payment status, including partially_paid. Standard response envelope applies; this schema describes data only.',
  })
  @ApiOkResponse({ type: PaymentStatusResponseDto })
  async status(
    @Param() params: PaymentOrderNumberParamDto,
    @Headers(ORDER_ACCESS_HEADER) token?: string,
  ): Promise<PaymentStatusResponseDto> {
    return this.safeResponse(async () =>
      PaymentMapper.status(
        await this.payments.status(params.orderNumber, token),
      ),
    );
  }
  private async safeResponse<T>(work: () => Promise<T>): Promise<T> {
    try {
      return await work();
    } catch (error: unknown) {
      if (error instanceof HttpException) throw error;
      // Do not send persistence diagnostics to the global filter's stack logger.
      throw new ApplicationException(
        'Payment request failed',
        ERROR_CODES.INTERNAL_SERVER_ERROR,
        HttpStatus.INTERNAL_SERVER_ERROR,
      );
    }
  }
}
