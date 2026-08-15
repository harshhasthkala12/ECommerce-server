export interface SearchFilter {
  $or: Array<Record<string, RegExp>>;
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function createSearchFilter<T extends object>(
  searchTerm: string | undefined,
  fields: readonly (keyof T)[],
): SearchFilter | Record<string, never> {
  const term = searchTerm?.trim();
  if (!term || fields.length === 0) {
    return {};
  }

  const expression = new RegExp(escapeRegExp(term), 'i');
  return {
    $or: fields.map((field) => ({ [String(field)]: expression })),
  };
}
