import {
  registerDecorator,
  ValidationArguments,
  ValidationOptions,
} from 'class-validator';

export const PRODUCT_VALIDATION = {
  NAME_MAX_LENGTH: 200,
  SLUG_MAX_LENGTH: 220,
  SHORT_DESCRIPTION_MAX_LENGTH: 500,
  TAG_MAX_LENGTH: 60,
  MAX_IMAGES: 20,
  MAX_TAGS: 30,
} as const;

interface PriceRangeTarget {
  minPrice?: number;
}

export function IsValidPriceRange(
  validationOptions?: ValidationOptions,
): PropertyDecorator {
  return (target: object, propertyName: string | symbol): void => {
    registerDecorator({
      name: 'isValidPriceRange',
      target: target.constructor,
      propertyName: String(propertyName),
      options: validationOptions,
      validator: {
        validate(value: unknown, args: ValidationArguments): boolean {
          if (value === undefined) return true;
          if (typeof value !== 'number') return false;
          const object = args.object as PriceRangeTarget;
          return object.minPrice === undefined || value >= object.minPrice;
        },
      },
    });
  };
}
