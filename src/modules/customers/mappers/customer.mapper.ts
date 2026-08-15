import {
  AddressResponseDto,
  CustomerResponseDto,
} from '../dto/customer-response.dto';
import { CustomerAddress } from '../interfaces/customer.interface';
import { Customer } from '../schemas/customer.schema';

export class CustomerMapper {
  static toResponse(customer: Customer): CustomerResponseDto {
    return {
      id: customer._id.toString(),
      name: customer.name,
      email: customer.email,
      phone: customer.phone,
      status: customer.status,
      addresses: customer.addresses.map((address) => this.address(address)),
      wishlistId: customer.wishlist?.toString(),
      lastLoginAt: customer.lastLoginAt,
      createdAt: customer.createdAt,
      updatedAt: customer.updatedAt,
    };
  }

  static addresses(customer: Customer): AddressResponseDto[] {
    return customer.addresses.map((address) => this.address(address));
  }

  static address(address: CustomerAddress): AddressResponseDto {
    return {
      id: address._id.toString(),
      label: address.label,
      fullName: address.fullName,
      phone: address.phone,
      addressLine1: address.addressLine1,
      addressLine2: address.addressLine2,
      landmark: address.landmark,
      city: address.city,
      state: address.state,
      postalCode: address.postalCode,
      country: address.country,
      isDefault: address.isDefault,
      createdAt: address.createdAt,
      updatedAt: address.updatedAt,
    };
  }
}
