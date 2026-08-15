import { HttpStatus, Injectable } from '@nestjs/common';
import { Types } from 'mongoose';
import { ApplicationException } from '../../../common/exceptions/application.exception';
import {
  ADDRESS_NOT_FOUND,
  CUSTOMER_NOT_FOUND,
} from '../constants/customer.constants';
import { CreateAddressDto, UpdateAddressDto } from '../dto/address.dto';
import {
  CreateCustomerDto,
  UpdateCustomerDto,
  normalizePhone,
} from '../dto/customer.dto';
import {
  AddressResponseDto,
  CustomerResponseDto,
} from '../dto/customer-response.dto';
import { CustomerStatus } from '../enums/customer-status.enum';
import { FirebaseCustomerIdentity } from '../interfaces/customer.interface';
import { CustomerMapper } from '../mappers/customer.mapper';
import { CustomerRepository } from '../repositories/customer.repository';
import { CustomerDocument } from '../schemas/customer.schema';

@Injectable()
export class CustomerService {
  constructor(private readonly customers: CustomerRepository) {}

  async create(dto: CreateCustomerDto): Promise<CustomerResponseDto> {
    const customer = await this.customers.create({
      ...dto,
      email: dto.email?.trim().toLowerCase(),
      phone: dto.phone ? normalizePhone(dto.phone) : undefined,
      status: CustomerStatus.ACTIVE,
      addresses: [],
    });
    return CustomerMapper.toResponse(customer);
  }

  async get(id: string): Promise<CustomerResponseDto> {
    return CustomerMapper.toResponse(await this.requireCustomer(id));
  }

  async update(
    id: string,
    dto: UpdateCustomerDto,
  ): Promise<CustomerResponseDto> {
    const customer = await this.requireCustomer(id);
    if (dto.name !== undefined) customer.name = dto.name;
    if (dto.email !== undefined)
      customer.email = dto.email.trim().toLowerCase();
    if (dto.phone !== undefined) customer.phone = normalizePhone(dto.phone);
    return CustomerMapper.toResponse(await this.customers.save(customer));
  }

  async softDelete(id: string): Promise<CustomerResponseDto> {
    const customer = await this.requireCustomer(id);
    customer.status = CustomerStatus.DELETED;
    customer.deletedAt = new Date();
    const saved = await this.customers.save(customer);
    return CustomerMapper.toResponse(saved);
  }

  async addAddress(
    customerId: string,
    dto: CreateAddressDto,
  ): Promise<AddressResponseDto> {
    const customer = await this.requireCustomer(customerId);
    const shouldDefault = dto.isDefault || customer.addresses.length === 0;
    if (shouldDefault) this.unsetDefaults(customer);
    customer.addresses.push({
      ...dto,
      phone: normalizePhone(dto.phone),
      country: dto.country.toUpperCase(),
      _id: new Types.ObjectId(),
      isDefault: shouldDefault,
      createdAt: new Date(),
      updatedAt: new Date(),
    });
    const saved = await this.customers.save(customer);
    return CustomerMapper.address(saved.addresses[saved.addresses.length - 1]!);
  }

  async listAddresses(customerId: string): Promise<AddressResponseDto[]> {
    return CustomerMapper.addresses(await this.requireCustomer(customerId));
  }

  async updateAddress(
    customerId: string,
    addressId: string,
    dto: UpdateAddressDto,
  ): Promise<AddressResponseDto> {
    const customer = await this.requireCustomer(customerId);
    const address = this.requireAddress(customer, addressId);
    if (dto.isDefault === true) this.unsetDefaults(customer);
    Object.assign(address, dto, {
      ...(dto.phone ? { phone: normalizePhone(dto.phone) } : {}),
      ...(dto.country ? { country: dto.country.toUpperCase() } : {}),
      updatedAt: new Date(),
    });
    // Do not leave a non-empty address book without a default address.
    if (!customer.addresses.some((item) => item.isDefault))
      address.isDefault = true;
    await this.customers.save(customer);
    return CustomerMapper.address(address);
  }

  async deleteAddress(customerId: string, addressId: string): Promise<void> {
    const customer = await this.requireCustomer(customerId);
    const address = this.requireAddress(customer, addressId);
    const wasDefault = address.isDefault;
    customer.addresses = customer.addresses.filter(
      (item) => item._id.toString() !== addressId,
    );
    if (wasDefault && customer.addresses.length > 0)
      customer.addresses[0]!.isDefault = true;
    await this.customers.save(customer);
  }

  async setDefaultAddress(
    customerId: string,
    addressId: string,
  ): Promise<AddressResponseDto> {
    const customer = await this.requireCustomer(customerId);
    const address = this.requireAddress(customer, addressId);
    this.unsetDefaults(customer);
    address.isDefault = true;
    address.updatedAt = new Date();
    await this.customers.save(customer);
    return CustomerMapper.address(address);
  }

  findByFirebaseUid(firebaseUid: string): Promise<CustomerDocument | null> {
    return this.customers.findByFirebaseUid(firebaseUid.trim());
  }

  async createFromFirebaseIdentity(
    identity: FirebaseCustomerIdentity,
  ): Promise<CustomerResponseDto> {
    const customer = await this.customers.create({
      firebaseUid: identity.firebaseUid.trim(),
      name: identity.name.trim(),
      email: identity.email?.trim().toLowerCase(),
      phone: identity.phone ? normalizePhone(identity.phone) : undefined,
      status: CustomerStatus.ACTIVE,
      addresses: [],
    });
    return CustomerMapper.toResponse(customer);
  }

  async linkFirebaseUid(
    customerId: string,
    firebaseUid: string,
  ): Promise<CustomerResponseDto> {
    const customer = await this.requireCustomer(customerId);
    customer.firebaseUid = firebaseUid.trim();
    return CustomerMapper.toResponse(await this.customers.save(customer));
  }

  private async requireCustomer(id: string): Promise<CustomerDocument> {
    const customer = await this.customers.findActiveById(id);
    if (!customer)
      throw new ApplicationException(
        CUSTOMER_NOT_FOUND,
        'CUSTOMER_NOT_FOUND',
        HttpStatus.NOT_FOUND,
      );
    return customer;
  }

  private requireAddress(customer: CustomerDocument, addressId: string) {
    const address = customer.addresses.find(
      (item) => item._id.toString() === addressId,
    );
    if (!address)
      throw new ApplicationException(
        ADDRESS_NOT_FOUND,
        'ADDRESS_NOT_FOUND',
        HttpStatus.NOT_FOUND,
      );
    return address;
  }

  private unsetDefaults(customer: CustomerDocument): void {
    customer.addresses.forEach((address) => (address.isDefault = false));
  }
}
