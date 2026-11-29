import { z } from 'zod'

export const providerId = z.number().int().min(1).max(2_147_483_647)
export const seasonYear = z.number().int().min(1900).max(9999)
export const teamSchema = z.object({ id: providerId, name: z.string().min(1), logo: z.string().nullish() })
export const venueSchema = z.object({
  // Fixtures can arrive with numeric 0 instead of a known venue ID.
  id: z.preprocess((id) => id === 0 ? null : id, providerId.nullish()),
  name: z.string().nullish(),
  city: z.string().nullish(),
})
const score = z.number().int().nonnegative().nullable()

export const fixtureSchema = z.object({
  fixture: z.object({
    id: providerId, date: z.iso.datetime({ offset: true }), venue: venueSchema.nullish(),
    status: z.object({ short: z.string().min(1) }),
  }),
  league: z.object({ id: providerId, season: seasonYear, round: z.string().nullish() }),
  teams: z.object({ home: teamSchema, away: teamSchema }),
  goals: z.object({ home: score, away: score }),
})
