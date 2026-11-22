// Errors that both AI providers (Claude for furniture detection, Gemini for layouts) throw in the same way,
// so the request handlers can tell them apart without knowing which provider made them.

/** The server has no API key for the provider. The user is only told the server is not set up; the name of the key stays in the log. */
export class MissingApiKeyError extends Error {
  /** `variable` is the environment variable that should have held the key. It is named by the module that reads the key, and only there. */
  constructor(variable: string) {
    super(`${variable} is not set. Copy .env.example to .env.local and add your key.`);
    this.name = "MissingApiKeyError";
  }
}

/** The model did not answer in time. It is told apart from a service that is down, because trying again, or a longer deadline, can help. */
export class AiTimeoutError extends Error {
  readonly timeoutMs: number;

  constructor(timeoutMs: number, options?: ErrorOptions) {
    super(`The model did not answer within ${timeoutMs / 1000} s.`, options);
    this.name = "AiTimeoutError";
    this.timeoutMs = timeoutMs;
  }
}
