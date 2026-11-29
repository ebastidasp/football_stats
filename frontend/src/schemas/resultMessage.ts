import { z } from 'zod'

// Check for meaningful text without changing the server's wording or whitespace.
const messageSchema = z.string().refine((value) => value.trim().length > 0)
const jsonMessageSchema = z.object({ message: messageSchema })

export function readJsonMessage(payload: unknown) {
  const result = jsonMessageSchema.safeParse(payload)
  return result.success ? result.data.message : undefined
}

export function readHeaderMessage(value: unknown) {
  const result = messageSchema.safeParse(value)
  return result.success ? result.data : undefined
}
