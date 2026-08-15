import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  Patch,
  Post,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiCreatedResponse,
  ApiExtraModels,
  ApiNoContentResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '../../../common/decorators/public.decorator';
import { CUSTOMER_API_SECURITY_NOTICE } from '../constants/customer.constants';
import { CreateAddressDto, UpdateAddressDto } from '../dto/address.dto';
import {
  CreateCustomerDto,
  CustomerAddressListParamDto,
  CustomerAddressParamDto,
  CustomerIdParamDto,
  UpdateCustomerDto,
} from '../dto/customer.dto';
import {
  AddressResponseDto,
  CustomerResponseDto,
} from '../dto/customer-response.dto';
import { CustomerService } from '../services/customer.service';

@ApiTags('Customers (development only)')
@ApiExtraModels(CustomerResponseDto, AddressResponseDto)
@Public()
@Controller('customers')
export class CustomerController {
  constructor(private readonly customers: CustomerService) {}

  @Post()
  @ApiOperation({
    summary: 'Create a customer',
    description: CUSTOMER_API_SECURITY_NOTICE,
  })
  @ApiCreatedResponse({ type: CustomerResponseDto })
  @ApiBadRequestResponse({ description: 'DTO validation failed' })
  create(@Body() dto: CreateCustomerDto) {
    return this.customers.create(dto);
  }

  @Get(':id')
  @ApiOperation({
    summary: 'Get a non-deleted customer',
    description: CUSTOMER_API_SECURITY_NOTICE,
  })
  @ApiOkResponse({ type: CustomerResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid MongoDB customer ID' })
  @ApiNotFoundResponse({ description: 'Customer not found or deleted' })
  get(@Param() params: CustomerIdParamDto) {
    return this.customers.get(params.id);
  }

  @Patch(':id')
  @ApiOperation({
    summary: 'Update customer profile fields',
    description: CUSTOMER_API_SECURITY_NOTICE,
  })
  @ApiOkResponse({ type: CustomerResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid ID, fields, or values' })
  @ApiNotFoundResponse()
  update(@Param() params: CustomerIdParamDto, @Body() dto: UpdateCustomerDto) {
    return this.customers.update(params.id, dto);
  }

  @Delete(':id')
  @ApiOperation({
    summary: 'Soft-delete a customer',
    description: CUSTOMER_API_SECURITY_NOTICE,
  })
  @ApiOkResponse({ type: CustomerResponseDto })
  @ApiBadRequestResponse({ description: 'Invalid MongoDB customer ID' })
  @ApiNotFoundResponse()
  remove(@Param() params: CustomerIdParamDto) {
    return this.customers.softDelete(params.id);
  }

  @Post(':customerId/addresses')
  @ApiOperation({
    summary: 'Add a saved address',
    description: CUSTOMER_API_SECURITY_NOTICE,
  })
  @ApiCreatedResponse({ type: AddressResponseDto })
  @ApiBadRequestResponse()
  @ApiNotFoundResponse()
  addAddress(
    @Param() params: CustomerAddressListParamDto,
    @Body() dto: CreateAddressDto,
  ) {
    return this.customers.addAddress(params.customerId, dto);
  }

  @Get(':customerId/addresses')
  @ApiOperation({
    summary: 'List saved addresses',
    description: CUSTOMER_API_SECURITY_NOTICE,
  })
  @ApiOkResponse({ type: [AddressResponseDto] })
  @ApiBadRequestResponse()
  @ApiNotFoundResponse()
  listAddresses(@Param() params: CustomerAddressListParamDto) {
    return this.customers.listAddresses(params.customerId);
  }

  @Patch(':customerId/addresses/:addressId')
  @ApiOperation({
    summary: 'Update an owned saved address',
    description: CUSTOMER_API_SECURITY_NOTICE,
  })
  @ApiOkResponse({ type: AddressResponseDto })
  @ApiBadRequestResponse()
  @ApiNotFoundResponse({ description: 'Customer or owned address not found' })
  updateAddress(
    @Param() params: CustomerAddressParamDto,
    @Body() dto: UpdateAddressDto,
  ) {
    return this.customers.updateAddress(
      params.customerId,
      params.addressId,
      dto,
    );
  }

  @Delete(':customerId/addresses/:addressId')
  @HttpCode(HttpStatus.NO_CONTENT)
  @ApiOperation({
    summary: 'Delete an owned saved address',
    description: CUSTOMER_API_SECURITY_NOTICE,
  })
  @ApiNoContentResponse()
  @ApiBadRequestResponse()
  @ApiNotFoundResponse({ description: 'Customer or owned address not found' })
  removeAddress(@Param() params: CustomerAddressParamDto) {
    return this.customers.deleteAddress(params.customerId, params.addressId);
  }

  @Patch(':customerId/addresses/:addressId/default')
  @ApiOperation({
    summary: 'Set the single default address',
    description: CUSTOMER_API_SECURITY_NOTICE,
  })
  @ApiOkResponse({ type: AddressResponseDto })
  @ApiBadRequestResponse()
  @ApiNotFoundResponse({ description: 'Customer or owned address not found' })
  setDefault(@Param() params: CustomerAddressParamDto) {
    return this.customers.setDefaultAddress(
      params.customerId,
      params.addressId,
    );
  }
}
