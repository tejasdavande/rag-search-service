import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { SearchChunksDto } from './dto/search-chunks.dto';
import { SearchResponseDto } from './dto/search-response.dto';
import { SearchService } from './search.service';

@Controller('search')
export class SearchController {
  constructor(private readonly searchService: SearchService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  search(@Body() dto: SearchChunksDto): Promise<SearchResponseDto> {
    return this.searchService.search(dto);
  }
}
