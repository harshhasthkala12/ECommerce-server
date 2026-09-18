import {
  CanActivate,
  ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { IS_PUBLIC_KEY } from '../../../common/decorators/public.decorator';
import { AuthenticatedRequest } from '../interfaces/authenticated-request.interface';
import { AuthenticatedCustomerService } from '../services/authenticated-customer.service';
import { FirebaseTokenService } from '../services/firebase-token.service';
import { PhonePeWebhookController } from '../../payments/controllers/phonepe-webhook.controller';

@Injectable()
export class FirebaseAuthGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly tokens: FirebaseTokenService,
    private readonly customers: AuthenticatedCustomerService,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    // SHA uses Authorization too. Exempt only this exact signed callback handler.
    if (
      context.getClass() === PhonePeWebhookController &&
      context.getHandler() === PhonePeWebhookController.prototype.webhook
    )
      return true;
    const isPublic = this.reflector.getAllAndOverride<boolean>(IS_PUBLIC_KEY, [
      context.getHandler(),
      context.getClass(),
    ]);
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const header = request.headers.authorization;
    if (!header && isPublic) return true;
    if (!header) throw new UnauthorizedException('Bearer token is required');

    const [scheme, token, extra] = header.split(' ');
    if (scheme?.toLowerCase() !== 'bearer' || !token || extra) {
      throw new UnauthorizedException('A valid Bearer token is required');
    }
    const identity = await this.tokens.verify(token);
    request.user = await this.customers.findOrCreate(identity);
    return true;
  }
}
