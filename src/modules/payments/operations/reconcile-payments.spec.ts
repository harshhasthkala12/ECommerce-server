import {
  PaymentMaintenanceLogger,
  parseMaintenanceArguments,
  runPaymentReconciliation,
} from './reconcile-payments';
import { PaymentOperationsService } from './payment-operations.service';

describe('One-shot payment reconciliation command', () => {
  beforeEach(() => {
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => jest.restoreAllMocks());
  const result = {
    attempts: { examined: 1, succeeded: 1, failed: 0 },
    webhooks: { processed: 1, deferred: 0 },
    failedStages: [],
    durationMs: 1,
  };
  it('enables safe runtime logs without enabling native diagnostic stack levels', () => {
    const logger = new PaymentMaintenanceLogger();
    expect(logger.isLevelEnabled('log')).toBe(true);
    expect(logger.isLevelEnabled('warn')).toBe(true);
    expect(logger.isLevelEnabled('error')).toBe(false);
    expect(logger.isLevelEnabled('fatal')).toBe(false);
    expect(logger.isLevelEnabled('debug')).toBe(false);
  });
  function setup() {
    const operations = { runBatch: jest.fn().mockResolvedValue(result) };
    const context = {
      get: jest.fn().mockReturnValue(operations),
      close: jest.fn().mockResolvedValue(undefined),
    };
    const bootstrap = jest.fn().mockResolvedValue(context);
    return { operations, context, bootstrap };
  }
  it('parses defaults and bounded numeric command options', () => {
    expect(parseMaintenanceArguments([])).toEqual({
      limit: 50,
      olderThanMs: 300000,
    });
    expect(
      parseMaintenanceArguments(['--limit=10', '--older-than-ms=0']),
    ).toEqual({ limit: 10, olderThanMs: 0 });
  });
  it.each([
    ['--secret=do-not-log'],
    ['--limit=0'],
    ['--limit=1001'],
    ['--limit=1.5'],
    ['--older-than-ms=-1'],
    ['--older-than-ms=999999999999999999'],
    ['--limit=1', '--limit=2'],
  ])('rejects invalid arguments without bootstrapping: %j', async (...args) => {
    const { bootstrap } = setup();
    await expect(runPaymentReconciliation(args, bootstrap)).resolves.toBe(1);
    expect(bootstrap).not.toHaveBeenCalled();
    expect(JSON.stringify(jest.mocked(console.error).mock.calls)).not.toContain(
      'do-not-log',
    );
  });
  it('runs the internal service once and closes its application context', async () => {
    const { operations, context, bootstrap } = setup();
    await expect(
      runPaymentReconciliation(['--limit=10'], bootstrap),
    ).resolves.toBe(0);
    expect(context.get).toHaveBeenCalledWith(PaymentOperationsService);
    expect(operations.runBatch).toHaveBeenCalledWith({
      limit: 10,
      olderThanMs: 300000,
    });
    expect(context.close).toHaveBeenCalledTimes(1);
  });
  it.each([
    { failedStages: ['attempts'] },
    { attempts: { ...result.attempts, failed: 1 } },
    { webhooks: { processed: 0, deferred: 1 } },
  ])('exits nonzero for an incomplete batch: %j', async (overrides) => {
    const { operations, bootstrap } = setup();
    operations.runBatch.mockResolvedValueOnce({ ...result, ...overrides });
    await expect(runPaymentReconciliation([], bootstrap)).resolves.toBe(1);
  });
  it('hides bootstrap exception stacks/values', async () => {
    const bootstrap = jest
      .fn()
      .mockRejectedValue(
        new Error('mongodb://private:password@host oauth-token guest-token'),
      );
    await expect(runPaymentReconciliation([], bootstrap)).resolves.toBe(1);
    expect(JSON.stringify(jest.mocked(console.error).mock.calls)).not.toMatch(
      /mongodb|password|oauth-token|guest-token/,
    );
  });
  it('closes even after batch failure without emitting native diagnostics', async () => {
    const { operations, context, bootstrap } = setup();
    operations.runBatch.mockRejectedValueOnce(new Error('private-secret'));
    await expect(runPaymentReconciliation([], bootstrap)).resolves.toBe(1);
    expect(context.close).toHaveBeenCalledTimes(1);
    expect(JSON.stringify(jest.mocked(console.error).mock.calls)).not.toContain(
      'private-secret',
    );
  });
  it('sanitizes close failure and returns failure status', async () => {
    const { context, bootstrap } = setup();
    context.close.mockRejectedValueOnce(new Error('private-close-secret'));
    await expect(runPaymentReconciliation([], bootstrap)).resolves.toBe(1);
    expect(JSON.stringify(jest.mocked(console.error).mock.calls)).not.toContain(
      'private-close-secret',
    );
  });
});
