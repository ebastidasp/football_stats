import type { Database } from '../database.js'
import { HttpError } from '../http-error.js'
import { profileAttributes, userProfile } from './auth.service.js'
import { readPage, type Pagination } from './read-page.js'

export function createAdminService({ sequelize, models: { User } }: Database) {
  return {
    users({ limit, offset }: Pagination) {
      return readPage(sequelize, { limit, offset }, (transaction) => User.count({ transaction }), async (transaction) => {
        const entries = await User.findAll({
          attributes: [...profileAttributes], order: [['email', 'ASC'], ['id', 'ASC']], limit, offset, transaction,
        })
        return entries.map((row) => userProfile(row.get()))
      })
    },
    async setImportAccess(id: string, enabled: boolean) {
      const [, rows] = await User.update({ can_import_football: enabled }, {
        where: { id, role: 'user' }, returning: [...profileAttributes],
      })
      if (rows[0]) return userProfile(rows[0].get())
      if (!await User.findByPk(id, { attributes: ['id'] })) throw new HttpError(404, 'User not found.')
      throw new HttpError(409, 'Import access cannot be changed for an administrator.')
    },
  }
}

export type AdminService = ReturnType<typeof createAdminService>
