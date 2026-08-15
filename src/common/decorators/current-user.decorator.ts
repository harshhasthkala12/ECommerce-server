import { createParamDecorator, ExecutionContext } from '@nestjs/common';
import { Request } from 'express';

export interface CurrentUserPayload {
  uid: string;
  email?: string;
  roles?: string[];
  [key: string]: unknown;
}

type AuthenticatedRequest = Request & { user?: CurrentUserPayload };

export const CurrentUser = createParamDecorator(
  (
    property: keyof CurrentUserPayload | undefined,
    context: ExecutionContext,
  ): unknown => {
    const request = context.switchToHttp().getRequest<AuthenticatedRequest>();
    const user = request.user;
    return property && user ? user[property] : user;
  },
);
