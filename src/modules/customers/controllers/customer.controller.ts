import { Body, Controller, Get, Patch } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { UpdateCustomerDto } from '../dto/customer.dto';
import { CustomerResponseDto } from '../dto/customer-response.dto';
import { OrderHistoryApiResponseDto } from '../../orders/dto/order-response.dto';
import { CustomerService } from '../services/customer.service';

@ApiTags('Customers')
@ApiBearerAuth('firebase-auth')
@ApiUnauthorizedResponse({ description: 'Invalid or expired Firebase token' })
@Controller('customers')
export class CustomerController {
  constructor(private readonly customers: CustomerService) {}

  @Get('me')
  @ApiOperation({ summary: 'Get the authenticated customer profile' })
  @ApiOkResponse({ type: CustomerResponseDto })
  @ApiNotFoundResponse({ description: 'Customer not found' })
  getMe(@CurrentUser() user: AuthenticatedUser) {
    return this.customers.getMe(user.customerId);
  }

  @Patch('me')
  @ApiOperation({ summary: 'Update the authenticated customer name' })
  @ApiOkResponse({ type: CustomerResponseDto })
  @ApiNotFoundResponse({ description: 'Customer not found' })
  updateMe(
    @CurrentUser() user: AuthenticatedUser,
    @Body() dto: UpdateCustomerDto,
  ) {
    return this.customers.updateMe(user.customerId, dto);
  }

  @Get('me/orders')
  @ApiOperation({ summary: 'List the authenticated customer orders' })
  @ApiOkResponse({ type: OrderHistoryApiResponseDto })
  @ApiNotFoundResponse({ description: 'Customer not found' })
  listOrders(@CurrentUser() user: AuthenticatedUser) {
    return this.customers.listOrders(user.customerId);
  }
}
