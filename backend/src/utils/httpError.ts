/** An error whose message is meant for the person using the app; the app-wide error handler sends it as `{ error }` with this status. */
export class HttpError extends Error {
  constructor(
    public statusCode: number,
    message: string,
  ) {
    super(message);
  }
}
