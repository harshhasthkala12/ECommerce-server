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

export interface ProductCustomization {
  text: boolean;
  images: boolean;
  spotifyLink: boolean;
}

export interface ProductVariant {
  _id?: Types.ObjectId;
  sku: string;
  name: string;
  attributes: Record<string, string>;
  /** Catalog prices are INR major units (rupees). Orders convert once to paise. */
  price: number;
  imageUrl?: string;
  stockReference?: Types.ObjectId;
  isActive: boolean;
  isAvailable?: boolean;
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
  productId: string;
  name: string;
  slug: string;
  shortDescription?: string;
  longDescription?: string;
  category: Types.ObjectId;
  images: ProductImage[];
  variants: ProductVariant[];
  attributes: ProductAttribute[];
  customization: ProductCustomization;
  pricing: number;
  stockReference?: Types.ObjectId;
  seo: ProductSeo;
  status: ProductStatus;
  tags: string[];
  review_id: Types.ObjectId[];
  ratings: ProductRating;
  reviewCount: number;
  isAvailable: boolean;
  isFeatured: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export type ProductErrorCode =
  | 'VALIDATION_ERROR'
  | 'UNAUTHORIZED'
  | 'PRODUCT_NOT_FOUND'
  | 'PRODUCT_CONFLICT'
  | 'INTERNAL_SERVER_ERROR';

export interface ProductErrorResponse {
  success: false;
  timestamp: string;
  error: { code: ProductErrorCode; message: string };
}
