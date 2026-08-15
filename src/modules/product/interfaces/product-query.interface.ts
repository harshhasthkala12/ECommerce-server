import { ProductSort } from '../enums/product-sort.enum';

export interface ProductFindOptions {
  page: number;
  limit: number;
  search?: string;
  category?: string | string[];
  minPrice?: number;
  maxPrice?: number;
  rating?: number;
  available?: boolean;
  sort: ProductSort;
}

export interface ProductListResult<T> {
  items: T[];
  total: number;
}
