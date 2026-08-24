import { UnauthorizedException } from '@nestjs/common';
import { FirebaseTokenService } from './firebase-token.service';

describe('FirebaseTokenService', () => {
  it('extracts phone identity and applies the default customer name', async () => {
    const auth = {
      verifyIdToken: jest.fn().mockResolvedValue({
        uid: 'uid-1',
        phone_number: '+919876543210',
      }),
    };
    const service = new FirebaseTokenService(auth as never);
    await expect(service.verify('token')).resolves.toEqual({
      firebaseUid: 'uid-1',
      phone: '+919876543210',
      name: 'Customer',
    });
  });

  it('rejects invalid tokens without real Firebase credentials', async () => {
    const service = new FirebaseTokenService({
      verifyIdToken: jest.fn().mockRejectedValue(new Error('expired')),
    } as never);
    await expect(service.verify('expired')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });
});
