import {
  Controller,
  Get,
  Header,
  Param,
  Query,
  UseFilters,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiInternalServerErrorResponse,
  ApiConflictResponse,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
  ApiUnauthorizedResponse,
} from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { ObjectIdValidationPipe } from '../../common/pipes/identifier-validation.pipe';
import { ProductLimitQueryDto, ProductQueryDto } from './dto/product-query.dto';
import { ProductSlugParamDto } from './dto/product-param.dto';
import {
  ProductApiResponseDto,
  ProductArrayApiResponseDto,
  ProductErrorResponseDto,
  ProductListApiResponseDto,
} from './dto/product-response.dto';
import { PublicProduct } from './product.repository';
import { ProductService } from './product.service';
import { ProductExceptionFilter } from './filters/product-exception.filter';

const errorExample = (code: string, message: string) => ({
  success: false,
  timestamp: '2026-08-23T12:00:00.000Z',
  error: { code, message },
});

@ApiTags('Products')
@Public()
@UseFilters(ProductExceptionFilter)
@ApiBadRequestResponse({
  schema: { example: errorExample('VALIDATION_ERROR', 'Validation failed') },
})
@ApiInternalServerErrorResponse({
  schema: {
    example: errorExample('INTERNAL_SERVER_ERROR', 'Internal server error'),
  },
})
@ApiUnauthorizedResponse({
  schema: { example: errorExample('UNAUTHORIZED', 'Unauthorized') },
})
@ApiConflictResponse({
  schema: { example: errorExample('PRODUCT_CONFLICT', 'Product conflict') },
})
@Controller('products')
export class ProductController {
  constructor(private readonly productService: ProductService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=60, s-maxage=300')
  @ApiOperation({ summary: 'List active products' })
  @ApiOkResponse({ type: ProductListApiResponseDto })
  findAll(
    @Query() query: ProductQueryDto,
  ): ReturnType<ProductService['findAll']> {
    return this.productService.findAll(query);
  }

  @Get('featured')
  @Header('Cache-Control', 'public, max-age=60, s-maxage=300')
  @ApiOperation({ summary: 'List featured active products' })
  @ApiOkResponse({ type: ProductArrayApiResponseDto })
  findFeatured(@Query() query: ProductLimitQueryDto): Promise<PublicProduct[]> {
    return this.productService.findFeatured(query);
  }

  @Get('new-arrivals')
  @Header('Cache-Control', 'public, max-age=60, s-maxage=300')
  @ApiOperation({ summary: 'List newest active products' })
  @ApiOkResponse({ type: ProductArrayApiResponseDto })
  findNewArrivals(
    @Query() query: ProductLimitQueryDto,
  ): Promise<PublicProduct[]> {
    return this.productService.findNewArrivals(query);
  }

  @Get('related/:id')
  @Header('Cache-Control', 'public, max-age=60, s-maxage=300')
  @ApiOperation({ summary: 'List related active products' })
  @ApiParam({ name: 'id', description: 'Source product ObjectId' })
  @ApiOkResponse({ type: ProductArrayApiResponseDto })
  findRelated(
    @Param('id', new ObjectIdValidationPipe()) id: string,
    @Query() query: ProductLimitQueryDto,
  ): Promise<PublicProduct[]> {
    return this.productService.findRelated(id, query);
  }

  @Get(':slug')
  @Header('Cache-Control', 'public, max-age=60, s-maxage=300')
  @ApiOperation({ summary: 'Get an active product by slug' })
  @ApiParam({ name: 'slug' })
  @ApiOkResponse({ type: ProductApiResponseDto })
  @ApiNotFoundResponse({
    type: ProductErrorResponseDto,
    description: 'Product not found',
  })
  findBySlug(@Param() params: ProductSlugParamDto): Promise<PublicProduct> {
    return this.productService.findBySlug(params.slug);
  }
}
