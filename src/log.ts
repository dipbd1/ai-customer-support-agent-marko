/**
 * What went wrong, without customer data. Drizzle puts the whole query and its
 * values in its message, so the database's own short reason is used instead.
 */
export function errorText(error: unknown): string {
  if (!(error instanceof Error)) return "unknown error";
  if (error.cause instanceof Error) return errorText(error.cause);
  return error.message.startsWith("Failed query") ? "database query failed" : error.message.split("\n")[0]!.slice(0, 300);
}
