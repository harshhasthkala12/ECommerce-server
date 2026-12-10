import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import nodemailer, { type Transporter } from 'nodemailer';
import type { MailConfig, SendMailOptions } from '../interfaces/mail.interface';

export class MailDeliveryException extends Error {
  constructor(
    public readonly errorCode: string,
    message: string,
  ) {
    super(message);
    this.name = 'MailDeliveryException';
  }
}

const SMTP_CONNECTION_TIMEOUT_MS = 10_000;
const SMTP_GREETING_TIMEOUT_MS = 10_000;
const SMTP_SOCKET_TIMEOUT_MS = 15_000;

@Injectable()
export class SmtpMailerService {
  private transporter?: Transporter;
  private transporterKey = '';

  constructor(private readonly config: ConfigService) {}

  async sendMail(options: SendMailOptions): Promise<void> {
    const mail = this.config.get<MailConfig>('mail');
    if (
      !mail?.smtp.host ||
      !mail.smtp.port ||
      !mail.smtp.user ||
      !mail.smtp.pass ||
      !mail.fromAddress
    ) {
      throw new MailDeliveryException(
        'MAIL_NOT_CONFIGURED',
        'SMTP mail configuration is incomplete',
      );
    }

    const transporter = this.resolveTransporter(mail);
    try {
      await transporter.sendMail({
        from: {
          name: mail.fromName,
          address: mail.fromAddress,
        },
        to: options.to,
        subject: options.subject,
        html: options.html,
        text: options.text,
      });
    } catch (error: unknown) {
      throw new MailDeliveryException(
        this.classifyError(error),
        'SMTP transport rejected message delivery',
      );
    }
  }

  private resolveTransporter(mail: MailConfig): Transporter {
    const { host, port, secure, user, pass } = mail.smtp;
    const key = `${host}\u0000${port}\u0000${secure}\u0000${user}\u0000${pass}`;
    if (!this.transporter || this.transporterKey !== key) {
      this.transporter = nodemailer.createTransport({
        host,
        port,
        secure,
        auth: { user, pass },
        connectionTimeout: SMTP_CONNECTION_TIMEOUT_MS,
        greetingTimeout: SMTP_GREETING_TIMEOUT_MS,
        socketTimeout: SMTP_SOCKET_TIMEOUT_MS,
      });
      this.transporterKey = key;
    }
    return this.transporter;
  }

  private classifyError(error: unknown): string {
    if (error instanceof MailDeliveryException) return error.errorCode;
    if (typeof error === 'object' && error !== null && 'code' in error) {
      const rawCode = (error as { code?: unknown }).code;
      if (rawCode === 'EAUTH') return 'SMTP_AUTH_FAILED';
      if (
        rawCode === 'ECONNECTION' ||
        rawCode === 'ETIMEDOUT' ||
        rawCode === 'ESOCKET' ||
        rawCode === 'EDNS'
      ) {
        return 'SMTP_CONNECTION_FAILED';
      }
    }
    return 'SMTP_SEND_FAILED';
  }
}
