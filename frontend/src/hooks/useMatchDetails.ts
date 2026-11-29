import { useQuery } from '@tanstack/react-query'
import { knownMatchStatistics } from '../schemas/football'
import { api, errorMessage, isRequestCancelled } from '../services/api'
import { isMatchStatisticsEligible } from '../utils/matchPresentation'
import { useAuth } from './useAuth'
import { useSignOutOnUnauthorized } from './useSignOutOnUnauthorized'
import { useToast } from './useToast'

export function useMatchDetails(matchId: number | undefined) {
  const { token, sessionId, user } = useAuth()
  const message = useToast()
  const detailKey = ['private', sessionId, 'football', 'match-detail', matchId] as const
  const match = useQuery({
    queryKey: detailKey,
    queryFn: ({ signal }) => api.football.matchDetail({ token: token!, signal }, matchId!),
    enabled: !!token && matchId !== undefined,
    retry: false,
  })
  const data = match.data
  const canImportStatistics = !!token && matchId !== undefined && !!user?.canImportFootball &&
    match.isFetchedAfterMount && match.isSuccess && !!data && isMatchStatisticsEligible(data.status) && knownMatchStatistics(data) < 4
  const statistics = useQuery({
    queryKey: ['private', sessionId, 'football', 'match-statistics', matchId],
    // Only the import button can run this POST. Keep its inline result per fixture.
    enabled: false,
    queryFn: async ({ client, signal }) => {
      try {
        const result = await api.football.importMatchStatistics({ token: token!, signal }, matchId!)
        signal.throwIfAborted()
        // An older DB read must not overwrite the newly persisted snapshot.
        await client.cancelQueries({ queryKey: detailKey, exact: true })
        signal.throwIfAborted()
        client.setQueryData(detailKey, result.match)
        void message.success(result.message ?? (result.outcome === 'complete' ? 'Match statistics are complete.' : 'Some match statistics are unavailable.'))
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
