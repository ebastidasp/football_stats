import { DataTypes as T } from 'sequelize'
import { text, type DefineModel } from './define.js'

export type UserRole = 'admin' | 'user'
type User = { id: string; name: string; email: string; password_hash: string; created_at?: Date;
  role?: UserRole; can_import_football?: boolean }

export function defineUser(define: DefineModel) {
  return define<User>('User', 'users', {
    id: { type: T.UUID, primaryKey: true }, name: text(), email: { ...text(), unique: true }, password_hash: text(),
    created_at: { type: T.DATE, allowNull: false, defaultValue: T.NOW },
    role: { ...text(), defaultValue: 'user' },
    can_import_football: { type: T.BOOLEAN, allowNull: false, defaultValue: false },
  })
}
