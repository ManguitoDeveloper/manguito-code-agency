export class MemoryError extends Error {
  constructor(message) {
    super(message);
    this.name = "MemoryError";
  }
}
