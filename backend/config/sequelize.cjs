const { Sequelize } = require('sequelize')
const { databaseConfig, sequelizeOptions } = require('../src/config.ts')
const { normalizeMigrationHistory } = require('./normalize-migration-history.ts')

const config = {
  ...sequelizeOptions(databaseConfig(), 1),
  migrationStorage: 'sequelize',
  // Rerun the insert-only catalog and allow administrator bootstrap after a catalog-only run.
  seederStorage: 'none',
}

// Sequelize CLI awaits config before building Umzug or reading SequelizeMeta.
// Seeds and other commands do not perform this cutover.
module.exports = process.argv.slice(2).some((arg) => /^db:migrate(?::|$)/.test(arg))
  ? prepareMigrationConfig()
  : config

async function prepareMigrationConfig() {
  const sequelize = new Sequelize(config)
  try {
    await normalizeMigrationHistory(sequelize)
    return config
  } finally {
    await sequelize.close()
  }
}
