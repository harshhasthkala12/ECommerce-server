export const USER_ROLES = {
  CUSTOMER: 'customer',
  ADMIN: 'admin',
  SUPPORT: 'support',
} as const;

export type UserRole = (typeof USER_ROLES)[keyof typeof USER_ROLES];
