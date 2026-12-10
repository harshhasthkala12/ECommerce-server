export interface SmtpConfig {
  host?: string;
  port?: number;
  secure: boolean;
  user?: string;
  pass?: string;
}

export interface MailConfig {
  smtp: SmtpConfig;
  fromName: string;
  fromAddress?: string;
  adminAccount?: string;
  siteUrl: string;
  maxAttempts: number;
  leaseMs: number;
}

export interface SendMailOptions {
  to: string;
  subject: string;
  html?: string;
  text?: string;
}

export interface NormalizedOrderCustomer {
  name: string;
  email: string | null;
  phone: string;
}

export interface EmailSweepResult {
  examined: number;
  sent: number;
  failed: number;
  skipped: number;
}
