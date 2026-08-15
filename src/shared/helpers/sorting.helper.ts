export type SortDirection = 1 | -1;
export type SortOptions<T> = Partial<Record<keyof T, SortDirection>>;

export function createSortOptions<T extends object>(
  sort: string | undefined,
  allowedFields: readonly (keyof T)[],
  fallback: SortOptions<T> = {},
): SortOptions<T> {
  if (!sort) {
    return fallback;
  }

  const allowed = new Set<PropertyKey>(allowedFields);
  const result: SortOptions<T> = {};

  for (const token of sort.split(',')) {
    const normalized = token.trim();
    const direction: SortDirection = normalized.startsWith('-') ? -1 : 1;
    const field = normalized.replace(/^[+-]/, '') as keyof T;

    if (field && allowed.has(field)) {
      result[field] = direction;
    }
  }

  return Object.keys(result).length > 0 ? result : fallback;
}
