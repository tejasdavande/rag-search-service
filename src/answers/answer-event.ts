import { CitationDto } from './dto/answer-response.dto';

export type AnswerEvent =
  | { event: 'sources'; data: { reranked: boolean; sources: CitationDto[] } }
  | { event: 'delta'; data: { text: string } }
  | { event: 'done'; data: { answer: string; citations: CitationDto[] } }
  | { event: 'error'; data: { message: string } };
