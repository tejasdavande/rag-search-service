export class RerankFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = RerankFailedError.name;
  }
}
