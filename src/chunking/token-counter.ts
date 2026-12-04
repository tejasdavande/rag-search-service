import { Tiktoken } from 'js-tiktoken/lite';
import cl100kBase from 'js-tiktoken/ranks/cl100k_base';

const encoding = new Tiktoken(cl100kBase);

export function countTokens(text: string): number {
  return encoding.encode(text, [], []).length;
}
