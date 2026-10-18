export class OAuthError extends Error {
  constructor(
    public readonly error: string,
    public readonly error_description: string,
    public readonly status = 400,
  ) {
    super(error_description);
    this.name = "OAuthError";
  }
}
