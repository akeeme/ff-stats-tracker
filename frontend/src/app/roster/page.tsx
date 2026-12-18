'use client'

import Link from 'next/link'
import { useState } from 'react'
import { useRhinos } from '@/hooks/use-rhinos'
import { Avatar, DropIn, Loading, PartialNote, SeasonChips, TopBar } from '@/components/rx'
import { addLine, emptyLine, hasStats, NO_STATS, partialNote, statLine } from '@/lib/derive'

export default function RosterPage() {
  const { data: d, error } = useRhinos()
  const [pick, setPick] = useState<number | 'career'>()
  if (!d) return <><TopBar title="Roster" /><Loading error={error} /></>
  const view = pick ?? d.seasons[0]
  // members: on the roster that season (career: ever). Someone who only dropped in is listed separately.
  const member = (p: { id: number; seasons: { season: number }[] }, s: number) => p.seasons.some(x => x.season === s) && !d.dropIns.has(`${p.id}:${s}`)
  const all = [...d.people.values()].sort((a, b) => a.name.localeCompare(b.name))
  const people = all.filter(p => view === 'career' ? p.seasons.some(s => member(p, s.season)) : member(p, view))
  const drops = all.filter(p => !people.includes(p) && (view === 'career' ? p.seasons.length > 0 : d.dropIns.has(`${p.id}:${view}`)))

  return (
    <>
      <TopBar title="Roster" right={`${people.length} players`} />
      <SeasonChips seasons={d.seasons} value={view} onChange={setPick} career />
      <div className="rx-card" style={{ marginTop: 8 }}>
        {[...people, ...drops].map((p, i) => {
          const line = d.rows.filter(r => r.personId === p.id && (view === 'career' || d.gameById.get(r.game_id)?.season === view)).reduce(addLine, emptyLine())
          const jersey = p.seasons.find(s => s.season === view)?.jersey ?? [...p.seasons].reverse().find(s => s.jersey)?.jersey
          return (
            <Link key={p.id} href={`/players/${p.id}`} className={`rx-row${i === people.length ? ' rx-dihead' : ''}`}
              data-label={i === people.length ? 'Drop-ins (not on the roster)' : undefined}>
              <Avatar person={p} size={44} />
              <span className="rx-grow">
                <b>{p.name}{p.nickname && <span className="rx-muted" style={{ fontWeight: 600 }}> · {p.nickname}</span>}</b>
                <small>{i >= people.length && <><DropIn from={view === 'career' ? undefined : d.dropIns.get(`${p.id}:${view}`)} />{' '}</>}{!line.gp ? 'No stats recorded' : hasStats(line) ? statLine(line).filter(Boolean).join(' · ') : NO_STATS}</small>
              </span>
              <span className="rx-num" style={{ fontSize: 14 }}>{jersey ? `#${jersey}` : ''}<small>{view === 'career' ? `${p.seasons.length} szn` : `${line.gp} GP`}</small></span>
            </Link>
          )
        })}
      </div>
      <PartialNote text={partialNote(d.rows.filter(r => view === 'career' || d.gameById.get(r.game_id)?.season === view), d.gameById)} />
    </>
  )
}
