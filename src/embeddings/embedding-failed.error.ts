export class EmbeddingFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = EmbeddingFailedError.name;
  }
}
