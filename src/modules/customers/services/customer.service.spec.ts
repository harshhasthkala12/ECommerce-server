import { HttpStatus } from '@nestjs/common';
import { Types } from 'mongoose';
import { CustomerStatus } from '../enums/customer-status.enum';
import { CustomerService } from './customer.service';

const now = new Date('2026-08-11T00:00:00.000Z');

function customer(overrides: Record<string, unknown> = {}) {
  return {
    _id: new Types.ObjectId(),
    name: 'Asha',
    email: 'asha@example.com',
    phone: '+919876543210',
    status: CustomerStatus.ACTIVE,
    addresses: [],
    createdAt: now,
    updatedAt: now,
    save: jest.fn(),
    ...overrides,
  };
}

function setup(initial = customer()) {
  let stored: ReturnType<typeof customer> | null = initial;
  const repository = {
    create: jest.fn((data: Record<string, unknown>) => {
      stored = customer(data);
      return Promise.resolve(stored);
    }),
    findActiveById: jest.fn(() =>
      Promise.resolve(
        stored?.status === CustomerStatus.DELETED ? null : stored,
      ),
    ),
    findByFirebaseUid: jest.fn(),
    save: jest.fn((value: ReturnType<typeof customer>) =>
      Promise.resolve(value),
    ),
  };
  return {
    service: new CustomerService(repository as never),
    repository,
    get stored() {
      return stored!;
    },
  };
}

const address = (overrides: Record<string, unknown> = {}) => ({
  label: 'Home',
  fullName: 'Asha Rao',
  phone: '+91 98765-43210',
  addressLine1: '1 Main Road',
  city: 'Bengaluru',
  state: 'Karnataka',
  postalCode: '560001',
  country: 'IN',
  isDefault: false,
  ...overrides,
});

describe('CustomerService', () => {
  it('creates a normalized customer', async () => {
    const context = setup();
    const result = await context.service.create({
      name: 'Asha',
      email: ' ASHA@EXAMPLE.COM ',
      phone: '+91 98765-43210',
    });
    expect(context.repository.create).toHaveBeenCalledWith(
      expect.objectContaining({
        email: 'asha@example.com',
        phone: '+919876543210',
        status: CustomerStatus.ACTIVE,
      }),
    );
    expect(result).not.toHaveProperty('deletedAt');
    expect(result).not.toHaveProperty('firebaseUid');
  });

  it('gets and updates an existing customer', async () => {
    const context = setup();
    await expect(
      context.service.get(context.stored._id.toString()),
    ).resolves.toMatchObject({ name: 'Asha' });
    const result = await context.service.update(context.stored._id.toString(), {
      name: 'Asha Rao',
      phone: '+91 90000-00000',
    });
    expect(result).toMatchObject({ name: 'Asha Rao', phone: '+919000000000' });
    expect(context.repository.save).toHaveBeenCalled();
  });

  it('soft deletes and then excludes the customer', async () => {
    const context = setup();
    const id = context.stored._id.toString();
    const deleted = await context.service.softDelete(id);
    expect(deleted.status).toBe(CustomerStatus.DELETED);
    expect(context.stored.deletedAt).toBeInstanceOf(Date);
    await expect(context.service.get(id)).rejects.toMatchObject({
      status: HttpStatus.NOT_FOUND,
    });
  });

  it('creates and lists addresses, making the first address default', async () => {
    const context = setup();
    const id = context.stored._id.toString();
    const created = await context.service.addAddress(id, address());
    expect(created).toMatchObject({ phone: '+919876543210', isDefault: true });
    await expect(context.service.listAddresses(id)).resolves.toHaveLength(1);
  });

  it('updates an address and keeps exactly one default', async () => {
    const context = setup();
    const id = context.stored._id.toString();
    const first = await context.service.addAddress(id, address());
    const second = await context.service.addAddress(
      id,
      address({ label: 'Office' }),
    );
    await context.service.updateAddress(id, second.id, {
      isDefault: true,
      city: 'Mumbai',
    });
    expect(
      context.stored.addresses.filter(
        (item: { isDefault: boolean }) => item.isDefault,
      ),
    ).toHaveLength(1);
    expect(
      context.stored.addresses.find(
        (item: { _id: Types.ObjectId }) => item._id.toString() === second.id,
      ),
    ).toMatchObject({ city: 'Mumbai', isDefault: true });
    expect(first.id).not.toBe(second.id);
  });

  it('sets a default address and unsets the previous one', async () => {
    const context = setup();
    const id = context.stored._id.toString();
    await context.service.addAddress(id, address());
    const second = await context.service.addAddress(
      id,
      address({ label: 'Office' }),
    );
    await context.service.setDefaultAddress(id, second.id);
    expect(
      context.stored.addresses.filter(
        (item: { isDefault: boolean }) => item.isDefault,
      ),
    ).toHaveLength(1);
    expect(context.stored.addresses[1]!.isDefault).toBe(true);
  });

  it('deletes the default address and promotes another', async () => {
    const context = setup();
    const id = context.stored._id.toString();
    const first = await context.service.addAddress(id, address());
    await context.service.addAddress(id, address({ label: 'Office' }));
    await context.service.deleteAddress(id, first.id);
    expect(context.stored.addresses).toHaveLength(1);
    expect(context.stored.addresses[0]!.isDefault).toBe(true);
  });

  it('rejects an address not owned by this customer for update and delete', async () => {
    const context = setup();
    const customerId = context.stored._id.toString();
    const foreignId = new Types.ObjectId().toString();
    await expect(
      context.service.updateAddress(customerId, foreignId, { city: 'Pune' }),
    ).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });
    await expect(
      context.service.deleteAddress(customerId, foreignId),
    ).rejects.toMatchObject({ status: HttpStatus.NOT_FOUND });
  });
});
