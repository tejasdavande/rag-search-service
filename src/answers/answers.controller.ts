import { Body, Controller, HttpCode, HttpStatus, Post, Res } from '@nestjs/common';
import { Response } from 'express';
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

  @Post('stream')
  async stream(@Body() dto: AskQuestionDto, @Res() res: Response): Promise<void> {
    const abort = new AbortController();
    res.on('close', () => abort.abort());

    const events = await this.answerService.stream(dto, abort.signal);

    res.status(HttpStatus.OK).set({
      'content-type': 'text/event-stream',
      'cache-control': 'no-cache',
      'x-accel-buffering': 'no',
    });
    res.flushHeaders();
    for await (const { event, data } of events) {
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    }
    res.end();
  }
}
