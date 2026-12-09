import { Module } from '@nestjs/common';
import { OpenAiModule } from '../openai/openai.module';
import { SearchModule } from '../search/search.module';
import { AnswerService } from './answer.service';
import { AnswersController } from './answers.controller';

@Module({
  imports: [SearchModule, OpenAiModule],
  controllers: [AnswersController],
  providers: [AnswerService],
})
export class AnswersModule {}
