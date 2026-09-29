import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
  IsNotEmpty,
  IsPhoneNumber,
  IsString,
  MaxLength,
} from 'class-validator';

const trim = ({ value }: { value: unknown }): unknown =>
  typeof value === 'string' ? value.trim() : value;

export class CreateBlogCommentDto {
  @ApiProperty({ example: 'Rahul', maxLength: 100 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(100)
  name!: string;

  @ApiProperty({ example: '9876543210' })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @IsPhoneNumber('IN', { message: 'number must be a valid phone number' })
  number!: string;

  @ApiProperty({ example: 'Loved this article!', maxLength: 1000 })
  @Transform(trim)
  @IsString()
  @IsNotEmpty()
  @MaxLength(1000)
  comment!: string;
}
