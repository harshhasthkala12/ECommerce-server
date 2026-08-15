export function startOfUtcDay(date: Date | string | number): Date {
  const value = new Date(date);
  assertValidDate(value);
  value.setUTCHours(0, 0, 0, 0);
  return value;
}

export function endOfUtcDay(date: Date | string | number): Date {
  const value = new Date(date);
  assertValidDate(value);
  value.setUTCHours(23, 59, 59, 999);
  return value;
}

export function addDays(date: Date, days: number): Date {
  const value = new Date(date);
  assertValidDate(value);
  value.setUTCDate(value.getUTCDate() + days);
  return value;
}

export function isWithinRange(date: Date, start: Date, end: Date): boolean {
  return date.getTime() >= start.getTime() && date.getTime() <= end.getTime();
}

function assertValidDate(date: Date): void {
  if (Number.isNaN(date.getTime())) {
    throw new RangeError('Invalid date');
  }
}
