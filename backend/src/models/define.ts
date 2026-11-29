import { DataTypes as T, type Model, type ModelAttributes, type ModelStatic, type Sequelize } from 'sequelize'

export function modelDefiner(sequelize: Sequelize) {
  return function define<A extends object>(name: string, tableName: string, columns: ModelAttributes<Model<A>, A>): ModelStatic<Model<A>> {
    return sequelize.define<Model<A>>(name, columns, { tableName, timestamps: false })
  }
}

export type DefineModel = ReturnType<typeof modelDefiner>
export const id = () => ({ type: T.INTEGER, primaryKey: true })
export const integer = () => ({ type: T.INTEGER, allowNull: false })
export const text = () => ({ type: T.TEXT, allowNull: false })
