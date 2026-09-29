import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class BlogCoverImageResponseDto {
  @ApiProperty()
  url!: string;

  @ApiProperty()
  altText!: string;
}

export class BlogCommentResponseDto {
  @ApiProperty()
  name!: string;

  @ApiProperty()
  number!: string;

  @ApiProperty()
  comment!: string;
}

export class BlogSeoResponseDto {
  @ApiProperty()
  metaTitle!: string;

  @ApiProperty()
  metaDescription!: string;

  @ApiProperty({ type: [String] })
  keywords!: string[];
}

export class BlogListItemResponseDto {
  @ApiProperty()
  blogId!: string;

  @ApiProperty()
  title!: string;

  @ApiProperty()
  slug!: string;

  @ApiProperty()
  excerpt!: string;

  @ApiProperty({ type: BlogCoverImageResponseDto })
  coverImage!: BlogCoverImageResponseDto;

  @ApiProperty()
  author!: string;

  @ApiProperty({ type: [String] })
  tags!: string[];

  @ApiProperty({ minimum: 0 })
  likes!: number;

  @ApiPropertyOptional({ type: String, format: 'date-time' })
  publishedAt?: Date;
}

export class BlogDetailResponseDto extends BlogListItemResponseDto {
  @ApiProperty()
  content!: string;

  @ApiProperty({ type: [BlogCommentResponseDto] })
  comments!: BlogCommentResponseDto[];

  @ApiProperty({ type: BlogSeoResponseDto })
  seo!: BlogSeoResponseDto;
}

export class BlogPaginationResponseDto {
  @ApiProperty({ example: 1 })
  page!: number;

  @ApiProperty({ example: 20 })
  limit!: number;

  @ApiProperty({ example: 42 })
  total!: number;

  @ApiProperty({ example: 3 })
  totalPages!: number;
}

export class BlogListDataResponseDto {
  @ApiProperty({ type: [BlogListItemResponseDto] })
  blogs!: BlogListItemResponseDto[];

  @ApiProperty({ type: BlogPaginationResponseDto })
  pagination!: BlogPaginationResponseDto;
}

export class BlogListApiResponseDto {
  @ApiProperty({ example: true })
  success!: boolean;

  @ApiProperty({ example: '2026-09-29T12:00:00.000Z' })
  timestamp!: string;

  @ApiProperty({ type: BlogListDataResponseDto })
  data!: BlogListDataResponseDto;
}

export class BlogDetailApiResponseDto {
  @ApiProperty({ example: true })
  success!: boolean;

  @ApiProperty({ example: '2026-09-29T12:00:00.000Z' })
  timestamp!: string;

  @ApiProperty({ type: BlogDetailResponseDto })
  data!: BlogDetailResponseDto;
}

export class BlogLikesResponseDto {
  @ApiProperty({ minimum: 0 })
  likes!: number;
}

export class BlogLikesApiResponseDto {
  @ApiProperty({ example: true })
  success!: boolean;

  @ApiProperty({ example: '2026-09-29T12:00:00.000Z' })
  timestamp!: string;

  @ApiProperty({ type: BlogLikesResponseDto })
  data!: BlogLikesResponseDto;
}

export class BlogCommentCountResponseDto {
  @ApiProperty({ minimum: 0 })
  commentCount!: number;
}

export class BlogCommentApiResponseDto {
  @ApiProperty({ example: true })
  success!: boolean;

  @ApiProperty({ example: '2026-09-29T12:00:00.000Z' })
  timestamp!: string;

  @ApiProperty({ type: BlogCommentCountResponseDto })
  data!: BlogCommentCountResponseDto;
}

export class BlogErrorResponseDto {
  @ApiProperty({ example: false })
  success!: boolean;

  @ApiProperty({ example: '2026-09-29T12:00:00.000Z' })
  timestamp!: string;

  @ApiProperty({ example: '/blogs/unknown-blog' })
  path!: string;

  @ApiProperty({ example: 404 })
  statusCode!: number;

  @ApiProperty({ example: 'Blog not found' })
  message!: string | string[];

  @ApiProperty({ example: 'BLOG_NOT_FOUND' })
  errorCode!: string;
}
