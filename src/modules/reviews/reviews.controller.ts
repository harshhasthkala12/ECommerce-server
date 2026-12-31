import {
  Body,
  Controller,
  Delete,
  Get,
  Param,
  Post,
  Put,
  Query,
  UploadedFiles,
  UseInterceptors,
} from '@nestjs/common';
import { FilesInterceptor } from '@nestjs/platform-express';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { CurrentUser } from '../auth/decorators/current-user.decorator';
import type { AuthenticatedUser } from '../auth/interfaces/authenticated-user.interface';
import { Public } from '../../common/decorators/public.decorator';
import {
  CreateReviewDto,
  ReviewQueryDto,
  UpdateReviewDto,
} from './dto/review.dto';
import { ReviewsService, type ReviewUpload } from './reviews.service';

const imageUpload = FilesInterceptor('images', 5, {
  limits: { fileSize: 10 * 1024 * 1024 },
});

@ApiTags('Reviews')
@Controller('reviews')
export class ReviewsController {
  constructor(private readonly reviews: ReviewsService) {}

  @Public()
  @Get('product/:productId')
  @ApiOperation({ summary: 'List approved product reviews' })
  product(
    @Param('productId') productId: string,
    @Query() query: ReviewQueryDto,
  ) {
    return this.reviews.productReviews(productId, query);
  }

  @Get('me')
  @ApiBearerAuth('firebase-auth')
  @ApiOperation({ summary: 'List your reviews, including moderation status' })
  me(@CurrentUser() user: AuthenticatedUser, @Query() query: ReviewQueryDto) {
    return this.reviews.mine(user, query);
  }

  @Post()
  @ApiBearerAuth('firebase-auth')
  @UseInterceptors(imageUpload)
  @ApiOperation({
    summary: 'Submit a pending review; optional multipart images',
  })
  create(
    @Body() dto: CreateReviewDto,
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFiles() images: ReviewUpload[],
  ) {
    return this.reviews.create(dto, user, images ?? []);
  }

  @Put(':reviewId')
  @ApiBearerAuth('firebase-auth')
  @UseInterceptors(imageUpload)
  @ApiOperation({
    summary: 'Edit your review; editing returns it to pending moderation',
  })
  update(
    @Param('reviewId') reviewId: string,
    @Body() dto: UpdateReviewDto,
    @CurrentUser() user: AuthenticatedUser,
    @UploadedFiles() images: ReviewUpload[],
  ) {
    return this.reviews.update(reviewId, dto, user, images ?? []);
  }

  @Delete(':reviewId')
  @ApiBearerAuth('firebase-auth')
  @ApiOperation({ summary: 'Delete your review' })
  remove(
    @Param('reviewId') reviewId: string,
    @CurrentUser() user: AuthenticatedUser,
  ) {
    return this.reviews.remove(reviewId, user);
  }
}
