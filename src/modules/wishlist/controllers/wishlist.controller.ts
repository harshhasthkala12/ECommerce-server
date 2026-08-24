import { Controller, Delete, Get, Param, Post } from '@nestjs/common';
import {
  ApiBearerAuth,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { CurrentUser } from '../../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../../auth/interfaces/authenticated-user.interface';
import { WishlistProductParamDto } from '../dto/wishlist-param.dto';
import { WishlistResponseDto } from '../dto/wishlist-response.dto';
import { WishlistService } from '../services/wishlist.service';

@ApiTags('Wishlist')
@ApiBearerAuth('firebase-auth')
@ApiUnauthorizedResponse({ description: 'Invalid or expired Firebase token' })
@Controller('wishlist')
export class WishlistController {
  constructor(private readonly wishlist: WishlistService) {}

  @Get()
  @ApiOperation({ summary: 'Get the authenticated customer wishlist' })
  @ApiOkResponse({ type: WishlistResponseDto })
  get(@CurrentUser() user: AuthenticatedUser) {
    return this.wishlist.get(user.customerId);
  }

  @Post(':productId')
  @ApiOperation({ summary: 'Add an active product to the wishlist' })
  @ApiOkResponse({ type: WishlistResponseDto })
  @ApiNotFoundResponse({ description: 'Product not found' })
  @ApiConflictResponse({ description: 'Product is already in the wishlist' })
  add(
    @CurrentUser() user: AuthenticatedUser,
    @Param() params: WishlistProductParamDto,
  ) {
    return this.wishlist.add(user.customerId, params.productId);
  }

  @Delete(':productId')
  @ApiOperation({ summary: 'Remove a product from the wishlist' })
  @ApiOkResponse({ type: WishlistResponseDto })
  remove(
    @CurrentUser() user: AuthenticatedUser,
    @Param() params: WishlistProductParamDto,
  ) {
    return this.wishlist.remove(user.customerId, params.productId);
  }
}
