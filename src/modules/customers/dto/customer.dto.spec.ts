import { BadRequestException } from '@nestjs/common';
import { GlobalValidationPipe } from '../../../common/pipes/global-validation.pipe';
import { UpdateCustomerDto } from './customer.dto';

describe('Customer DTO validation', () => {
  const pipe = new GlobalValidationPipe();

  it('trims the only mutable customer field', async () => {
    await expect(
      pipe.transform(
        { name: ' Asha Rao ' },
        { type: 'body', metatype: UpdateCustomerDto },
      ),
    ).resolves.toMatchObject({ name: 'Asha Rao' });
  });

  it('rejects phone and every other unknown field', async () => {
    await expect(
      pipe.transform(
        { name: 'Asha', phone: '+919876543210' },
        { type: 'body', metatype: UpdateCustomerDto },
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
  });
});
