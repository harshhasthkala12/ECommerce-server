import { BadRequestException } from '@nestjs/common';
import { GlobalValidationPipe } from '../../../common/pipes/global-validation.pipe';
import {
  CreateCustomerDto,
  CustomerAddressParamDto,
  CustomerIdParamDto,
} from './customer.dto';

describe('Customer DTO validation', () => {
  const pipe = new GlobalValidationPipe();

  it('normalizes email and phone through the validated DTO boundary', async () => {
    await expect(
      pipe.transform(
        {
          name: ' Asha ',
          email: ' ASHA@EXAMPLE.COM ',
          phone: '+91 98765-43210',
        },
        { type: 'body', metatype: CreateCustomerDto },
      ),
    ).resolves.toMatchObject({
      name: 'Asha',
      email: 'asha@example.com',
      phone: '+919876543210',
    });
  });

  it('rejects unknown fields', async () => {
    await expect(
      pipe.transform(
        { name: 'Asha', status: 'blocked' },
        { type: 'body', metatype: CreateCustomerDto },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it.each([
    [CustomerIdParamDto, { id: 'invalid' }],
    [
      CustomerAddressParamDto,
      { customerId: '507f1f77bcf86cd799439011', addressId: 'invalid' },
    ],
  ])(
    'rejects invalid customer or address ObjectIds',
    async (metatype, value) => {
      await expect(
        pipe.transform(value, { type: 'param', metatype }),
      ).rejects.toBeInstanceOf(BadRequestException);
    },
  );
});
