import { PaginationDto } from '../dto/pagination.dto';

export interface PaginationOptions {
  skip: number;
  limit: number;
}

export interface PaginationMeta {
  page: number;
  limit: number;
  totalItems: number;
  totalPages: number;
  hasNextPage: boolean;
  hasPreviousPage: boolean;
}

export interface PaginatedResult<T> {
  items: T[];
  meta: PaginationMeta;
}

export function getPaginationOptions(
  pagination: PaginationDto,
): PaginationOptions {
  return {
    skip: (pagination.page - 1) * pagination.limit,
    limit: pagination.limit,
  };
}

export function paginate<T>(
  items: T[],
  totalItems: number,
  pagination: PaginationDto,
): PaginatedResult<T> {
  const totalPages = Math.ceil(totalItems / pagination.limit);
  return {
    items,
    meta: {
      page: pagination.page,
      limit: pagination.limit,
      totalItems,
      totalPages,
      hasNextPage: pagination.page < totalPages,
      hasPreviousPage: pagination.page > 1,
    },
  };
}
