import { useQuery } from '@tanstack/react-query'
import { needsMatchStatistics } from '../schemas/football'
import { footballService } from '../services/football.service'
import { assertSession, errorMessage, isRequestCancelled } from '../services/http'
import { isMatchStatisticsEligible } from '../utils/matchPresentation'
import { useAuth } from './useAuth'
import { useSignOutOnUnauthorized } from './useSignOutOnUnauthorized'
import { useToast } from './useToast'

export function useMatchDetails(matchId: number | undefined) {
  const { sessionId, user } = useAuth()
  const message = useToast()
  const detailKey = ['private', sessionId, 'football', 'match-detail', matchId] as const
  const match = useQuery({
    queryKey: detailKey,
    queryFn: ({ signal }) => footballService.matchDetail({ sessionId, signal }, matchId!),
    enabled: !!sessionId && matchId !== undefined,
    retry: false,
    // Keep arbitrary provider JSON keys intact when replacing a detail snapshot.
    structuralSharing: false,
  })
  const data = match.data
  const canImportStatistics = !!sessionId && matchId !== undefined && !!user?.canImportFootball &&
    match.isFetchedAfterMount && match.isSuccess && !!data && isMatchStatisticsEligible(data.status) && needsMatchStatistics(data)
  const statistics = useQuery({
    queryKey: ['private', sessionId, 'football', 'match-statistics', matchId],
    // Only the import button can run this POST. Keep its inline result per fixture.
    enabled: false,
    queryFn: async ({ client, signal }) => {
      try {
        const result = await footballService.importMatchStatistics({ sessionId, signal }, matchId!)
        signal.throwIfAborted()
        // An older DB read must not overwrite the newly persisted snapshot.
        await client.cancelQueries({ queryKey: detailKey, exact: true })
        assertSession({ sessionId, signal })
        client.setQueryData(detailKey, result.match)
        void message.success(result.message ?? 'Match statistics checked.')
        return result.outcome
      } catch (error) {
        if (!isRequestCancelled(error, signal)) void message.error(errorMessage(error))
        throw error
      }
    },
    retry: false,
    gcTime: Infinity,
    networkMode: 'always',
  })
  useSignOutOnUnauthorized(match.error, statistics.error)
  const importStatistics = () => {
    if (canImportStatistics && !statistics.isFetching) void statistics.refetch({ cancelRefetch: false })
  }
  return { match, statistics, canImportStatistics, importStatistics }
}
