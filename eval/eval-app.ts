import { randomBytes } from 'node:crypto';
import { appendFile, readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { dropChunkIndexes } from '../test/drop-chunk-index';
import { FakeOpenAi } from '../test/fake-openai';

const CORPUS_DIR = join(__dirname, 'corpus');

export async function readEvalJson<T>(file: string): Promise<T> {
  return JSON.parse(await readFile(join(__dirname, file), 'utf8')) as T;
}

export async function writeReport(report: string) {
  console.log(report);
  if (process.env.GITHUB_STEP_SUMMARY) {
    await appendFile(process.env.GITHUB_STEP_SUMMARY, `${report}\n`);
  }
}

// Boots the app context on a throwaway chunk index holding the eval corpus.
// The callback returns whether the run met its thresholds.
export async function runWithEvalApp(
  options: { fakeOpenAi: boolean },
  run: (app: INestApplicationContext) => Promise<boolean>
) {
  const fake = options.fakeOpenAi ? new FakeOpenAi() : undefined;
  if (fake) {
    await fake.start();
    process.env.OPENAI_BASE_URL = fake.baseUrl;
    process.env.OPENAI_API_KEY = 'sk-fake';
  }
  const alias = `eval-chunks-${randomBytes(4).toString('hex')}`;
  process.env.CHUNKS_INDEX = alias;

  // ConfigModule validates the env when app.module is loaded, so it's imported after the env is set.
  const { AppModule } = await import('../src/app.module');
  const { ChunkIndexService } = await import('../src/chunks/chunk-index.service');
  const { DocumentIngestionService } = await import('../src/documents/document-ingestion.service');

  const app = await NestFactory.createApplicationContext(AppModule, { logger: ['warn', 'error'] });
  let passed = false;
  try {
    await app.get(ChunkIndexService).ensureIndex();
    const ingestion = app.get(DocumentIngestionService);
    for (const file of (await readdir(CORPUS_DIR)).filter((name) => name.endsWith('.md')).sort()) {
      const content = await readFile(join(CORPUS_DIR, file), 'utf8');
      await ingestion.ingestMarkdown({ source: file, content });
    }

    passed = await run(app);
  } finally {
    await app.close();
    await dropChunkIndexes(alias);
    await fake?.stop();
  }

  if (!passed) {
    process.exitCode = 1;
  }
}
