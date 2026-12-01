export class DataError extends Error {
  constructor(message, code = 'data-error') {
    super(message);
    this.name = 'DataError';
    this.code = code;
  }
}
