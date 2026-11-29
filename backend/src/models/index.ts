import type { Sequelize } from 'sequelize'
import { modelDefiner } from './define.js'
import { defineFootballModels } from './football.js'
import { defineMigration, defineSchemaMigration } from './migration.js'
import { defineUser } from './user.js'

export function defineModels(sequelize: Sequelize) {
  const define = modelDefiner(sequelize)
  return {
    User: defineUser(define),
    ...defineFootballModels(define),
    SchemaMigration: defineSchemaMigration(define),
    Migration: defineMigration(define),
  }
}
