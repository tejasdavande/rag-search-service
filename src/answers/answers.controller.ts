import { Body, Controller, HttpCode, HttpStatus, Post } from '@nestjs/common';
import { AnswerService } from './answer.service';
import { AskQuestionDto } from './dto/ask-question.dto';
import { AnswerResponseDto } from './dto/answer-response.dto';

@Controller('answers')
export class AnswersController {
  constructor(private readonly answerService: AnswerService) {}

  @Post()
  @HttpCode(HttpStatus.OK)
  answer(@Body() dto: AskQuestionDto): Promise<AnswerResponseDto> {
    return this.answerService.answer(dto);
  }
}
