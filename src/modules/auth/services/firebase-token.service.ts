import { Inject, Injectable, UnauthorizedException } from '@nestjs/common';
import type { Auth, DecodedIdToken } from 'firebase-admin/auth';
import { FIREBASE_AUTH } from '../firebase/firebase.constants';
import type { FirebaseIdentity } from '../interfaces/authenticated-user.interface';

@Injectable()
export class FirebaseTokenService {
  constructor(@Inject(FIREBASE_AUTH) private readonly auth: Auth) {}

  async verify(token: string): Promise<FirebaseIdentity> {
    let decoded: DecodedIdToken;
    try {
      decoded = await this.auth.verifyIdToken(token, true);
    } catch {
      throw new UnauthorizedException('Invalid or expired Firebase ID token');
    }
    if (!decoded.phone_number) {
      throw new UnauthorizedException(
        'Firebase account does not have a verified phone number',
      );
    }
    return {
      firebaseUid: decoded.uid,
      phone: decoded.phone_number,
      name:
        typeof decoded.name === 'string' && decoded.name.trim()
          ? decoded.name.trim()
          : 'Customer',
    };
  }
}
