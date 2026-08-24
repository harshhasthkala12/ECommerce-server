import { HttpStatus, Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { ApplicationException } from '../../../common/exceptions/application.exception';
import { OrderMapper } from '../../orders/mappers/order.mapper';
import { Order, OrderDocument } from '../../orders/schemas/order.schema';
import { UpdateCustomerDto } from '../dto/customer.dto';
import { CustomerResponseDto } from '../dto/customer-response.dto';
import { CustomerRepository } from '../repositories/customer.repository';

@Injectable()
export class CustomerService {
  constructor(
    private readonly customers: CustomerRepository,
    @InjectModel(Order.name) private readonly orders: Model<OrderDocument>,
  ) {}

  async getMe(customerId: string): Promise<CustomerResponseDto> {
    return this.toResponse(await this.requireCustomer(customerId));
  }

  async updateMe(
    customerId: string,
    dto: UpdateCustomerDto,
  ): Promise<CustomerResponseDto> {
    const customer = await this.customers.updateName(customerId, dto.name);
    if (!customer) this.throwNotFound();
    return this.toResponse(customer);
  }

  addOrder(customerId: string, orderId: Types.ObjectId): Promise<void> {
    return this.customers.addOrder(customerId, orderId);
  }

  async listOrders(customerId: string): Promise<Record<string, unknown>[]> {
    const customer = await this.requireCustomer(customerId);
    const orders = await this.orders
      .find({ _id: { $in: customer.orders } })
      .sort({ createdAt: -1 })
      .lean<Order[]>()
      .exec();
    return orders.map((order) => OrderMapper.toResponse(order));
  }

  private async requireCustomer(customerId: string) {
    const customer = await this.customers.findById(customerId);
    if (!customer) this.throwNotFound();
    return customer;
  }

  private toResponse(customer: { name: string; phone: string }) {
    return { name: customer.name, phone: customer.phone };
  }

  private throwNotFound(): never {
    throw new ApplicationException(
      'Customer not found',
      'CUSTOMER_NOT_FOUND',
      HttpStatus.NOT_FOUND,
    );
  }
}
