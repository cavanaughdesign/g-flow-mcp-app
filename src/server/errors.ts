export function safeError(err: unknown) {
  const message = err instanceof Error ? err.message : "Operation failed.";
  return message.replace(/https?:\/\/[^\s]+/gi, "[URL]")
    .replace(/(?:AIza|AQ\.)[\w.-]{16,}|(?:api[_-]?key|x-goog-api-key|authorization)["'\s:=]+[^\s,]+/gi, "[redacted]")
    .slice(0, 600);
}
