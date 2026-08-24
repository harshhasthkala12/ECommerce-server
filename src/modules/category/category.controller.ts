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
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { ProductExceptionFilter } from '../product/filters/product-exception.filter';
import { ProductErrorResponseDto } from '../product/dto/product-response.dto';
import { CategoryProductQueryDto } from './dto/category-product-query.dto';
import { CategorySlugParamDto } from './dto/category-param.dto';
import {
  CategoryDetailApiResponseDto,
  CategoryErrorResponseDto,
  CategoryListApiResponseDto,
  CategoryProductsApiResponseDto,
  CategoryTreeApiResponseDto,
} from './dto/category-response.dto';
import { PublicCategory } from './category.repository';
import { CategoryService, CategoryTreeNode } from './category.service';

@ApiTags('Categories')
@Public()
@Controller('categories')
export class CategoryController {
  constructor(private readonly categoryService: CategoryService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=300, s-maxage=900')
  @ApiOperation({ summary: 'List all active categories' })
  @ApiOkResponse({ type: CategoryListApiResponseDto })
  findAll(): Promise<PublicCategory[]> {
    return this.categoryService.findAll();
  }

  @Get('tree')
  @Header('Cache-Control', 'public, max-age=300, s-maxage=900')
  @ApiOperation({ summary: 'Get the active category hierarchy' })
  @ApiOkResponse({ type: CategoryTreeApiResponseDto })
  findTree(): Promise<CategoryTreeNode[]> {
    return this.categoryService.findTree();
  }

  @Get(':slug/children')
  @Header('Cache-Control', 'public, max-age=300, s-maxage=900')
  @ApiOperation({ summary: 'List direct active children of a category' })
  @ApiParam({ name: 'slug', example: 'mens-shoes' })
  @ApiOkResponse({ type: CategoryListApiResponseDto })
  @ApiBadRequestResponse({
    type: CategoryErrorResponseDto,
    description: 'Invalid slug',
  })
  @ApiNotFoundResponse({
    type: CategoryErrorResponseDto,
    description: 'Category not found',
  })
  findChildren(
    @Param() params: CategorySlugParamDto,
  ): Promise<PublicCategory[]> {
    return this.categoryService.findChildren(params.slug);
  }

  @Get(':slug/products')
  @Header('Cache-Control', 'public, max-age=60, s-maxage=300')
  @ApiOperation({ summary: 'List active products in a category' })
  @ApiParam({ name: 'slug', example: 'mens-shoes' })
  @ApiOkResponse({ type: CategoryProductsApiResponseDto })
  @ApiBadRequestResponse({
    type: ProductErrorResponseDto,
    description: 'Invalid slug or query parameters',
  })
  @ApiNotFoundResponse({
    type: ProductErrorResponseDto,
    description: 'Category not found',
  })
  @UseFilters(ProductExceptionFilter)
  findProducts(
    @Param() params: CategorySlugParamDto,
    @Query() query: CategoryProductQueryDto,
  ): ReturnType<CategoryService['findProducts']> {
    return this.categoryService.findProducts(params.slug, query);
  }

  @Get(':slug')
  @Header('Cache-Control', 'public, max-age=300, s-maxage=900')
  @ApiOperation({ summary: 'Get an active category by slug' })
  @ApiParam({ name: 'slug', example: 'mens-shoes' })
  @ApiOkResponse({ type: CategoryDetailApiResponseDto })
  @ApiBadRequestResponse({
    type: CategoryErrorResponseDto,
    description: 'Invalid slug',
  })
  @ApiNotFoundResponse({
    type: CategoryErrorResponseDto,
    description: 'Category not found',
  })
  findBySlug(@Param() params: CategorySlugParamDto): Promise<PublicCategory> {
    return this.categoryService.findBySlug(params.slug);
  }
}
