import 'reflect-metadata';
import { validate } from './env.validator';

describe('validate', () => {
  const base = {
    PORT: '3000',
    ELASTICSEARCH_URL: 'http://localhost:9200',
    OPENAI_API_KEY: 'sk-test',
  };

  it('converts PORT to a number', () => {
    expect(validate(base).PORT).toBe(3000);
  });

  it('accepts http and https urls with an optional trailing slash', () => {
    expect(() =>
      validate({ ...base, ELASTICSEARCH_URL: 'https://es.example.net:443/' })
    ).not.toThrow();
  });

  it('rejects a missing ELASTICSEARCH_URL or one without a scheme or with a path', () => {
    expect(() => validate({ ...base, ELASTICSEARCH_URL: undefined })).toThrow();
    expect(() => validate({ ...base, ELASTICSEARCH_URL: 'localhost:9200' })).toThrow();
    expect(() => validate({ ...base, ELASTICSEARCH_URL: 'http://localhost:9200/docs' })).toThrow();
  });

  it('allows ELASTICSEARCH_API_KEY to be unset but not empty', () => {
    expect(validate(base).ELASTICSEARCH_API_KEY).toBeUndefined();
    expect(validate({ ...base, ELASTICSEARCH_API_KEY: 'key' }).ELASTICSEARCH_API_KEY).toBe('key');
    expect(() => validate({ ...base, ELASTICSEARCH_API_KEY: '' })).toThrow();
  });

  it('defaults CHUNKS_INDEX and EMBEDDING_DIMENSIONS', () => {
    const env = validate(base);

    expect(env.CHUNKS_INDEX).toBe('chunks');
    expect(env.EMBEDDING_DIMENSIONS).toBe(1536);
  });

  it('converts EMBEDDING_DIMENSIONS and keeps it within what elasticsearch allows', () => {
    expect(validate({ ...base, EMBEDDING_DIMENSIONS: '768' }).EMBEDDING_DIMENSIONS).toBe(768);
    expect(() => validate({ ...base, EMBEDDING_DIMENSIONS: '0' })).toThrow();
    expect(() => validate({ ...base, EMBEDDING_DIMENSIONS: '4097' })).toThrow();
    expect(() => validate({ ...base, EMBEDDING_DIMENSIONS: '1.5' })).toThrow();
  });

  it('rejects CHUNKS_INDEX values elasticsearch would not take as an alias', () => {
    expect(validate({ ...base, CHUNKS_INDEX: 'docs_chunks-2' }).CHUNKS_INDEX).toBe('docs_chunks-2');
    expect(() => validate({ ...base, CHUNKS_INDEX: 'Chunks' })).toThrow();
    expect(() => validate({ ...base, CHUNKS_INDEX: '_chunks' })).toThrow();
    expect(() => validate({ ...base, CHUNKS_INDEX: 'chunks*' })).toThrow();
    expect(() => validate({ ...base, CHUNKS_INDEX: '' })).toThrow();
  });

  it('requires OPENAI_API_KEY', () => {
    expect(() => validate({ ...base, OPENAI_API_KEY: undefined })).toThrow();
    expect(() => validate({ ...base, OPENAI_API_KEY: '' })).toThrow();
  });

  it('takes an optional OPENAI_BASE_URL with a path', () => {
    expect(validate(base).OPENAI_BASE_URL).toBeUndefined();
    expect(validate({ ...base, OPENAI_BASE_URL: 'http://localhost:8080/v1' }).OPENAI_BASE_URL).toBe(
      'http://localhost:8080/v1'
    );
    expect(() => validate({ ...base, OPENAI_BASE_URL: 'localhost:8080/v1' })).toThrow();
  });

  it('defaults EMBEDDING_MODEL to text-embedding-3-small', () => {
    expect(validate(base).EMBEDDING_MODEL).toBe('text-embedding-3-small');
    expect(() => validate({ ...base, EMBEDDING_MODEL: 'bad model' })).toThrow();
  });

  it('defaults CHAT_MODEL to gpt-4.1-mini', () => {
    expect(validate(base).CHAT_MODEL).toBe('gpt-4.1-mini');
    expect(validate({ ...base, CHAT_MODEL: 'gpt-4o' }).CHAT_MODEL).toBe('gpt-4o');
    expect(() => validate({ ...base, CHAT_MODEL: '' })).toThrow();
  });

  it('leaves reranking off unless RERANK_URL is set', () => {
    const env = validate(base);

    expect(env.RERANK_URL).toBeUndefined();
    expect(env.RERANK_API_KEY).toBeUndefined();
    expect(env.RERANK_MODEL).toBe('rerank-v3.5');
  });

  it('takes a RERANK_URL with a path, a non-empty RERANK_API_KEY and a model id with slashes', () => {
    const env = validate({
      ...base,
      RERANK_URL: 'https://api.cohere.com/v2',
      RERANK_API_KEY: 'key',
      RERANK_MODEL: 'BAAI/bge-reranker-v2-m3',
    });

    expect(env.RERANK_URL).toBe('https://api.cohere.com/v2');
    expect(env.RERANK_MODEL).toBe('BAAI/bge-reranker-v2-m3');
    expect(() => validate({ ...base, RERANK_URL: 'api.cohere.com/v2' })).toThrow();
    expect(() => validate({ ...base, RERANK_API_KEY: '' })).toThrow();
    expect(() => validate({ ...base, RERANK_MODEL: 'bad model' })).toThrow();
  });
});
