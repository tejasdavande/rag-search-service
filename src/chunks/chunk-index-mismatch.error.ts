export class ChunkIndexMismatchError extends Error {
  constructor(message: string) {
    super(message);
    this.name = ChunkIndexMismatchError.name;
  }
}
