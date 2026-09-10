import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  IsArray,
  IsEmail,
  IsEnum,
  IsInt,
  IsMongoId,
  IsObject,
  IsOptional,
  IsPhoneNumber,
  IsString,
  Length,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import {
  MAX_ORDER_ITEMS,
  MAX_ORDER_QUANTITY,
} from '../constants/order.constants';
import { PaymentMethod } from '../enums/order-status.enum';

export class CustomerDto {
  @ApiProperty() @IsString() @Length(1, 120) name!: string;
  @ApiProperty() @IsPhoneNumber() phone!: string;
  @ApiPropertyOptional() @IsOptional() @IsEmail() email?: string;
}
export class AddressDto {
  @ApiProperty() @IsString() @Length(1, 120) fullName!: string;
  @ApiProperty() @IsPhoneNumber() phone!: string;
  @ApiPropertyOptional() @IsOptional() @IsEmail() email?: string;
  @ApiProperty() @IsString() @Length(1, 200) addressLine1!: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  addressLine2?: string;
  @ApiProperty() @IsString() @Length(1, 100) city!: string;
  @ApiProperty() @IsString() @Length(1, 100) state!: string;
  @ApiProperty()
  @IsString()
  @Matches(/^[A-Za-z0-9 -]{3,12}$/)
  postalCode!: string;
  @ApiProperty({ example: 'IN' })
  @IsString()
  @Matches(/^[A-Z]{2}$/)
  country!: string;
  @ApiPropertyOptional()
  @IsOptional()
  @IsString()
  @MaxLength(200)
  landmark?: string;
}
export class OrderItemCustomizationDto {
  @ApiPropertyOptional({ example: 'Happy Birthday' })
  @IsOptional()
  @IsString()
  text?: string;

  @ApiPropertyOptional({
    type: [String],
    example: ['https://firebasestorage.googleapis.com/v0/b/example/custom.png'],
  })
  @IsOptional()
  @IsArray()
  @IsString({ each: true })
  images?: string[];

  @ApiPropertyOptional({
    example: 'https://open.spotify.com/track/123456',
  })
  @IsOptional()
  @IsString()
  @Matches(/^https:\/\/open\.spotify\.com\//)
  spotifyLink?: string;
}
export class CreateOrderItemDto {
  @ApiProperty() @IsMongoId() productId!: string;
  @ApiPropertyOptional() @IsOptional() @IsMongoId() variantId?: string;
  @ApiProperty({ minimum: 1, maximum: MAX_ORDER_QUANTITY })
  @IsInt()
  @Min(1)
  @Max(MAX_ORDER_QUANTITY)
  quantity!: number;

  @ApiPropertyOptional({ type: OrderItemCustomizationDto })
  @ValidateNested()
  @IsOptional()
  @Type(() => OrderItemCustomizationDto)
  customization?: OrderItemCustomizationDto;
}
export class CreateOrderDto {
  @ApiProperty({ type: CustomerDto })
  @ValidateNested()
  @Type(() => CustomerDto)
  customer!: CustomerDto;
  @ApiProperty({ type: AddressDto })
  @ValidateNested()
  @Type(() => AddressDto)
  shipping!: AddressDto;
  @ApiPropertyOptional({ type: AddressDto })
  @IsOptional()
  @ValidateNested()
  @Type(() => AddressDto)
  billing?: AddressDto;
  @ApiProperty({ type: [CreateOrderItemDto] })
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(MAX_ORDER_ITEMS)
  @ValidateNested({ each: true })
  @Type(() => CreateOrderItemDto)
  items!: CreateOrderItemDto[];
  @ApiPropertyOptional({ enum: PaymentMethod, default: PaymentMethod.COD })
  @IsOptional()
  @IsEnum(PaymentMethod)
  paymentMethod: PaymentMethod = PaymentMethod.COD;
  // Unknown client totals/prices are rejected by the global whitelist pipe.
  @ApiPropertyOptional() @IsOptional() @IsObject() metadata?: Record<
    string,
    unknown
  >;
}
