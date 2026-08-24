import { Types } from 'mongoose';

export interface CategoryImage {
  url: string;
}

export interface CategorySeo {
  title?: string;
  description?: string;
  keywords: string[];
}

export interface CategoryTreeItem {
  name: string;
  slug: string;
  description?: string;
  image?: CategoryImage;
  seo: CategorySeo;
  parent?: Types.ObjectId | null;
  ancestors: Types.ObjectId[];
  level: number;
  productCount: number;
  isActive: boolean;
  createdAt: Date;
  updatedAt: Date;
}
