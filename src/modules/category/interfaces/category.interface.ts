import { Types } from 'mongoose';

export interface CategoryImage {
  url: string;
  altText?: string;
}

export interface CategorySeo {
  title?: string;
  description?: string;
  keywords: string[];
  canonicalUrl?: string;
}

export interface CategoryTreeItem {
  name: string;
  slug: string;
  description?: string;
  image?: CategoryImage;
  seo: CategorySeo;
  parent?: Types.ObjectId;
  ancestors: Types.ObjectId[];
  level: number;
  sortOrder: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}
