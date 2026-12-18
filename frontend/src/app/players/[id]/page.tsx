'use client'

import Link from 'next/link'
import { useParams } from 'next/navigation'
import { useRef, useState } from 'react'
import { useRhinos } from '@/hooks/use-rhinos'
import { Avatar, DropIn, Loading, PartialFilm, PartialNote, PhotoUpload, SeasonChips, TopBar } from '@/components/rx'
import { Reactions, Tags } from '@/components/reactions'
import { hashtags, profileHashtags } from '@/lib/hashtags'
import { addLine, careerRank, emptyLine, fullFilm, gameLabel, hasStats, NO_STATS, partialNote, pct, perGame, side, statLine, totalTD, type Row, type StatKey } from '@/lib/derive'

const SIG: [StatKey, string][] = [['passing_tds', 'Pass TD'], ['receiving_tds', 'Rec TD'], ['rushing_tds', 'Rush TD'],
  ['interceptions', 'INT'], ['pass_breakups', 'PBU'], ['flag_pulls', 'Flag pulls']]

export default function PlayerPage() {
  const { id } = useParams<{ id: string }>()
  const { data: d, error } = useRhinos()
  const [view, setView] = useState<number | 'career'>('career')
  const [openBadge, setOpenBadge] = useState<{ label: string; info: string } | null>(null)
  const badgeDlg = useRef<HTMLDialogElement>(null)
  if (!d) return <><TopBar title="Roster" back /><Loading error={error} /></>
  const person = d.people.get(Number(id))
  if (!person) return <><TopBar title="Roster" back /><p className="rx-pad rx-muted">Player not found. <Link href="/roster">Roster ›</Link></p></>

  const seasons = [...new Set(person.seasons.map(s => s.season))].sort((a, b) => b - a)
  // seasons where every appearance was a drop-in: they weren't on the roster, so those don't count as Rhinos seasons
  const diKey = (s: number) => `${person.id}:${s}`
  const memberSeasons = seasons.filter(s => !d.dropIns.has(diKey(s)))
  const dropSeasons = seasons.filter(s => d.dropIns.has(diKey(s)))
  const mine = d.rows.filter(r => r.personId === person.id)
  const inView = (r: Row) => view === 'career' || d.gameById.get(r.game_id)?.season === view
  const line = mine.filter(inView).reduce(addLine, emptyLine())
  const career = mine.reduce(addLine, emptyLine())
  const avg = mine.filter(inView).filter(fullFilm(d.gameById)).reduce(addLine, emptyLine()) // averages skip partial-film games
  const hasSacks = career.sacks > 0 // sack column only for players who have one
  const jersey = [...person.seasons].reverse().find(s => s.jersey)?.jersey

  // signature stat: best all-time rank among the stats this person actually has
  const sig = SIG.filter(([k]) => career[k] > 0).map(([k, label]) => ({ k, label, v: career[k], r: careerRank(d.rows, person.id, k) }))
    .sort((a, b) => a.r - b.r || b.v - a.v)[0]
  const best = mine.filter(hasStats).sort((a, b) => totalTD(b) - totalTD(a) || b.flag_pulls - a.flag_pulls)[0]
  const bestGame = best && d.gameById.get(best.game_id)
  const pos = [career.passes_attempted > 40 && 'QB', career.targets > 20 && 'WR', career.interceptions + career.pass_breakups > 5 && 'DB'].filter(Boolean).join(' · ')

  const myGames = new Map(mine.map(r => [r.game_id, r]))
  const tags = profileHashtags(mine.filter(inView))
  // in a drop-in-only season, list just the games they played (not every Rhinos game as "did not play")
  const log = d.games.filter(g => seasons.includes(g.season) && (view === 'career' || g.season === view) && (memberSeasons.includes(g.season) || myGames.has(g.id)))
  const viewDrops = mine.filter(inView).filter(r => r.drop_in).length
  const res = log.filter(g => myGames.has(g.id)).reduce((a, g) => (a[side(g).res]++, a), { W: 0, L: 0, T: 0 })
  const champs = d.games.filter(g => g.game_type === 'championship' && side(g).res === 'W' && memberSeasons.includes(g.season)).map(g => g.season)
  const first = Math.min(...d.seasons)
  // info text must match the condition that awards the pill
  const badges = [
    ...champs.map(s => ({ label: `🏆 Champion · S${s}`, info: `On the Rhinos roster in Season ${s}, when they won the championship game.` })),
    best && best.passing_tds >= 10 && { label: '🔟 Double-digit TD game', info: 'Threw 10 or more touchdown passes in a single game.' },
    career.def_td > 0 && career.passing_tds + career.receiving_tds > 0 &&
      { label: '🔁 Two-way scorer', info: 'Has scored a defensive touchdown and a passing or receiving touchdown.' },
    career.interceptions >= 5 && { label: `🦅 Ball hawk · ${career.interceptions} INT`, info: '5 or more career interceptions on defense.' },
    career.gp >= 20 && { label: `🧱 Iron Rhino · ${career.gp} games`, info: '20 or more games played.' },
    sig?.r === 1 && { label: `👑 All-time #1 · ${sig.label}`, info: `Most career ${sig.label} of any Rhino, ties included.` },
    memberSeasons.length > 0 && Math.min(...memberSeasons) === first && { label: '🦏 OG Rhino', info: `Played for the Rhinos in Season ${first}, the first season on record.` },
  ].filter(Boolean) as { label: string; info: string }[]

  return (
    <>
      <TopBar title="Roster" back right={<Share name={person.name} />} />
      <section className="rx-hero">
        {jersey && <div className="rx-jn" aria-hidden="true">#{jersey}</div>}
        <div style={{ display: 'flex', gap: 14, alignItems: 'center' }}>
          <Avatar person={person} size={84} />
          <div>
            <h1>{person.name}</h1>
            {person.nickname && <div className="rx-nick">&ldquo;{person.nickname}&rdquo;</div>}
            <div className="rx-sub">{jersey && <b>#{jersey} · </b>}{pos && `${pos} · `}{memberSeasons.length ? `Rhinos since S${Math.min(...memberSeasons)}` : 'Drop-in for the Rhinos'}</div>
            {dropSeasons.length > 0 && <div className="rx-sub" style={{ marginTop: 6 }}>
              {dropSeasons.map(s => <span key={s} style={{ marginRight: 6 }}><DropIn from={d.dropIns.get(diKey(s))} /> <small>S{s}</small></span>)}</div>}
          </div>
        </div>
        <PhotoUpload personId={person.id} hasPhoto={!!person.avatar_url} />
        {person.bio && <p className="rx-sub" style={{ marginTop: 10 }}>{person.bio}</p>}
        {tags.length > 0 && <div className="rx-tags lg" aria-label="Most earned hashtags">{tags.map(t => <span key={t.tag}>#{t.tag}{t.n > 1 && <small> ×{t.n}</small>}</span>)}</div>}
        <div className="rx-bar"><Reactions target={`person:${person.id}`} label={person.name} /></div>
        {sig && <div className="rx-sig"><b>{sig.v}</b><div>Signature stat<strong>{sig.label}, career</strong></div><span className="rx-rk">#{sig.r} all-time</span></div>}
      </section>
      {badges.length > 0 && <div className="rx-pills">{badges.map(b =>
        <button key={b.label} type="button" className="rx-pill" aria-haspopup="dialog"
          onClick={() => { setOpenBadge(b); badgeDlg.current?.showModal() }}>{b.label}</button>)}</div>}
      <dialog ref={badgeDlg} className="rx-sheet" aria-label={openBadge?.label} onClose={() => setOpenBadge(null)}
        onClick={e => { if (e.target === e.currentTarget) badgeDlg.current?.close() }}>
        <div className="rx-sheet-in">
          <div className="rx-sheet-h"><b>{openBadge?.label}</b>
            <button type="button" className="rx-x" onClick={() => badgeDlg.current?.close()} aria-label="Close">✕</button></div>
          <p className="rx-badge-info">{openBadge?.info}</p>
        </div>
      </dialog>

      <SeasonChips seasons={seasons} value={view} onChange={setView} career />
      {viewDrops > 0 && <p className="rx-pad rx-muted rx-dinote">
        <DropIn from={view !== 'career' ? d.dropIns.get(diKey(view)) : undefined} /> {view !== 'career' && dropSeasons.includes(view)
          ? `Season ${view}: dropped in for ${viewDrops} game${viewDrops > 1 ? 's' : ''}, not on the roster.`
          : `${viewDrops} of these games ${viewDrops > 1 ? 'were drop-ins' : 'was a drop-in'}.`} Stats count for the Rhinos.</p>}
      {line.gp === 0 ? <p className="rx-pad rx-muted">No stats recorded for this season (no film).</p> : (
        <div className="rx-tiles" style={{ marginTop: 8 }}>
          <div className="rx-tile"><b>{line.gp}</b><span>Games</span><em>{res.W}-{res.L}{res.T ? `-${res.T}` : ''} in games played</em></div>
          <div className="rx-tile"><b>{totalTD(line)}</b><span>Total TD</span><em>{perGame(totalTD(avg), avg.gp)} / game</em></div>
          {line.passes_attempted > 0
            ? <div className="rx-tile"><b>{line.passing_tds}</b><span>Pass TD</span><em>{line.passes_completed}/{line.passes_attempted} · {pct(line.passes_completed, line.passes_attempted)}</em><em>{line.interceptions_thrown} INT thrown</em></div>
            : <div className="rx-tile"><b>{pct(line.receptions, line.targets)}</b><span>Catch %</span><em>{line.receptions}/{line.targets}</em></div>}
          <div className="rx-tile"><b>{line.receiving_tds}</b><span>Rec TD</span><em>{line.receptions} rec</em></div>
          <div className="rx-tile"><b>{line.rushing_tds}</b><span>Rush TD</span><em>{line.rush_attempts} att</em></div>
          <div className="rx-tile"><b>{line.interceptions}</b><span>INT (def)</span><em>{line.pass_breakups} PBU · {line.flag_pulls} pulls</em>{line.sacks > 0 && <em>{line.sacks} sack{line.sacks > 1 ? 's' : ''}</em>}</div>
        </div>
      )}
      {line.gp > 0 && <PartialNote text={partialNote(mine.filter(inView), d.gameById)} />}

      {best && bestGame && view === 'career' && <>
        <div className="rx-sec">Best game</div>
        <Link href={`/games/${bestGame.id}`} className="rx-best">
          <div className="rx-k">★ Career high · {totalTD(best)} TD</div>
          <h3>vs {side(bestGame).opp}</h3>
          <div className="rx-muted" style={{ fontSize: 13 }}>S{bestGame.season} · {gameLabel(bestGame)} · {side(bestGame).res} {side(bestGame).us}-{side(bestGame).them}</div>
          <div className="rx-ln">{statLine(best)[0]}<small>{statLine(best)[1] || ' '}</small></div>
        </Link>
      </>}

      <div className="rx-sec">Season by season</div>
      <div className="rx-card rx-table">
        <table>
          <thead><tr><th>Season</th><th>GP</th><th>Pass TD</th><th>INT thr</th><th>Cmp%</th><th>Rec</th><th>Rec TD</th><th>Rush TD</th><th>INT</th>{hasSacks && <th>Sack</th>}<th>PBU</th><th>Pulls</th></tr></thead>
          <tbody>
            {seasons.map(s => {
              const l = mine.filter(r => d.gameById.get(r.game_id)?.season === s).reduce(addLine, emptyLine())
              return <tr key={s}><td>S{s}{dropSeasons.includes(s) && <DropIn short from={d.dropIns.get(diKey(s))} />}</td><td>{l.gp}</td><td>{l.passing_tds}</td><td>{l.passes_attempted ? l.interceptions_thrown : '—'}</td><td>{pct(l.passes_completed, l.passes_attempted)}</td><td>{l.receptions}</td><td>{l.receiving_tds}</td><td>{l.rushing_tds}</td><td>{l.interceptions}</td>{hasSacks && <td>{l.sacks}</td>}<td>{l.pass_breakups}</td><td>{l.flag_pulls}</td></tr>
            })}
            <tr className="rx-tot"><td>Career</td><td>{career.gp}</td><td>{career.passing_tds}</td><td>{career.passes_attempted ? career.interceptions_thrown : '—'}</td><td>{pct(career.passes_completed, career.passes_attempted)}</td><td>{career.receptions}</td><td>{career.receiving_tds}</td><td>{career.rushing_tds}</td><td>{career.interceptions}</td>{hasSacks && <td>{career.sacks}</td>}<td>{career.pass_breakups}</td><td>{career.flag_pulls}</td></tr>
          </tbody>
        </table>
      </div>
      <PartialNote text={partialNote(mine, d.gameById)} />

      <div className="rx-sec">Game log</div>
      <div className="rx-card">
        {log.map(g => {
          const s = side(g), r = myGames.get(g.id)
          const [a, b] = r ? statLine(r) : ['', '']
          return (
            <div key={g.id} className="rx-logrow">
              <Link href={`/games/${g.id}`} className="rx-row">
                <span className={`rx-wl ${s.res}`}>{s.res}</span>
                <span className="rx-grow"><b>vs {s.opp}{r?.drop_in && <DropIn from={r.drop_in_from} />}{g.partial_film && <PartialFilm />}</b><small>S{g.season} · {gameLabel(g)} · {s.us}-{s.them}</small></span>
                {r && !hasStats(r) ? <span className="rx-nofilm">{NO_STATS}</span>
                  : r ? <span className="rx-num" style={{ fontSize: 13, maxWidth: '52%' }}>{a}<small>{b}</small></span>
                  : <span className="rx-nofilm">{d.gamesWithStats.has(g.id) ? 'Did not play' : 'No film'}</span>}
              </Link>
              {r && <div className="rx-bar"><Reactions target={`stat:${r.id}`} label={`${person.name} vs ${s.opp}`} /><Tags tags={hashtags(r)} /></div>}
            </div>
          )
        })}
      </div>
    </>
  )
}

function Share({ name }: { name: string }) {
  const share = () => {
    const data = { title: `${name} · Rhinos`, url: location.href }
    if (navigator.share) navigator.share(data).catch(() => {})
    else navigator.clipboard?.writeText(location.href)
  }
  return <button onClick={share} style={{ background: 'none', border: 0, color: 'inherit', font: 'inherit', cursor: 'pointer' }}>Share ↗</button>
}
