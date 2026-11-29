import { adminUsersSchema, importAccessSchema, userSchema } from '../schemas/auth'
import type { PageParams } from '../schemas/page'
import { http, type SessionOptions } from './http'

export const adminService = {
  users: (options: SessionOptions, query?: PageParams) =>
    http.get('/admin/users', adminUsersSchema, { ...options, query }),
  setImportAccess: (options: SessionOptions, id: string, enabled: boolean) =>
    http.post(`/admin/users/${encodeURIComponent(id)}/import-access`, userSchema, options, importAccessSchema.parse({ enabled })),
}
