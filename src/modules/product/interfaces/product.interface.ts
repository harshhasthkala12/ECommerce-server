import { Types } from 'mongoose';
import { ProductStatus } from '../../../common/constants/product-status.constant';

export interface ProductImage {
  url: string;
  altText?: string;
  position: number;
}

export interface ProductAttribute {
  name: string;
  values: string[];
}

export interface ProductSpecification {
  name: string;
  value: string;
  group?: string;
}

export interface ProductVariant {
  sku: string;
  name: string;
  attributes: Record<string, string>;
  price?: number;
  compareAtPrice?: number;
  imageUrl?: string;
  stockReference?: Types.ObjectId;
  isActive: boolean;
}

export interface ProductSeo {
  title?: string;
  description?: string;
  keywords: string[];
  canonicalUrl?: string;
}

export interface ProductRating {
  average: number;
  distribution: Record<string, number>;
}

export interface ProductCatalogItem {
  name: string;
  slug: string;
  shortDescription?: string;
  longDescription?: string;
  category: Types.ObjectId;
  images: ProductImage[];
  variants: ProductVariant[];
  attributes: ProductAttribute[];
  specifications: ProductSpecification[];
  pricing: number;
  stockReference?: Types.ObjectId;
  seo: ProductSeo;
  status: ProductStatus;
  tags: string[];
  ratings: ProductRating;
  reviewCount: number;
  isAvailable: boolean;
  isFeatured: boolean;
  createdAt: Date;
  updatedAt: Date;
}
