import { useQuery } from '@tanstack/react-query'
import Button from '@mui/material/Button'
import CircularProgress from '@mui/material/CircularProgress'
import { Notice } from '../components/common/Notice'
import { useEffect, useState } from 'react'
import { useAuth } from '../hooks/useAuth'
import { MatchTable } from '../components/MatchTable'
import { ClientPagedRows } from '../components/common/ClientPagedRows'
import { collectPages } from '../utils/collectPages'
import { footballService } from '../services/football.service'
import { ApiError } from '../services/http'
import { useMockApi } from '../config/env'

function localMidnight() {
  return new Date().setHours(0, 0, 0, 0)
}

function nextMidnight(start: number) {
  const next = new Date(start)
  return next.setDate(next.getDate() + 1)
}

export default function TodayGames() {
  const { sessionId, signOut } = useAuth()
  const [day, setDay] = useState(localMidnight)
  const end = nextMidnight(day)
  const date = new Intl.DateTimeFormat(undefined, { dateStyle: 'full' }).format(day)

  useEffect(() => {
    const update = () => setDay(localMidnight())
    const timer = window.setTimeout(update, Math.max(1, end - Date.now()))
    window.addEventListener('focus', update)
    return () => { window.clearTimeout(timer); window.removeEventListener('focus', update) }
  }, [end])

  const games = useQuery({
    queryKey: ['private', sessionId, 'football', 'today-games', day, end],
    queryFn: async ({ signal }) => {
      const from = new Date(day).toISOString()
      const to = new Date(end).toISOString()
      const rows = await collectPages((page) => footballService.matches({ sessionId, signal }, { ...page, from, to }))
      return rows.sort((a, b) => Date.parse(a.kickoffAt) - Date.parse(b.kickoffAt) || a.id - b.id)
    },
    enabled: !!sessionId,
    retry: false,
  })

  useEffect(() => {
    if (games.error instanceof ApiError && games.error.status === 401) signOut()
  }, [games.error, signOut])

  return (
    <>
      <span className="eyebrow">Fixtures &amp; results</span>
      <h1>Today’s Games</h1>
      <p className="muted">{date} · Kickoff times are shown in your local time. Games are based on the latest data imported into Football Stats.</p>
      {useMockApi && <Notice severity="info" title="Sample data">Demo fixtures may not include games for today.</Notice>}
      <section className="table-panel" aria-label="Today’s fixtures">
        {games.isPending ? <div role="status"><CircularProgress size={16} aria-hidden="true" /> Loading games…</div> : games.isError ? (
          <><Notice severity="error" title="Could not load today’s games." /><Button onClick={() => void games.refetch()}>Try again</Button></>
        ) : <ClientPagedRows label="Today’s games pages" rows={games.data} resetKey={day}>
          {(pageRows) => pageRows.length ? <MatchTable rows={pageRows} today /> : <p role="status">No games are stored for today.</p>}
        </ClientPagedRows>}
      </section>
    </>
  )
}
