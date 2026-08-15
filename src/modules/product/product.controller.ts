import { Controller, Get, Header, Param, Query } from '@nestjs/common';
import {
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { ObjectIdValidationPipe } from '../../common/pipes/identifier-validation.pipe';
import { PaginatedResult } from '../../shared/helpers/pagination.helper';
import { ProductLimitQueryDto, ProductQueryDto } from './dto/product-query.dto';
import { ProductSlugParamDto } from './dto/product-param.dto';
import { ProductResponseDto } from './dto/product-response.dto';
import { PublicProduct } from './product.repository';
import { ProductService } from './product.service';

@ApiTags('Products')
@Public()
@Controller('products')
export class ProductController {
  constructor(private readonly productService: ProductService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=60, s-maxage=300')
  @ApiOperation({ summary: 'List active products' })
  @ApiOkResponse({ description: 'Paginated active products' })
  findAll(
    @Query() query: ProductQueryDto,
  ): Promise<PaginatedResult<PublicProduct>> {
    return this.productService.findAll(query);
  }

  @Get('featured')
  @Header('Cache-Control', 'public, max-age=60, s-maxage=300')
  @ApiOperation({ summary: 'List featured active products' })
  @ApiOkResponse({ type: ProductResponseDto, isArray: true })
  findFeatured(@Query() query: ProductLimitQueryDto): Promise<PublicProduct[]> {
    return this.productService.findFeatured(query);
  }

  @Get('new-arrivals')
  @Header('Cache-Control', 'public, max-age=60, s-maxage=300')
  @ApiOperation({ summary: 'List newest active products' })
  @ApiOkResponse({ type: ProductResponseDto, isArray: true })
  findNewArrivals(
    @Query() query: ProductLimitQueryDto,
  ): Promise<PublicProduct[]> {
    return this.productService.findNewArrivals(query);
  }

  @Get('related/:id')
  @Header('Cache-Control', 'public, max-age=60, s-maxage=300')
  @ApiOperation({ summary: 'List related active products' })
  @ApiParam({ name: 'id', description: 'Source product ObjectId' })
  @ApiOkResponse({ type: ProductResponseDto, isArray: true })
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
  @ApiOkResponse({ type: ProductResponseDto })
  @ApiNotFoundResponse({ description: 'Product not found' })
  findBySlug(@Param() params: ProductSlugParamDto): Promise<PublicProduct> {
    return this.productService.findBySlug(params.slug);
  }
}
