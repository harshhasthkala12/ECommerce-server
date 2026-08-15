import { Types } from 'mongoose';

export interface CustomerAddress {
  _id: Types.ObjectId;
  label: string;
  fullName: string;
  phone: string;
  addressLine1: string;
  addressLine2?: string;
  landmark?: string;
  city: string;
  state: string;
  postalCode: string;
  country: string;
  isDefault: boolean;
  createdAt: Date;
  updatedAt: Date;
}

export interface FirebaseCustomerIdentity {
  firebaseUid: string;
  name: string;
  email?: string;
  phone?: string;
}
