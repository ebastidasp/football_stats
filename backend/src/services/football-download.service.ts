import type { FootballImportService } from './football-import.service.js'
import type { FootballDataset, FootballService } from './football.service.js'

type DownloadRequest = { leagueId: number; season: number; dataset: FootballDataset; source: 'provider' | 'saved' }

const matchColumns = ['id', 'leagueId', 'season', 'kickoffAt', 'round', 'status', 'venueId', 'homeTeamId', 'homeTeam',
  'awayTeamId', 'awayTeam', 'homeGoals', 'awayGoals'] as const
const teamColumns = ['id', 'name', 'country', 'logoUrl', 'venueId', 'elo'] as const

function csvCell(value: unknown) {
  const text = value instanceof Date ? value.toISOString() : String(value ?? '')
  // Quoting alone does not stop spreadsheets from evaluating imported text as a formula.
  const safe = typeof value === 'string' && /^[\s\uFEFF]*[=+@-]|^[\t\r\n]/.test(text) ? `'${text}` : text
  return `"${safe.replaceAll('"', '""')}"`
}

function csv<T>(rows: T[], columns: readonly (keyof T & string)[]) {
  const lines = [columns.join(','), ...rows.map((row) => columns.map((column) => csvCell(row[column])).join(','))]
  return Buffer.from(`\uFEFF${lines.join('\r\n')}\r\n`, 'utf8')
}

export function createFootballDownloadService(service: FootballService, importer: FootballImportService) {
  return async (canImportFootball: boolean, { leagueId, season, dataset, source }: DownloadRequest) => {
    const pair = { leagueId, season }
    if (source === 'provider') await importer.refresh(canImportFootball, pair)

    const data = await service.readDataset(pair, dataset)
    const slug = data.name.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase()
      .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || `league-${leagueId}`
    return {
      filename: `${slug}-${season}-${dataset}.csv`,
      body: data.dataset === 'matches' ? csv(data.rows, matchColumns) : csv(data.rows, teamColumns),
    }
  }
}

export type FootballDownloadService = ReturnType<typeof createFootballDownloadService>
