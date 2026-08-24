import { ExecutionContext, UnauthorizedException } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { FirebaseAuthGuard } from './firebase-auth.guard';

function context(authorization?: string): {
  context: ExecutionContext;
  request: { headers: { authorization?: string }; user?: unknown };
} {
  const request = { headers: { authorization } };
  return {
    request,
    context: {
      getHandler: () => class Handler {},
      getClass: () => class Controller {},
      switchToHttp: () => ({ getRequest: () => request }),
    } as never,
  };
}

describe('FirebaseAuthGuard', () => {
  const identity = {
    firebaseUid: 'uid-1',
    phone: '+919876543210',
    name: 'Customer',
  };
  const user = { customerId: 'customer-1', ...identity };

  it('allows a public request without authentication', async () => {
    const reflector = {
      getAllAndOverride: jest.fn().mockReturnValue(true),
    };
    const guard = new FirebaseAuthGuard(
      reflector as unknown as Reflector,
      {} as never,
      {} as never,
    );
    await expect(guard.canActivate(context().context)).resolves.toBe(true);
  });

  it('verifies a bearer token, auto-loads the customer, and attaches user', async () => {
    const tokens = { verify: jest.fn().mockResolvedValue(identity) };
    const customers = { findOrCreate: jest.fn().mockResolvedValue(user) };
    const target = context('Bearer firebase-token');
    const guard = new FirebaseAuthGuard(
      { getAllAndOverride: jest.fn().mockReturnValue(false) } as never,
      tokens as never,
      customers as never,
    );
    await expect(guard.canActivate(target.context)).resolves.toBe(true);
    expect(tokens.verify).toHaveBeenCalledWith('firebase-token');
    expect(target.request.user).toEqual(user);
  });

  it('rejects missing or malformed authentication on protected routes', async () => {
    const guard = new FirebaseAuthGuard(
      { getAllAndOverride: jest.fn().mockReturnValue(false) } as never,
      {} as never,
      {} as never,
    );
    await expect(guard.canActivate(context().context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    await expect(
      guard.canActivate(context('Basic token').context),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
