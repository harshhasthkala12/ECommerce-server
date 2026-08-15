import { BadRequestException, Injectable, PipeTransform } from '@nestjs/common';
import { Types } from 'mongoose';

export type IdentifierType = 'uuid' | 'objectId';

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

@Injectable()
export class IdentifierValidationPipe implements PipeTransform<string, string> {
  constructor(private readonly type: IdentifierType) {}

  transform(value: string): string {
    const isValid =
      this.type === 'uuid'
        ? UUID_PATTERN.test(value)
        : Types.ObjectId.isValid(value) &&
          new Types.ObjectId(value).toHexString() === value.toLowerCase();

    if (!isValid) {
      throw new BadRequestException(`Invalid ${this.type}`);
    }

    return value;
  }
}

export class UuidValidationPipe extends IdentifierValidationPipe {
  constructor() {
    super('uuid');
  }
}

export class ObjectIdValidationPipe extends IdentifierValidationPipe {
  constructor() {
    super('objectId');
  }
}
