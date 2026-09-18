import type { INestApplicationContext, LogLevel } from '@nestjs/common';
import { ConsoleLogger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import {
  PaymentOperationsService,
  validateMaintenanceOptions,
} from './payment-operations.service';
import type { PaymentMaintenanceOptions } from './payment-operations.service';

// Nest level lists include higher severity levels too; explicitly suppress diagnostics.
export class PaymentMaintenanceLogger extends ConsoleLogger {
  constructor() {
    super({ json: true });
  }
  override isLevelEnabled(level: LogLevel): boolean {
    return level === 'log' || level === 'warn';
  }
}

export function parseMaintenanceArguments(
  args: readonly string[],
): PaymentMaintenanceOptions {
  const options: PaymentMaintenanceOptions = {};
  const seen = new Set<string>();
  for (const arg of args) {
    const match = /^--(limit|older-than-ms)=(\d+)$/.exec(arg);
    if (!match || seen.has(match[1]!))
      throw new Error('Invalid maintenance arguments');
    seen.add(match[1]!);
    if (match[1] === 'limit') options.limit = Number(match[2]);
    else options.olderThanMs = Number(match[2]);
  }
  return validateMaintenanceOptions(options);
}

async function createContext(): Promise<INestApplicationContext> {
  // Import/start only after argument validation. No HTTP listener is created.
  const { AppModule } = await import('../../../app.module.js');
  const context = await NestFactory.createApplicationContext(AppModule, {
    logger: false,
    abortOnError: false,
  });
  // Bootstrap errors never reach framework stack logging. Runtime safe service logs remain visible.
  context.useLogger(new PaymentMaintenanceLogger());
  context.enableShutdownHooks();
  return context;
}

export async function runPaymentReconciliation(
  args: readonly string[],
  bootstrap = createContext,
): Promise<number> {
  let context: INestApplicationContext | undefined;
  let exitCode = 1;
  try {
    const options = parseMaintenanceArguments(args);
    context = await bootstrap();
    const result = await context
      .get(PaymentOperationsService)
      .runBatch(options);
    console.log(
      JSON.stringify({ operation: 'payment.maintenance.result', ...result }),
    );
    exitCode =
      result.failedStages.length ||
      result.attempts?.failed ||
      result.webhooks?.deferred
        ? 1
        : 0;
  } catch {
    // Never print args, environment, exception messages or credential-bearing stacks.
    console.error(
      JSON.stringify({
        operation: 'payment.maintenance.failed',
        errorCode: 'PAYMENT_MAINTENANCE_FAILED',
      }),
    );
  } finally {
    if (context) {
      try {
        await context.close();
      } catch {
        exitCode = 1;
        console.error(
          JSON.stringify({
            operation: 'payment.maintenance.close.failed',
            errorCode: 'PAYMENT_MAINTENANCE_CLOSE_FAILED',
          }),
        );
      }
    }
  }
  return exitCode;
}

if (require.main === module) {
  void runPaymentReconciliation(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}
