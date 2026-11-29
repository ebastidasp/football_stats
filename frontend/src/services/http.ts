import type { ZodType } from 'zod'
import { apiBase } from '../config/env'
import { readHeaderMessage, readJsonMessage } from '../schemas/resultMessage'
import { tokenService } from './token.service'

export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

export function errorMessage(error: unknown, fallback = 'Check your connection and try again.') {
  return error instanceof ApiError ? error.message : fallback
}

export function isRequestCancelled(error: unknown, signal?: AbortSignal) {
  return signal?.aborted === true || (error instanceof Error && error.name === 'AbortError')
}

export type SessionOptions = { sessionId: string | undefined; signal?: AbortSignal }
type Authorization = { sessionId: string | undefined } | { candidateToken: string } | { anonymous: true }
type RequestOptions = Authorization & { signal?: AbortSignal; query?: Record<string, string | number | boolean | undefined> }

function accessToken({ sessionId, signal }: SessionOptions) {
  signal?.throwIfAborted()
  return tokenService.requireAccessToken(sessionId)
}

export function assertSession(options: SessionOptions) {
  accessToken(options)
}

function checkRequest(options: RequestOptions) {
  if ('sessionId' in options) assertSession(options)
  else options.signal?.throwIfAborted()
}

async function fetchResponse(method: 'GET' | 'POST', path: string, options: RequestOptions,
  body?: unknown, accept = 'application/json') {
  const { signal, query } = options
  const token = 'sessionId' in options ? accessToken(options) : 'candidateToken' in options ? options.candidateToken : null
  signal?.throwIfAborted()
  const params = new URLSearchParams()
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined) params.set(key, String(value))
  }
  const search = params.toString()
  const response = await fetch(`${apiBase}${path}${search ? `?${search}` : ''}`, {
    method,
    headers: {
      Accept: accept,
      ...(body !== undefined && { 'Content-Type': 'application/json' }),
      ...(token && { Authorization: `Bearer ${token}` }),
    },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
    cache: 'no-store',
  }).finally(() => checkRequest(options))
  if (!response.ok) {
    const payload: unknown = await response.json().catch(() => null)
    checkRequest(options)
    throw new ApiError(response.status, readJsonMessage(payload) ?? readHeaderMessage(response.headers.get('X-Result-Message'))
      ?? 'The request failed. Please try again.')
  }
  return response
}

async function readJson<T extends object>(request: Promise<Response>, schema: ZodType<T>, options: RequestOptions) {
  const response = await request
  const payload: unknown = await response.json().catch(() => null)
  checkRequest(options)
  const parsed = schema.safeParse(payload)
  if (!parsed.success) throw new ApiError(response.status, 'The API returned an unexpected response.')
  return { ...parsed.data, message: readJsonMessage(payload) }
}

export const http = {
  get: <T extends object>(path: string, schema: ZodType<T>, options: RequestOptions) =>
    readJson(fetchResponse('GET', path, options), schema, options),
  post: <T extends object>(path: string, schema: ZodType<T>, options: RequestOptions, body?: unknown) =>
    readJson(fetchResponse('POST', path, options, body), schema, options),
  postResponse: (path: string, options: RequestOptions, body: unknown, accept: string) =>
    fetchResponse('POST', path, options, body, accept),
}
