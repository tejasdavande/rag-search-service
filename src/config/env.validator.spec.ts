import 'reflect-metadata';
import { validate } from './env.validator';

describe('validate', () => {
  const base = {
    PORT: '3000',
    ELASTICSEARCH_URL: 'http://localhost:9200',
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
});
