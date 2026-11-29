'use client'

import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { Suspense, useEffect, useMemo, useState } from 'react'
import { useQueryClient } from '@tanstack/react-query'
import { useRhinos, type Rhinos } from '@/hooks/use-rhinos'
import { api, type Game } from '@/lib/api'
import { Avatar, ResultBadge, SeasonChips } from '@/components/rx'
import { AdminPage, SaveState, Stepper } from '@/components/admin-ui'
import { gameLabel, hasStats, side, STAT_KEYS, TEAM, type Row, type StatKey } from '@/lib/derive'

// played: the appearance itself. A stat row is the appearance, so played=false on a saved row deletes it on Save.
type Vals = Partial<Record<StatKey, number>> & { drop_in?: boolean; drop_in_from?: string; played?: boolean }
type Card = { playerId: number; personId?: number; name: string; pending?: boolean }
const GROUPS: { id: string; label: string; stats: [StatKey, string][] }[] = [
  { id: 'pass', label: 'Passing', stats: [['passes_completed', 'Comp'], ['passes_attempted', 'Att'], ['passing_tds', 'TD'], ['interceptions_thrown', 'INT']] },
  { id: 'rec', label: 'Receiving', stats: [['receptions', 'Rec'], ['targets', 'Tgt'], ['receiving_tds', 'TD'], ['drops', 'Drop'], ['first_downs', '1st dn']] },
  { id: 'rush', label: 'Rushing', stats: [['rush_attempts', 'Att'], ['rushing_tds', 'TD']] },
  { id: 'def', label: 'Defense', stats: [['flag_pulls', 'Pulls'], ['sacks', 'Sack'], ['interceptions', 'INT'], ['pass_breakups', 'PBU'], ['def_td', 'Def TD'], ['safeties', 'Safety']] },
]

export default function StatsAdmin() {
  return <Suspense><StatsAdminInner /></Suspense>
}

function StatsAdminInner() {
  const params = useSearchParams()
  const gameId = Number(params.get('game')) || undefined
  const { data: d, error } = useRhinos()
  const game = gameId ? d?.gameById.get(gameId) : undefined
  return (
    <AdminPage title={game ? `Log · vs ${side(game).opp}` : 'Log stats'}>
      {!d ? <p className="rx-pad rx-muted">{error ? 'Couldn’t load games.' : 'Loading…'}</p>
        : game ? <GameLog key={game.id} d={d} game={game} /> : <GamePicker d={d} />}
    </AdminPage>
  )
}

function GamePicker({ d }: { d: Rhinos }) {
  const [pick, setPick] = useState<number>()
  const season = pick ?? d.seasons[0]
  const logged = (g: Game) => new Set(d.rows.filter(r => r.game_id === g.id).map(r => r.personId)).size
  return (
    <>
      <SeasonChips seasons={d.seasons} value={season} onChange={v => setPick(v as number)} />
      <div className="rx-sec">Pick a game<Link href="/admin/games">Add game ›</Link></div>
      <div className="rx-card">
        {d.games.filter(g => g.season === season).map(g => {
          const s = side(g), n = logged(g)
          return (
            <Link key={g.id} href={`/admin/stats?game=${g.id}`} className="rx-row">
              <span className={`rx-wl ${s.res}`}>{s.res}</span>
              <span className="rx-grow"><b>vs {s.opp}</b><small>{gameLabel(g)} · {s.us}-{s.them}</small></span>
              {n ? <span className="rx-muted" style={{ fontSize: 13 }}>{n} logged ›</span> : <span className="rx-nofilm">No stats yet</span>}
            </Link>
          )
        })}
      </div>
    </>
  )
}

function GameLog({ d, game }: { d: Rhinos; game: Game }) {
  const qc = useQueryClient()
  const router = useRouter()
  const s = side(game)
  const [group, setGroup] = useState('pass')
  const [edits, setEdits] = useState<Record<number, Vals>>({}) // playerId -> changed values
  const [state, setState] = useState<{ kind: 'idle' | 'saving' | 'saved' | 'error'; text?: string }>({ kind: 'idle' })
  useEffect(() => { if (matchMedia('(min-width: 900px)').matches) setGroup('all') }, [])

  // existing rows for this game keyed by the per-season player row they belong to
  const base = useMemo(() => new Map<number, Row>(d.rows.filter(r => r.game_id === game.id).map(r => [r.player_id, r])), [d.rows, game.id])
  // drop-ins added here but not saved yet (negative ids). Their roster row is only created on save, so an abandoned
  // drop-in never shows up as a roster member.
  const [pending, setPending] = useState<Card[]>([])
  const [adding, setAdding] = useState(false)
  const [blocked, setBlocked] = useState<number>()
  // roster: everyone on this season's roster plus anyone who already has a row in this game
  const roster = useMemo(() => {
    const out: Card[] = []
    for (const p of d.people.values()) {
      const ids = new Set(p.seasons.filter(x => x.season === game.season).map(x => x.playerId))
      for (const r of base.values()) if (r.personId === p.id) ids.add(r.player_id)
      for (const playerId of ids) out.push({ playerId, personId: p.id, name: p.name })
    }
    return out.sort((a, b) => a.name.localeCompare(b.name))
  }, [d.people, base, game.season])
  const cards = [...pending, ...roster] // a drop-in added at the top shows up first

  const val = (pid: number, k: StatKey) => edits[pid]?.[k] ?? base.get(pid)?.[k] ?? 0
  // a new line defaults to drop-in when this person has only dropped in this season (or was just added as one)
  const card = (pid: number) => cards.find(c => c.playerId === pid)
  const dropDefault = (pid: number) => base.get(pid)?.drop_in ?? (!!card(pid)?.pending || d.dropIns.has(`${card(pid)?.personId}:${game.season}`))
  const fromDefault = (pid: number) => base.get(pid)?.drop_in_from ?? (card(pid)?.personId !== undefined ? d.dropIns.get(`${card(pid)?.personId}:${game.season}`) : undefined) ?? ''
  const isDrop = (pid: number) => edits[pid]?.drop_in ?? dropDefault(pid)
  const dropFrom = (pid: number) => edits[pid]?.drop_in_from ?? fromDefault(pid)
  const statsOn = (pid: number) => hasStats(Object.fromEntries(STAT_KEYS.map(k => [k, val(pid, k)])))
  const playedDefault = (pid: number) => base.has(pid) || !!card(pid)?.pending
  // any real stat means they played; otherwise the toggle (or the saved row) decides
  const played = (pid: number) => statsOn(pid) || (edits[pid]?.played ?? playedDefault(pid))
  const togglePlayed = (pid: number) => {
    if (played(pid)) {
      if (statsOn(pid)) return setBlocked(pid) // blocked, not confirmed: say how instead of deleting real stats
      if (!base.has(pid)) { setEdits(prev => { const n = { ...prev }; delete n[pid]; return n }); return }
    }
    change(pid, 'played', !played(pid))
  }
  const dirtyIds = [...new Set([...Object.keys(edits).map(Number), ...pending.map(p => p.playerId)])]
  useEffect(() => {
    if (!dirtyIds.length) return
    const warn = (e: BeforeUnloadEvent) => { e.preventDefault() }
    addEventListener('beforeunload', warn)
    return () => removeEventListener('beforeunload', warn)
  }, [dirtyIds.length])

  const change = <K extends keyof Vals>(pid: number, k: K, v: NonNullable<Vals[K]>) => {
    if (state.kind !== 'saving') setState({ kind: 'idle' })
    const was = k === 'drop_in' ? dropDefault(pid) : k === 'drop_in_from' ? fromDefault(pid) : k === 'played' ? playedDefault(pid)
      : (base.get(pid)?.[k as StatKey] ?? 0)
    setEdits(prev => {
      const next = { ...prev, [pid]: { ...prev[pid], [k]: v } }
      if (v === was) delete next[pid][k]
      if (!Object.keys(next[pid]).length) delete next[pid]
      return next
    })
  }
  const n = dirtyIds.length
  const shown = state.kind !== 'idle' ? state : n ? { kind: 'dirty' as const, text: `${n} player${n > 1 ? 's' : ''} unsaved` } : { kind: 'clean' as const }

  const team = Object.fromEntries(STAT_KEYS.map(k => [k, 0])) as Record<StatKey, number>
  for (const r of cards) for (const k of STAT_KEYS) team[k] += val(r.playerId, k)
  const tdPts = 6 * (team.receiving_tds + team.rushing_tds + team.def_td) + 2 * team.safeties

  const save = async () => {
    setState({ kind: 'saving' })
    const failed: string[] = []
    const done: number[] = []
    for (const pid of dirtyIds) {
      const row = base.get(pid)
      const c = card(pid)
      const { played: wantPlayed, ...body } = edits[pid] ?? {}
      try {
        if (row && wantPlayed === false && !statsOn(pid)) await api.deletePlayerStats(row.id, row.version)
        else if (row) await api.saveStats(row.id, row.version, body)
        else {
          // drop-in added just now: create their season row on the Rhinos (joins an existing person with the same name)
          const playerId = c?.pending ? (await api.createPlayer({ name: c.name, team_name: TEAM, season: game.season })).data.id : pid
          await api.createStatsById({ player_id: playerId, game_id: game.id, ...body, drop_in: isDrop(pid), drop_in_from: dropFrom(pid) || undefined })
        }
        done.push(pid)
      } catch (e) {
        failed.push(`${c?.name}: ${(e as Error).message}`)
      }
    }
    await Promise.all([qc.refetchQueries({ queryKey: ['stats'] }), qc.refetchQueries({ queryKey: ['players'] })])
    setPending(prev => prev.filter(p => !done.includes(p.playerId)))
    setEdits(prev => { const n = { ...prev }; for (const pid of done) delete n[pid]; return n })
    setState(failed.length ? { kind: 'error', text: `Not saved: ${failed.join('; ')}` } : { kind: 'saved' })
  }

  const groups = group === 'all' ? GROUPS : GROUPS.filter(g => g.id === group)
  return (
    <>
      <div className="rx-logtop">
        <div className="rx-logscore" aria-label={`Rhinos ${s.us}, ${s.opp} ${s.them}`}>
          <b>Rhinos</b><span className="rx-pts">{s.us}<span className="rx-dim"> – </span>{s.them}</span><b>{s.opp}</b>
          <span className="rx-muted">S{game.season} · {gameLabel(game)}</span><ResultBadge g={game} />
        </div>
        <div className="rx-totals" aria-label="Team totals">
          <span><b>{team.passes_completed}/{team.passes_attempted}</b> cmp</span>
          <span className={team.passing_tds !== team.receiving_tds ? 'warn' : ''} title="Pass TD should equal Rec TD"><b>{team.passing_tds}</b> pass TD · <b>{team.receiving_tds}</b> rec TD</span>
          <span><b>{team.rushing_tds}</b> rush TD</span>
          <span><b>{team.interceptions}</b> INT · <b>{team.flag_pulls}</b> pulls</span>
          <span className={tdPts > s.us ? 'warn' : ''}>TDs = <b>{tdPts}</b> of {s.us} pts{tdPts < s.us ? ` (+${s.us - tdPts} conv.)` : tdPts > s.us ? ' (too many)' : ''}</span>
        </div>
        <div className="rx-seg" role="tablist" aria-label="Stat group">
          {[...GROUPS, { id: 'all', label: 'All' }].map(g =>
            <button key={g.id} role="tab" aria-selected={group === g.id} onClick={() => setGroup(g.id)}>{g.label}</button>)}
        </div>
      </div>

      <datalist id="rx-teams">{d.teams.filter(t => t.season === game.season && !t.is_deleted && t.name !== TEAM).map(t => <option key={t.id} value={t.name} />)}</datalist>
      <div className="rx-pad" style={{ paddingBottom: 0 }}>
        {adding ? <AddDropIn d={d} season={game.season} taken={cards.map(c => c.name.trim().toLowerCase())}
          onAdd={(name, from) => {
            const tmp = -(pending.length + 1)
            const known = [...d.people.values()].find(x => x.name.toLowerCase() === name.toLowerCase())
            setPending(prev => [...prev, { playerId: tmp, personId: known?.id, name: known?.name ?? name, pending: true }])
            if (from) setEdits(prev => ({ ...prev, [tmp]: { drop_in_from: from } }))
            setAdding(false)
          }} onCancel={() => setAdding(false)} />
          : <button type="button" className="rx-btn ghost" onClick={() => setAdding(true)}>+ Drop-in player</button>}
      </div>

      <div className="rx-loggrid">
        {cards.map(p => {
          const person = p.personId !== undefined ? d.people.get(p.personId) : undefined
          const has = base.has(p.playerId)
          const dirty = !!edits[p.playerId] || !!p.pending
          const di = isDrop(p.playerId)
          const pl = played(p.playerId), locked = pl && statsOn(p.playerId)
          const removing = has && !pl
          return (
            <section key={p.playerId} className={`rx-card rx-logcard${dirty ? ' dirty' : ''}${di ? ' di' : ''}`} aria-label={p.name}>
              <header><Avatar person={person ?? { name: p.name }} size={34} /><b>{p.name}</b>
                {dirty && <small className="rx-dot">{removing ? 'removing' : 'unsaved'}</small>}
                <button type="button" className="rx-ditoggle rx-pltoggle" aria-pressed={pl} aria-disabled={locked || p.pending}
                  title={locked ? 'Has stats this game. Set them to 0 to remove the appearance.' : p.pending ? 'Added as a drop-in' : 'Played this game (saves even with no stats)'}
                  onClick={() => { if (!p.pending) togglePlayed(p.playerId) }}>Played</button>
                <button type="button" className="rx-ditoggle" aria-pressed={di} disabled={p.pending}
                  title={p.pending ? 'Added as a drop-in' : 'Filled in for the Rhinos this game'}
                  onClick={() => { change(p.playerId, 'drop_in', !di); if (!di && !pl) change(p.playerId, 'played', true) }}>Drop-in</button>
              </header>
              {di && <div className="rx-difrom">
                <label htmlFor={`dif${p.playerId}`}>Usually plays for <small>(optional)</small></label>
                <input id={`dif${p.playerId}`} className="rx-input" list="rx-teams" maxLength={255} value={dropFrom(p.playerId)}
                  onChange={e => change(p.playerId, 'drop_in_from', e.target.value)} placeholder="Their team" />
              </div>}
              {locked && blocked === p.playerId && <p className="rx-plnote" role="status">Has stats, so this counts as played. Set them to 0 to remove the appearance.</p>}
              {groups.map(g => (
                <div key={g.id} className="rx-steps">
                  {group === 'all' && <div className="rx-steps-h">{g.label}</div>}
                  {g.stats.map(([k, label]) => (
                    <Stepper key={k} label={label} who={p.name} value={val(p.playerId, k)} onChange={v => change(p.playerId, k, v)}
                      changed={edits[p.playerId]?.[k] !== undefined}
                      warn={(k === 'passes_completed' && val(p.playerId, k) > val(p.playerId, 'passes_attempted')) || (k === 'receptions' && val(p.playerId, k) > val(p.playerId, 'targets'))} />
                  ))}
                </div>
              ))}
            </section>
          )
        })}
      </div>

      <div className="rx-savebar">
        <SaveState state={shown} />
        {dirtyIds.length > 0 && <button className="rx-btn ghost" onClick={() => { setEdits({}); setPending([]); setState({ kind: 'idle' }) }} disabled={state.kind === 'saving'}>Discard</button>}
        <button className="rx-btn" onClick={save} disabled={!dirtyIds.length || state.kind === 'saving'}>Save</button>
        {!dirtyIds.length && <button className="rx-btn ghost" onClick={() => router.push(`/games/${game.id}`)}>View box score</button>}
      </div>
    </>
  )
}

/** Someone from another team filling in. Pick a known name (a former Rhino or an earlier drop-in keeps one profile) or type a new one. */
function AddDropIn({ d, season, taken, onAdd, onCancel }: { d: Rhinos; season: number; taken: string[]; onAdd: (name: string, from: string) => void; onCancel: () => void }) {
  const [name, setName] = useState('')
  const [from, setFrom] = useState('')
  const [err, setErr] = useState('')
  const known = [...d.people.values()].filter(p => !taken.includes(p.name.trim().toLowerCase())).map(p => p.name).sort()
  return (
    <form className="rx-card rx-form" onSubmit={e => {
      e.preventDefault()
      const n = name.trim().replace(/\s+/g, ' ')
      if (!n) return setErr('Name is required')
      if (taken.includes(n.toLowerCase())) return setErr(`${n} is already in this game. Use the Drop-in button on their card.`)
      onAdd(n, from.trim())
    }}>
      <b>Add a drop-in for Season {season}</b>
      <div className="rx-2">
        <div><label htmlFor="di-name">Name</label>
          <input id="di-name" className="rx-input" list="di-people" value={name} onChange={e => { setName(e.target.value); setErr('') }} autoFocus maxLength={255} /></div>
        <div><label htmlFor="di-from">Usually plays for <small>(optional)</small></label>
          <input id="di-from" className="rx-input" list="rx-teams" value={from} onChange={e => setFrom(e.target.value)} maxLength={255} /></div>
      </div>
      <datalist id="di-people">{known.map(n => <option key={n} value={n} />)}</datalist>
      <p className="rx-muted" style={{ fontSize: 12, margin: 0 }}>Their stats count for the Rhinos with a drop-in badge. They are not added to the roster. Pick an existing name to keep one profile.</p>
      <div className="rx-acts"><button className="rx-btn">Add</button><button type="button" className="rx-btn ghost" onClick={onCancel}>Cancel</button></div>
      {err && <p className="rx-err" role="alert">{err}</p>}
    </form>
  )
}
