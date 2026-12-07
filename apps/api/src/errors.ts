export class SlateHttpError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Record<string, unknown>;

  constructor(
    status: number,
    code: string,
    message: string,
    details: Record<string, unknown> = {},
  ) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

/** Stale autosave or proposal. The newer human revision stays in place. */
export class SlateStaleWriteError extends SlateHttpError {
  constructor(currentRevision: number) {
    super(409, "stale_revision", "A newer revision is already saved.", {
      currentRevision,
    });
  }
}

export class SlateNotFoundError extends SlateHttpError {
  constructor(message = "Not found.") {
    super(404, "not_found", message);
  }
}
