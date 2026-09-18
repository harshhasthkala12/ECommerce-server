import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Joi from 'joi';
import { PHONEPE_TOKEN_REFRESH_WINDOW_MS } from './constants/payment.constants';
import type {
  PhonePeConfig,
  PhonePeTokenResponse,
} from './interfaces/phonepe.interface';
import {
  invalidProviderResponse,
  providerBodyError,
  providerHttpError,
  providerTransportError,
} from './phonepe-provider.errors';

const tokenSchema = Joi.object({
  access_token: Joi.string().pattern(/\S/).required(),
  expires_at: Joi.number()
    .integer()
    .positive()
    .max(Number.MAX_SAFE_INTEGER / 1000)
    .required(),
}).unknown(true);

@Injectable()
export class PhonePeTokenService {
  private readonly logger = new Logger(PhonePeTokenService.name);
  private readonly config: PhonePeConfig;
  // Per-process only: each application instance obtains its own token.
  private cached?: { token: string; expiresAtMs: number };
  private refreshing?: Promise<string>;
  private generation = 0;

  constructor(config: ConfigService) {
    this.config = config.getOrThrow<PhonePeConfig>('phonepe');
  }

  /** Internal helper: only PhonePeClientService selects/supplies this endpoint. */
  getAccessToken(tokenEndpoint: string): Promise<string> {
    if (
      this.cached &&
      Date.now() < this.cached.expiresAtMs - PHONEPE_TOKEN_REFRESH_WINDOW_MS
    ) {
      return Promise.resolve(this.cached.token);
    }
    if (this.refreshing) return this.refreshing;
    const generation = this.generation;
    const refresh = this.refresh(tokenEndpoint, generation).finally(() => {
      if (this.refreshing === refresh) this.refreshing = undefined;
    });
    this.refreshing = refresh;
    return refresh;
  }

  invalidate(): void {
    this.generation++;
    this.cached = undefined;
    // An old request may finish, but cannot populate the new cache generation.
    this.refreshing = undefined;
  }

  private async refresh(endpoint: string, generation: number): Promise<string> {
    const started = Date.now();
    const signal = AbortSignal.timeout(this.config.httpTimeoutMs);
    let status: number | undefined;
    try {
      let response: Response;
      try {
        response = await fetch(endpoint, {
          method: 'POST',
          redirect: 'error',
          signal,
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            client_id: this.config.clientId,
            client_secret: this.config.clientSecret,
            client_version: this.config.clientVersion,
            grant_type: 'client_credentials',
          }),
        });
      } catch (error) {
        throw providerTransportError(error, signal);
      }
      status = response.status;
      if (!response.ok) {
        await response.body?.cancel().catch(() => undefined);
        throw providerHttpError(response.status);
      }
      let body: unknown;
      try {
        body = await response.json();
        signal.throwIfAborted();
      } catch (error) {
        throw providerBodyError(error, signal);
      }
      const validated: Joi.ValidationResult<PhonePeTokenResponse> =
        tokenSchema.validate(body, { convert: false });
      if (validated.error || validated.value.expires_at * 1000 <= Date.now())
        throw invalidProviderResponse();
      const token = validated.value.access_token;
      if (generation === this.generation) {
        this.cached = { token, expiresAtMs: validated.value.expires_at * 1000 };
      }
      return token;
    } finally {
      this.logger.log({
        operation: 'oauth.token',
        method: 'POST',
        status: status ?? null,
        durationMs: Date.now() - started,
      });
    }
  }
}
