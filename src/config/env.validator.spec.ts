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
});
