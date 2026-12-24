export class HttpError extends Error {
  constructor(
    public status: number,
    message: string,
    // What really happened. Goes to the log, never to the user.
    cause?: unknown,
  ) {
    super(message, { cause });
  }
}
