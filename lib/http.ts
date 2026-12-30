import { DiagnosticError, diagnosticText } from "./diagnostics";

export class RequestError extends Error {
  constructor(message: string, readonly status = 400, readonly details?: string) {
    super(message);
  }
}

export async function fields(request: Request, limit = 150_000): Promise<Record<string, unknown>> {
  if (!request.headers.get("content-type")?.toLowerCase().startsWith("application/json")) {
    throw new RequestError("Send a JSON request.", 415);
  }
  const length = Number(request.headers.get("content-length"));
  if (length > limit) throw new RequestError("Request is too large.", 413);
  const raw = await request.text();
  if (raw.length > limit) throw new RequestError("Request is too large.", 413);
  const body = JSON.parse(raw);
  if (!body || typeof body !== "object" || Array.isArray(body)) throw new RequestError("Invalid request.");
  return body;
}

export function field(body: Record<string, unknown>, key: string, limit: number | null, required = false) {
  const value = body[key];
  if (value === undefined && !required) return "";
  if (typeof value !== "string" || (limit !== null && value.length > limit) || (required && !value.trim())) {
    throw new RequestError("Invalid " + key + "." + (limit === null ? "" : " Maximum length: " + limit + " characters."));
  }
  return value.trim();
}

export function localRequest(request: Request) {
  const host = request.headers.get("host") || "";
  const origin = request.headers.get("origin");
  if (!/^(?:localhost|127\.0\.0\.1|\[::1\])(?::\d+)?$/i.test(host)
    || (origin && origin !== "http://" + host)
    || request.headers.get("sec-fetch-site") === "cross-site") {
    throw new RequestError("Open Dundra from localhost.", 403);
  }
}

export function errorDiagnostic(error: unknown, context: string) {
  const reference = crypto.randomUUID().slice(0, 8);
  const root = error instanceof Error ? error : undefined;
  const details = root instanceof DiagnosticError || root instanceof RequestError ? root.details : undefined;
  const name = root ? diagnosticText(root.name) : "Error";
  const message = details ?? (root instanceof RequestError ? root.message : name + ". See the terminal for the full server error.");
  const report = context + " · " + reference + "\n" + diagnosticText(message);
  console.error(report);
  if (root && !details && !(root instanceof RequestError)) console.error(root);
  return report;
}

export function failure(error: unknown) {
  if (error instanceof RequestError && !error.details && error.status < 500) {
    return Response.json({ error: error.message }, { status: error.status });
  }
  if (error instanceof SyntaxError) return Response.json({ error: "Invalid JSON request." }, { status: 400 });
  const details = errorDiagnostic(error, "Dundra API");
  const status = error instanceof RequestError ? error.status : error instanceof DiagnosticError ? 502 : 500;
  return Response.json({ error: error instanceof RequestError || error instanceof DiagnosticError
    ? error.message : "Dundra could not complete this request.", details }, { status });
}
