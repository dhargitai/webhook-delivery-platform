import { z } from 'zod';

/** A request field the API refused, as its problem details name it. */
export interface FieldError {
  path: string;
  message: string;
}

/**
 * A refusal from the API, read from its problem details (RFC 9457). A body
 * that is not one still gives an `ApiError`, with the status alone.
 */
export class ApiError extends Error {
  readonly status: number;
  readonly title: string;
  readonly detail: string | undefined;
  /** The domain failure's stable code, such as `URL_NOT_ALLOWED`. */
  readonly code: string | undefined;
  readonly fieldErrors: FieldError[];
  /**
   * How long a refusal such as a 429 asks the caller to wait, from its
   * `Retry-After` header; undefined without one in whole seconds.
   */
  readonly retryAfterSeconds: number | undefined;

  constructor(problem: {
    status: number;
    title: string;
    detail?: string | undefined;
    code?: string | undefined;
    fieldErrors?: FieldError[] | undefined;
    retryAfterSeconds?: number | undefined;
  }) {
    super(problem.detail ?? problem.title);
    this.name = 'ApiError';
    this.status = problem.status;
    this.title = problem.title;
    this.detail = problem.detail;
    this.code = problem.code;
    this.fieldErrors = problem.fieldErrors ?? [];
    this.retryAfterSeconds = problem.retryAfterSeconds;
  }
}

const problemSchema = z.object({
  title: z.string(),
  detail: z.string().optional(),
  code: z.string().optional(),
  errors: z
    .array(z.object({ path: z.string(), message: z.string() }))
    .optional(),
});

export interface ApiClientOptions {
  fetch: typeof globalThis.fetch;
  /** Without a trailing slash, as `DashboardConfig.apiUrl` holds it. */
  apiUrl: string;
  /** The dashboard user's access token. */
  token: string;
  /** Called on a 401: the token expired or was refused, so the session is over. */
  onUnauthorized: () => void;
}

/** The API under `/v1`, as the signed-in dashboard user. */
export interface ApiClient {
  get<T>(path: string, schema: z.ZodType<T>): Promise<T>;
  post<T>(path: string, schema: z.ZodType<T>, body?: unknown): Promise<T>;
  patch<T>(path: string, schema: z.ZodType<T>, body: unknown): Promise<T>;
  put<T>(path: string, schema: z.ZodType<T>, body: unknown): Promise<T>;
  /** Resolves once the API answered 204. */
  delete(path: string): Promise<void>;
}

export function createApiClient(options: ApiClientOptions): ApiClient {
  async function send(
    method: string,
    path: string,
    body: unknown,
  ): Promise<Response> {
    const headers: Record<string, string> = {
      authorization: `Bearer ${options.token}`,
    };
    const init: RequestInit = { method, headers };
    if (body !== undefined) {
      headers['content-type'] = 'application/json';
      init.body = JSON.stringify(body);
    }
    const response = await options.fetch(`${options.apiUrl}/v1${path}`, init);
    if (!response.ok) {
      if (response.status === 401) {
        options.onUnauthorized();
      }
      throw await toApiError(response);
    }
    return response;
  }

  async function sendFor<T>(
    method: string,
    path: string,
    schema: z.ZodType<T>,
    body?: unknown,
  ): Promise<T> {
    const response = await send(method, path, body);
    // A body the API should never send is a bug, not a refusal to show the
    // user, so it rejects with Zod's own error rather than an ApiError.
    return schema.parse(await response.json());
  }

  return {
    get: (path, schema) => sendFor('GET', path, schema),
    post: (path, schema, body) => sendFor('POST', path, schema, body),
    patch: (path, schema, body) => sendFor('PATCH', path, schema, body),
    put: (path, schema, body) => sendFor('PUT', path, schema, body),
    async delete(path) {
      await send('DELETE', path, undefined);
    },
  };
}

async function toApiError(response: Response): Promise<ApiError> {
  const fallback = {
    status: response.status,
    title: response.statusText || `HTTP ${response.status}`,
    retryAfterSeconds: retryAfterSeconds(response.headers),
  };
  const text = await response.text();
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    // Not JSON (a proxy's HTML page, say): the status is all there is.
    return new ApiError(fallback);
  }
  const problem = problemSchema.safeParse(parsed);
  if (!problem.success) {
    return new ApiError(fallback);
  }
  return new ApiError({
    ...fallback,
    title: problem.data.title,
    detail: problem.data.detail,
    code: problem.data.code,
    fieldErrors: problem.data.errors,
  });
}

/**
 * The API sends `Retry-After` as delay-seconds. The HTTP-date form is not
 * read: the API never sends it, and it would need a clock in step with the
 * API's.
 */
function retryAfterSeconds(headers: Headers): number | undefined {
  const value = headers.get('retry-after');
  return value !== null && /^\d+$/.test(value.trim())
    ? Number(value.trim())
    : undefined;
}
