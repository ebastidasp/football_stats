import { Button, Input } from 'antd'
import { useMemo, useState } from 'react'

export type BatchLeague = { id: number; name: string; country: string }
const pageSize = 12

export default function BatchLeaguePicker({ country, leagues, all, onAllChange, selected, onToggle, disabled }: {
  country: string
  leagues: BatchLeague[]
  all: boolean
  onAllChange: (all: boolean) => void
  selected: Set<number>
  onToggle: (id: number) => void
  disabled: boolean
}) {
  const [search, setSearch] = useState('')
  const [page, setPage] = useState(0)
  const matches = useMemo(() => {
    const terms = search.trim().toLocaleLowerCase().split(/\s+/)
    return leagues.filter(({ name, country, id }) => {
      const text = `${name} ${country} ${id}`.toLocaleLowerCase()
      return terms.every((term) => text.includes(term))
    })
  }, [leagues, search])
  const lastPage = Math.max(0, Math.ceil(matches.length / pageSize) - 1)
  const safePage = Math.min(page, lastPage)
  const offset = safePage * pageSize
  const selectedCount = all ? leagues.length : leagues.filter(({ id }) => selected.has(id)).length

  return <fieldset className="batch-leagues" disabled={disabled || !leagues.length}>
    <legend>Leagues</legend>
    <label className="batch-check"><input type="checkbox" checked={all} aria-describedby="batch-all-leagues-help" onChange={(event) => onAllChange(event.target.checked)} /> All leagues</label>
    <p id="batch-all-leagues-help" className="muted">All leagues includes {country ? `every competition in the catalog for ${country}` : 'every competition in the catalog across all countries'}, regardless of league search.</p>
    <p role="status" className="muted">{selectedCount} of {leagues.length} leagues selected.</p>
    {!leagues.length ? <p className="muted" role="status">No leagues available in this scope.</p> : !all && <>
      <label className="batch-search">Search leagues
        <Input value={search} onChange={(event) => { setSearch(event.target.value); setPage(0) }} placeholder="Name, country or league ID" />
      </label>
      {matches.length > 0 ? <>
        <div className="batch-league-list">
          {matches.slice(offset, offset + pageSize).map(({ id, name, country }) => <label className="batch-check" key={id}>
            <input type="checkbox" checked={selected.has(id)} onChange={() => onToggle(id)} /> <span>{name}{country ? ` — ${country}` : ''} (#{id})</span>
          </label>)}
        </div>
        <p className="muted" role="status">Showing {offset + 1}–{Math.min(offset + pageSize, matches.length)} of {matches.length} leagues.</p>
        {lastPage > 0 && <div className="download-actions">
          <Button size="small" disabled={disabled || safePage === 0} onClick={() => setPage(safePage - 1)}>Previous leagues</Button>
          <Button size="small" disabled={disabled || safePage === lastPage} onClick={() => setPage(safePage + 1)}>Next leagues</Button>
        </div>}
      </> : <p className="muted" role="status">No leagues match your search.</p>}
    </>}
  </fieldset>
}
