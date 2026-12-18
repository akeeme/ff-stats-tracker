'use client'

import Link from 'next/link'
import { useState } from 'react'
import { useRhinos } from '@/hooks/use-rhinos'
import { Loading, SeasonChips, TopBar, PartialFilm } from '@/components/rx'
import type { Game } from '@/lib/api'
import { bySchedule, fmtDate, fmtRecord, gameLabel, hasUs, headToHead, isPlayed, record, side, standings, TEAM, when } from '@/lib/derive'

const wk = (g: Game) => (g.game_type === 'championship' ? 'F' : g.game_type === 'playoff' ? 'PO' : `W${g.week}`)

export default function GamesPage() {
  const { data: d, error } = useRhinos()
  const [pick, setPick] = useState<number | 'career'>()
  const [open, setOpen] = useState<string>()
  if (!d) return <><TopBar title="Games" /><Loading error={error} /></>
  const season = typeof pick === 'number' ? pick : d.seasons[0]
  const games = d.games.filter(g => g.season === season)
  const inSeason = d.allGames.filter(g => g.season === season)
  const upcoming = inSeason.filter(g => !isPlayed(g)).sort(bySchedule)
  const league = inSeason.filter(g => isPlayed(g) && !hasUs(g)).sort(bySchedule)
  const all = record(d.games, { season }), reg = record(d.games, { season, regularOnly: true })
  const fromGames = d.recordsFromGames.has(season)
  const table = standings(d.allGames, d.teams, season, fromGames)

  return (
    <>
      <TopBar title="Games" right={<>{fmtRecord(all)} overall</>} />
      <SeasonChips seasons={d.seasons} value={season} onChange={v => { setPick(v); setOpen(undefined) }} />

      {upcoming.length > 0 && <>
        <div className="rx-sec">Upcoming<small>{upcoming.length} game{upcoming.length > 1 ? 's' : ''}</small></div>
        <div className="rx-card">
          {upcoming.map(g => (
            <div key={g.id} className={`rx-row${hasUs(g) ? ' rx-ours' : ''}`}>
              <span className="rx-wk">{wk(g)}</span>
              <span className="rx-grow">
                <b>{hasUs(g) ? `${TEAM} vs ${side(g).opp}` : `${g.team1_name} vs ${g.team2_name}`}</b>
                <small>{when(g)}</small>
                {g.location && <small className="rx-loc">📍 {g.location}</small>}
              </span>
            </div>
          ))}
        </div>
      </>}

      <div className="rx-sec">Season {season}<small>{fmtRecord(reg)} regular · {fmtRecord(all)} with playoffs</small></div>
      <div className="rx-card">
        {games.map(g => {
          const s = side(g)
          return (
            <Link key={g.id} href={`/games/${g.id}`} className="rx-row">
              <span className={`rx-wl ${s.res}`}>{s.res}</span>
              <span className="rx-grow"><b>vs {s.opp}{g.partial_film && <PartialFilm />}</b>
                <small>{gameLabel(g)}{g.game_date ? ` · ${fmtDate(g.game_date)}` : ''} · {d.gamesWithStats.has(g.id) ? 'Box score' : 'No stats (no film)'}</small></span>
              <span className="rx-num">{s.us}-{s.them}</span>
            </Link>
          )
        })}
        {!games.length && <p className="rx-pad rx-muted">No Rhinos results yet this season.</p>}
      </div>

      {league.length > 0 && <>
        <div className="rx-sec">Around the league<small>{league.length} result{league.length > 1 ? 's' : ''}</small></div>
        <div className="rx-card">
          {league.map(g => {
            const w1 = g.team1_score > g.team2_score, w2 = g.team2_score > g.team1_score
            return (
              <div key={g.id} className="rx-row rx-lres">
                <span className="rx-wk">{wk(g)}</span>
                <span className="rx-grow">
                  <span className={w1 ? 'win' : ''}>{g.team1_name} <b>{g.team1_score}</b></span>
                  <span className={w2 ? 'win' : ''}>{g.team2_name} <b>{g.team2_score}</b></span>
                  {g.game_date && <small>{fmtDate(g.game_date)}{g.location ? ` · ${g.location}` : ''}</small>}
                </span>
              </div>
            )
          })}
        </div>
      </>}

      <div className="rx-sec">Standings<small>regular season · tap a team</small></div>
      <div className="rx-card rx-table">
        <table>
          <thead><tr><th>Team</th><th>W</th><th>L</th><th>T</th><th>PF</th><th>PA</th></tr></thead>
          <tbody>
            {table.map(r => {
              const h2h = open === r.name ? headToHead(d.allGames, season, r.name) : []
              return [
                <tr key={r.name} className={`rx-tap${r.name === TEAM ? ' rx-us' : ''}`} onClick={() => setOpen(open === r.name ? undefined : r.name)}>
                  <td><button className="rx-tdbtn" aria-expanded={open === r.name}>{r.name}</button>
                    {fromGames && r.manual && <span title="Set by admin" aria-label="set by admin"> ✎</span>}</td>
                  <td>{r.w}</td><td>{r.l}</td><td>{r.t || ''}</td><td>{r.manual ? '' : r.pf}</td><td>{r.manual ? '' : r.pa}</td>
                </tr>,
                open === r.name && (
                  <tr key={`${r.name}-h2h`} className="rx-h2h"><td colSpan={6}>
                    {h2h.length ? h2h.map(h => (
                      <div key={h.opp}><span>vs {h.opp}</span><b>{fmtRecord(h)}</b><small>{h.scores.join(', ')}</small></div>
                    )) : <small>No results entered for {r.name} this season.</small>}
                  </td></tr>
                ),
              ]
            })}
          </tbody>
        </table>
      </div>
      <p className="rx-pad rx-muted" style={{ fontSize: 12 }}>
        {fromGames
          ? <>Computed from the game scores entered this season. ✎ = record set by admin.</>
          : <>🔒 Records as stored for each team ({TEAM} computed from {TEAM} games), so missing league games don&apos;t change them. Head-to-head uses the games entered.</>}
      </p>
    </>
  )
}
