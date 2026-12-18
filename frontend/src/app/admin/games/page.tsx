'use client'

import Link from 'next/link'
import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { api, type Game, type ImportResult, type Team } from '@/lib/api'
import { SeasonChips } from '@/components/rx'
import { AdminPage } from '@/components/admin-ui'
import { bySchedule, gameLabel, hasUs, isPlayed, seasonsOf, side, TEAM, when } from '@/lib/derive'

type GameType = Game['game_type']
const TYPES: [GameType, string][] = [['regular', 'Regular'], ['playoff', 'Playoff'], ['championship', 'Championship']]

export default function GamesAdmin() {
  const games = useQuery({ queryKey: ['games'], queryFn: api.getGames })
  const teams = useQuery({ queryKey: ['teams'], queryFn: api.getTeams })
  const seasonRows = useQuery({ queryKey: ['seasons'], queryFn: api.getSeasons })
  const [pick, setPick] = useState<number>()
  const [open, setOpen] = useState<number | 'new' | 'paste'>()
  const list = (games.data ?? []).filter(g => !g.is_deleted)
  const seasons = [...new Set([...seasonsOf(list), ...(teams.data ?? []).map(t => t.season)])].sort((a, b) => b - a)
  const season = pick ?? seasons[0]
  const seasonTeams = (teams.data ?? []).filter(t => t.season === season && !t.is_deleted).sort((a, b) => a.name.localeCompare(b.name))
  const inSeason = list.filter(g => g.season === season).sort(bySchedule)

  return (
    <AdminPage title="Games" right={<span style={{ display: 'flex', gap: 6 }}>
      <button className="rx-btn ghost sm" onClick={() => setOpen('paste')}>Paste</button>
      <button className="rx-btn sm" onClick={() => setOpen('new')}>+ Game</button></span>}>
      {!games.data || !teams.data ? <p className="rx-pad rx-muted">{games.error || teams.error ? 'Couldn’t load games.' : 'Loading…'}</p> : <>
        <SeasonChips seasons={seasons} value={season} onChange={v => { setPick(v as number); setOpen(undefined) }} />
        <div className="rx-cols">
          <div>
            {open === 'new' && <>
              <div className="rx-sec">New game · Season {season}</div>
              <GameForm season={season} teams={seasonTeams} onDone={() => setOpen(undefined)} />
            </>}
            {open === 'paste' && <>
              <div className="rx-sec">Paste games · Season {season}</div>
              <BulkPaste season={season} teams={seasonTeams} onDone={() => setOpen(undefined)} />
            </>}
            <div className="rx-sec">Season {season}<small>{inSeason.length} games · {inSeason.filter(g => !isPlayed(g)).length} upcoming</small></div>
            <div className="rx-card">
              {inSeason.map(g => {
                const played = isPlayed(g), ours = hasUs(g), s = side(g)
                return (
                  <div key={g.id}>
                    <div className="rx-row">
                      <button className="rx-rowbtn" aria-expanded={open === g.id} onClick={() => setOpen(open === g.id ? undefined : g.id)}>
                        {played && ours ? <span className={`rx-wl ${s.res}`}>{s.res}</span> : <span className="rx-wk">{played ? 'LG' : `W${g.week}`}</span>}
                        <span className="rx-grow">
                          <b>{ours ? `vs ${s.opp}` : `${g.team1_name} vs ${g.team2_name}`}</b>
                          <small>{gameLabel(g)} · {played ? (ours ? `${s.us}-${s.them}` : `${g.team1_score}-${g.team2_score}`) : `Upcoming · ${when(g)}`}</small>
                        </span>
                      </button>
                      {played && ours && <Link href={`/admin/stats?game=${g.id}`} className="rx-btn ghost sm">Log stats</Link>}
                    </div>
                    {open === g.id && <GameForm season={season} teams={seasonTeams} game={g} onDone={() => setOpen(undefined)} />}
                  </div>
                )
              })}
              {!inSeason.length && <p className="rx-pad rx-muted">No games yet.</p>}
            </div>
            <RecordsLock season={season} on={!!seasonRows.data?.find(s => s.season === season)?.records_from_games} hasTeams={seasonTeams.length > 0} />
          </div>
        </div>
      </>}
    </AdminPage>
  )
}

/** Standings lock for the season. Locked (default): stored team W/L. Unlocked: computed from entered games. */
function RecordsLock({ season, on, hasTeams }: { season: number; on: boolean; hasTeams: boolean }) {
  const qc = useQueryClient()
  const [err, setErr] = useState('')
  const [shown, setShown] = useState<boolean>() // the clicked value until the saved one is refetched
  const m = useMutation({
    mutationFn: (v: boolean) => api.setSeasonRecords(season, v),
    onSuccess: () => { setErr(''); return qc.invalidateQueries({ queryKey: ['seasons'] }) },
    onError: (e: Error) => setErr(e.message),
    onSettled: () => setShown(undefined),
  })
  const value = shown ?? on
  if (!hasTeams) return null
  return (
    <>
      <div className="rx-sec">Standings</div>
      <div className="rx-card rx-pad">
        <label className="rx-check" style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
          <input type="checkbox" checked={value} disabled={m.isPending} onChange={e => { setShown(e.target.checked); m.mutate(e.target.checked) }} />
          <span><b>Records from games</b>
            <small className="rx-muted" style={{ display: 'block', marginTop: 4, fontSize: 12 }}>
              {value ? 'On: every team’s W-L comes from the games entered for this season (teams with a record set by hand keep it).'
                : `Off (locked): each team shows its stored W-L, so a half-entered league doesn’t change records. ${TEAM} are always computed. Turn on once every league game is in, or to see the live computed table.`}
            </small></span>
        </label>
        {err && <p className="rx-err" role="alert">{err}</p>}
      </div>
    </>
  )
}

const HELP = `week, team, score, team, score, date, time, field
1, Rhinos, 28, DTF, 21, 11/22, 7pm, Pier 40
1, Mean Girls, 14, HOF, 20
2, Rhinos, , Torinos, , 11/29`

function BulkPaste({ season, teams, onDone }: { season: number; teams: Team[]; onDone: () => void }) {
  const qc = useQueryClient()
  const [text, setText] = useState('')
  const [plan, setPlan] = useState<ImportResult>()
  const [planned, setPlanned] = useState('') // the text the preview was made from
  const [err, setErr] = useState('')
  const preview = useMutation({
    mutationFn: () => api.importGames(season, text, false),
    onSuccess: r => { setPlan(r); setPlanned(text); setErr('') },
    onError: (e: Error) => setErr(e.message),
  })
  const save = useMutation({
    mutationFn: () => api.importGames(season, planned, true),
    onSuccess: async r => {
      setPlan(r)
      if (!r.saved) return setErr(r.message || 'Nothing was saved')
      await qc.invalidateQueries({ queryKey: ['games'] })
      setText(''); setPlanned('')
    },
    onError: (e: Error) => setErr(e.message),
  })
  const stale = !!plan && planned !== text && !plan.saved
  const n = plan ? plan.create + plan.update : 0
  const icon = { create: '＋', update: '↻', skip: '–', error: '✕' }
  return (
    <div className="rx-card rx-form">
      <label htmlFor="paste">One game per line</label>
      <textarea id="paste" className="rx-input rx-paste" rows={6} value={text} placeholder={HELP} spellCheck={false}
        onChange={e => setText(e.target.value)} aria-describedby="paste-help" />
      <p id="paste-help" className="rx-muted" style={{ fontSize: 12, margin: 0 }}>
        Commas or tabs (paste from a sheet). Leave both scores blank for a game not played yet. Date, time and field are optional.
        Team names are matched to Season {season}: {teams.map(t => t.name).join(', ') || 'no teams yet'}.
      </p>
      <div className="rx-acts">
        <button type="button" className="rx-btn ghost" disabled={!text.trim() || preview.isPending} onClick={() => preview.mutate()}>
          {preview.isPending ? 'Checking…' : 'Preview'}</button>
        {plan && !plan.saved && <button type="button" className="rx-btn" disabled={stale || plan.errors > 0 || n === 0 || save.isPending} onClick={() => save.mutate()}>
          {save.isPending ? 'Saving…' : `Save ${n} game${n === 1 ? '' : 's'}`}</button>}
        <button type="button" className="rx-btn ghost" onClick={onDone}>Close</button>
      </div>
      {stale && <p className="rx-muted" style={{ fontSize: 12, margin: 0 }}>Text changed. Preview again before saving.</p>}
      {plan && (
        <div className="rx-plan" aria-live="polite">
          <p className={plan.errors ? 'rx-err' : 'rx-muted'} style={{ margin: 0, fontSize: 13 }}>
            {plan.saved ? '✓ Saved. ' : ''}{plan.create} new · {plan.update} update · {plan.skip} skipped{plan.errors ? ` · ${plan.errors} to fix (nothing saves until they are fixed)` : ''}
          </p>
          <ul>
            {plan.lines.map(l => (
              <li key={l.line} className={`rx-pl ${l.status}`}>
                <span className="rx-pli" aria-label={l.status}>{icon[l.status]}</span>
                <span className="rx-grow">
                  {l.status === 'error' ? <code>{l.raw}</code> : <b>W{l.week} · {l.team1} {l.score1 ?? ''}{l.score1 !== null ? ' – ' : ' vs '}{l.score2 ?? ''} {l.team2}</b>}
                  <small>Line {l.line}{l.status !== 'error' && (l.game_date || l.start_time) ? ` · ${when(l)}` : ''}{l.location ? ` · ${l.location}` : ''}{l.message ? ` · ${l.message}` : ''}</small>
                </span>
              </li>
            ))}
          </ul>
        </div>
      )}
      {err && <p className="rx-err" role="alert">{err}</p>}
    </div>
  )
}

const num = (v: string) => v.replace(/\D/g, '').slice(0, 3)

// Any two teams in the season. Blank scores = on the schedule, not played yet. Date/time/field are all optional.
function GameForm({ season, teams, game, onDone }: { season: number; teams: Team[]; game?: Game; onDone: () => void }) {
  const qc = useQueryClient()
  const played = game ? isPlayed(game) : false
  const [f, setF] = useState({
    a: game?.team1_name ?? (teams.some(t => t.name === TEAM) ? TEAM : ''), b: game?.team2_name ?? '',
    week: String(game?.week ?? ''), type: (game?.game_type ?? 'regular') as GameType,
    sa: played ? String(game!.team1_score) : '', sb: played ? String(game!.team2_score) : '',
    date: game?.game_date ?? '', time: game?.start_time ?? '', loc: game?.location ?? '', partial: !!game?.partial_film,
  })
  const [err, setErr] = useState('')
  const done = async () => { await qc.invalidateQueries({ queryKey: ['games'] }); onDone() }
  const save = useMutation({
    mutationFn: async () => {
      const week = Number(f.week)
      if (!week || week < 1) throw new Error('Week is required')
      if ((f.sa === '') !== (f.sb === '')) throw new Error('Enter both scores, or leave both blank for a game not played yet')
      const scored = f.sa !== ''
      const sched = { game_date: f.date, start_time: f.time, location: f.loc.trim(), partial_film: f.partial }
      if (!game) {
        if (!f.a || !f.b) throw new Error('Pick both teams')
        if (f.a === f.b) throw new Error('Pick two different teams')
        const league = teams.find(t => t.name === f.a)?.league ?? ''
        return api.createGame({ team1_name: f.a, team2_name: f.b, week, season, game_type: f.type, league,
          ...(scored ? { team1_score: Number(f.sa), team2_score: Number(f.sb) } : {}), ...sched })
      }
      return api.updateGame(game.id, { week, game_type: f.type, team1_score: Number(f.sa) || 0, team2_score: Number(f.sb) || 0,
        completed: scored, ...sched }, game.version)
    },
    onSuccess: done,
    onError: (e: Error) => setErr(e.message),
  })
  const del = useMutation({ mutationFn: () => api.deleteGame(game!.id, game!.version), onSuccess: done, onError: (e: Error) => setErr(e.message) })
  const id = game?.id ?? 'new'
  const teamSelect = (k: 'a' | 'b', label: string) => (
    <div><label htmlFor={`${k}${id}`}>{label}</label>
      <select id={`${k}${id}`} className="rx-input" value={f[k]} onChange={e => setF({ ...f, [k]: e.target.value })} required>
        <option value="" disabled>{teams.length ? 'Choose…' : 'No teams this season'}</option>
        {teams.map(t => <option key={t.id}>{t.name}</option>)}
      </select></div>
  )
  return (
    <form className={`rx-form${game ? '' : ' rx-card'}`} onSubmit={e => { e.preventDefault(); setErr(''); save.mutate() }}>
      {!game && <div className="rx-2">{teamSelect('a', 'Team')}{teamSelect('b', 'Opponent')}</div>}
      <div className="rx-2">
        <div><label htmlFor={`wk${id}`}>Week</label><input id={`wk${id}`} className="rx-input" inputMode="numeric" value={f.week} onChange={e => setF({ ...f, week: num(e.target.value) })} required /></div>
        <div><label htmlFor={`ty${id}`}>Type</label>
          <select id={`ty${id}`} className="rx-input" value={f.type} onChange={e => setF({ ...f, type: e.target.value as GameType })}>
            {TYPES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
          </select></div>
      </div>
      <div className="rx-2">
        <div><label htmlFor={`sa${id}`}>{f.a || 'Team'} score</label><input id={`sa${id}`} className="rx-input" inputMode="numeric" placeholder="—" value={f.sa} onChange={e => setF({ ...f, sa: num(e.target.value) })} /></div>
        <div><label htmlFor={`sb${id}`}>{f.b || 'Opponent'} score</label><input id={`sb${id}`} className="rx-input" inputMode="numeric" placeholder="—" value={f.sb} onChange={e => setF({ ...f, sb: num(e.target.value) })} /></div>
      </div>
      <p className="rx-muted" style={{ fontSize: 12, margin: 0 }}>Leave the scores blank for a game that hasn’t been played. It shows as upcoming.</p>
      <div className="rx-2">
        <div><label htmlFor={`dt${id}`}>Date <small>(optional)</small></label><input id={`dt${id}`} type="date" className="rx-input" value={f.date} onChange={e => setF({ ...f, date: e.target.value })} /></div>
        <div><label htmlFor={`tm${id}`}>Time <small>(optional)</small></label><input id={`tm${id}`} type="time" className="rx-input" value={f.time} onChange={e => setF({ ...f, time: e.target.value })} /></div>
      </div>
      <label htmlFor={`lc${id}`}>Field / location <small>(optional)</small></label>
      <input id={`lc${id}`} className="rx-input" maxLength={120} value={f.loc} onChange={e => setF({ ...f, loc: e.target.value })} placeholder="e.g. Pier 40, Field 2" />
      <fieldset className="rx-check"><legend>Film</legend>
        <label><input type="checkbox" checked={f.partial} onChange={e => setF({ ...f, partial: e.target.checked })} />
          <span>Partial film</span></label>
        <p className="rx-muted" style={{ fontSize: 12, margin: '0 0 4px' }}>Counts in totals, left out of averages.</p>
      </fieldset>
      <div className="rx-acts">
        <button className="rx-btn" disabled={save.isPending}>{save.isPending ? 'Saving…' : game ? 'Save game' : 'Add game'}</button>
        <button type="button" className="rx-btn ghost" onClick={onDone}>Cancel</button>
        {game && <button type="button" className="rx-btn danger" style={{ marginLeft: 'auto' }} disabled={del.isPending}
          onClick={() => confirm(`Delete ${game.team1_name} vs ${game.team2_name}? Its stat rows stay in the database but won’t show.`) && del.mutate()}>Delete</button>}
      </div>
      {err && <p className="rx-err" role="alert">{err}</p>}
    </form>
  )
}
