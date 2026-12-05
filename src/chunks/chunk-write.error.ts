export class ChunkWriteError extends Error {
  constructor(message: string) {
    super(message);
    this.name = ChunkWriteError.name;
  }
}
