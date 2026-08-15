import { ProductFindOptions } from '../interfaces/product-query.interface';

export const PRODUCT_CACHE_TTL_SECONDS = 300;

export const PRODUCT_CACHE_KEYS = {
  list: (query: ProductFindOptions): string =>
    `products:list:${JSON.stringify(query)}`,
  detail: (slug: string): string => `products:detail:${slug}`,
  featured: (limit: number): string => `products:featured:${limit}`,
  newArrivals: (limit: number): string => `products:new:${limit}`,
  related: (id: string, limit: number): string =>
    `products:related:${id}:${limit}`,
} as const;
