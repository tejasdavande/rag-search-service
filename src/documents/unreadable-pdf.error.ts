export class UnreadablePdfError extends Error {
  constructor(message: string) {
    super(message);
    this.name = UnreadablePdfError.name;
  }
}
