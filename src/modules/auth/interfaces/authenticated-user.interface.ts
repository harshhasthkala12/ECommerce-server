export interface AuthenticatedUser {
  customerId: string;
  firebaseUid: string;
  phone: string;
  name: string;
}

export interface FirebaseIdentity {
  firebaseUid: string;
  phone: string;
  name: string;
}
