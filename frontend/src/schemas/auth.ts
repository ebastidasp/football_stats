import { z } from 'zod'
import { pageSchema } from './page'

export const loginSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email('Enter a valid email address.')),
  password: z.string().min(1, 'Enter your password.'),
})
export const signupSchema = loginSchema.extend({
  name: z.string().trim().min(1, 'Enter your name.').max(80),
  password: z.string().min(8, 'Use at least 8 characters.'),
  confirmPassword: z.string().min(1, 'Confirm your password.'),
}).refine(({ password, confirmPassword }) => confirmPassword === '' || password === confirmPassword, {
  path: ['confirmPassword'],
  message: 'Passwords do not match.',
})
export const userSchema = z.object({
  id: z.string(), name: z.string(), email: z.email(),
  role: z.enum(['admin', 'user']), canImportFootball: z.boolean(),
})
export const adminUsersSchema = pageSchema(userSchema)
export const importAccessSchema = z.strictObject({ enabled: z.boolean() })
export const tokenResponseSchema = z.object({ token: z.string(), user: userSchema.optional() })
export type LoginInput = z.infer<typeof loginSchema>
export type SignupInput = z.infer<typeof signupSchema>
export type User = z.infer<typeof userSchema>
