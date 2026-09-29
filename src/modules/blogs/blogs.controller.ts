import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  HttpStatus,
  Param,
  Post,
  Query,
} from '@nestjs/common';
import {
  ApiBadRequestResponse,
  ApiBody,
  ApiNotFoundResponse,
  ApiOkResponse,
  ApiOperation,
  ApiParam,
  ApiTags,
} from '@nestjs/swagger';
import { Public } from '../../common/decorators/public.decorator';
import { BlogsService } from './blogs.service';
import { BlogSlugParamDto } from './dto/blog-param.dto';
import { BlogQueryDto } from './dto/blog-query.dto';
import {
  BlogCommentApiResponseDto,
  BlogDetailApiResponseDto,
  BlogErrorResponseDto,
  BlogLikesApiResponseDto,
  BlogListApiResponseDto,
} from './dto/blog-response.dto';
import { CreateBlogCommentDto } from './dto/create-blog-comment.dto';

@ApiTags('Blogs')
@Public()
@Controller('blogs')
export class BlogsController {
  constructor(private readonly blogsService: BlogsService) {}

  @Get()
  @Header('Cache-Control', 'public, max-age=60, s-maxage=300')
  @ApiOperation({ summary: 'List published blogs' })
  @ApiOkResponse({ type: BlogListApiResponseDto })
  @ApiBadRequestResponse({ type: BlogErrorResponseDto })
  findAll(@Query() query: BlogQueryDto): ReturnType<BlogsService['findAll']> {
    return this.blogsService.findAll(query);
  }

  @Get(':slug')
  @Header('Cache-Control', 'public, max-age=60, s-maxage=300')
  @ApiOperation({ summary: 'Get a published blog by slug' })
  @ApiParam({ name: 'slug', example: 'thoughtful-wedding-gift-ideas' })
  @ApiOkResponse({ type: BlogDetailApiResponseDto })
  @ApiBadRequestResponse({ type: BlogErrorResponseDto })
  @ApiNotFoundResponse({ type: BlogErrorResponseDto })
  findBySlug(@Param() params: BlogSlugParamDto) {
    return this.blogsService.findBySlug(params.slug);
  }

  @Post(':slug/like')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Increment likes for a published blog' })
  @ApiParam({ name: 'slug', example: 'thoughtful-wedding-gift-ideas' })
  @ApiOkResponse({ type: BlogLikesApiResponseDto })
  @ApiBadRequestResponse({ type: BlogErrorResponseDto })
  @ApiNotFoundResponse({ type: BlogErrorResponseDto })
  incrementLikes(@Param() params: BlogSlugParamDto) {
    return this.blogsService.incrementLikes(params.slug);
  }

  @Post(':slug/comment')
  @HttpCode(HttpStatus.OK)
  @ApiOperation({ summary: 'Add a comment to a published blog' })
  @ApiParam({ name: 'slug', example: 'thoughtful-wedding-gift-ideas' })
  @ApiBody({ type: CreateBlogCommentDto })
  @ApiOkResponse({ type: BlogCommentApiResponseDto })
  @ApiBadRequestResponse({ type: BlogErrorResponseDto })
  @ApiNotFoundResponse({ type: BlogErrorResponseDto })
  addComment(
    @Param() params: BlogSlugParamDto,
    @Body() comment: CreateBlogCommentDto,
  ) {
    return this.blogsService.addComment(params.slug, comment);
  }
}
