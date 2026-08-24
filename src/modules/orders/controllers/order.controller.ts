import {
  BadRequestException,
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiConflictResponse,
  ApiCreatedResponse,
  ApiHeader,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
  ApiUnprocessableEntityResponse,
} from '@nestjs/swagger';
import { Public } from '../../../common/decorators/public.decorator';
import {
  IDEMPOTENCY_HEADER,
  ORDER_ACCESS_HEADER,
} from '../constants/order.constants';
import { CreateOrderDto } from '../dto/create-order.dto';
import { OrderQueryDto } from '../dto/order-query.dto';
import {
  CreateOrderResponseDto,
  OrderResponseDto,
} from '../dto/order-response.dto';
import { OrderService } from '../services/order.service';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';

@ApiTags('Orders')
@Public()
@Controller('orders')
export class OrderController {
  constructor(private readonly service: OrderService) {}
  @Post()
  @HttpCode(HttpStatus.CREATED)
  @ApiOperation({ summary: 'Create an order from authoritative product data' })
  @ApiHeader({
    name: 'Idempotency-Key',
    required: true,
    description: 'Unique client-generated UUID v4',
  })
  @ApiHeader({
    name: 'Authorization',
    required: false,
    description:
      'Optional Firebase Bearer token; links the created order to the authenticated customer',
  })
  @ApiHeader({
    name: 'X-Order-Access-Token',
    required: false,
    description: 'Reuse a token to add this order to an existing guest scope',
  })
  @ApiCreatedResponse({ type: CreateOrderResponseDto })
  @ApiBadRequestResponse()
  @ApiConflictResponse()
  @ApiNotFoundResponse()
  @ApiUnprocessableEntityResponse()
  create(
    @Body() dto: CreateOrderDto,
    @Headers(IDEMPOTENCY_HEADER) key?: string,
    @Headers(ORDER_ACCESS_HEADER) token?: string,
    @CurrentUser() user?: AuthenticatedUser,
  ) {
    if (
      !key ||
      !/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
        key,
      )
    )
      throw new BadRequestException(
        'A UUID v4 Idempotency-Key header is required',
      );
    return this.service.create(dto, key, token, user);
  }
  @Get()
  @ApiOperation({ summary: 'List orders in the supplied guest access scope' })
  @ApiHeader({ name: 'X-Order-Access-Token', required: true })
  @ApiOkResponse({ description: 'Paginated orders' })
  @ApiUnauthorizedResponse()
  list(
    @Headers(ORDER_ACCESS_HEADER) token: string | undefined,
    @Query() query: OrderQueryDto,
  ) {
    return this.service.list(token, query);
  }
  @Get(':orderNumber')
  @ApiOperation({ summary: 'Get an order only when the token scope matches' })
  @ApiHeader({ name: 'X-Order-Access-Token', required: true })
  @ApiOkResponse({ type: OrderResponseDto })
  @ApiUnauthorizedResponse()
  @ApiNotFoundResponse()
  detail(
    @Param('orderNumber') orderNumber: string,
    @Headers(ORDER_ACCESS_HEADER) token?: string,
  ) {
    return this.service.detail(orderNumber, token);
  }
}
