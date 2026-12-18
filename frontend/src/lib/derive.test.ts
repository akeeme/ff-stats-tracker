/* eslint-disable @typescript-eslint/no-explicit-any -- partial fixtures cast to the API types */
// Run: node --test src/lib/derive.test.ts   (Node >= 23 strips types natively)
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { addLine, buildPeople, careerRank, dropInSeasons, emptyLine, fmtRecord, fullFilm, hasStats, hasUs, lineFor, headToHead, isPlayed, leaders, partialNote, perGame, record, side, standings, statsForGame, topPerformances, totalTD, when, withPerson } from './derive.ts'

const g = (id: number, season: number, week: number, us: number, them: number, opp = 'HFB', type = 'regular', home = true) => ({
  id, season, week, game_type: type, league: 'Volo', is_deleted: false,
  team1_name: home ? 'Rhinos' : opp, team2_name: home ? opp : 'Rhinos',
  team1_score: home ? us : them, team2_score: home ? them : us,
}) as any
const zero = { passing_tds: 0, passes_completed: 0, passes_attempted: 0, interceptions_thrown: 0, receptions: 0, targets: 0, receiving_tds: 0, drops: 0, first_downs: 0, rushing_tds: 0, rush_attempts: 0, flag_pulls: 0, sacks: 0, interceptions: 0, pass_breakups: 0, def_td: 0, safeties: 0, is_deleted: false }
const st = (id: number, player_id: number, game_id: number, o: object) => ({ ...zero, id, player_id, game_id, ...o }) as any

const games = [g(1, 4, 1, 24, 13), g(2, 4, 2, 12, 61, 'WIS', 'regular', false), g(3, 4, 5, 84, 48, 'HFB', 'championship'), g(4, 3, 1, 30, 30, 'BS')]
const players = [
  { id: 25, name: 'Billy', season: 4, canonical_player_id: 25, is_deleted: false },
  { id: 35, name: 'Billy ', season: 3, canonical_player_id: 25, is_deleted: false },
  { id: 23, name: 'Akeeme', season: 4, canonical_player_id: 1, is_deleted: false },
] as any
const stats = [st(1, 25, 1, { passing_tds: 2, passes_completed: 7, passes_attempted: 22 }), st(2, 35, 3, { passing_tds: 10, passes_completed: 23, passes_attempted: 31 }),
  st(3, 23, 3, { receptions: 5, targets: 6, receiving_tds: 3 })]

test('side handles Rhinos as team2', () => {
  assert.deepEqual(side(games[1]), { us: 12, them: 61, opp: 'WIS', res: 'L', isHome: false })
})
test('record from scores, with regular-only + ties', () => {
  assert.equal(fmtRecord(record(games, { season: 4 })), '2-1')
  assert.equal(fmtRecord(record(games, { season: 4, regularOnly: true })), '1-1')
  assert.equal(fmtRecord(record(games, { season: 3 })), '0-0-1')
})
test('standings: computed, manual override wins', () => {
  const s = standings(games, [{ name: 'HFB', season: 4, wins: 9, losses: 0, ties: 0, record_manual: true, is_deleted: false }] as any, 4)
  assert.deepEqual(s.map(r => `${r.name}:${r.w}-${r.l}${r.manual ? '*' : ''}`), ['HFB:9-0*', 'WIS:1-0', 'Rhinos:1-1'])
})
test('people group per-season rows; stats from an old-season row still count for the person', () => {
  const people = buildPeople(players, [{ id: 25, nickname: 'Buckets' }])
  assert.equal(people.size, 2)
  assert.deepEqual(people.get(25)!.seasons.map(s => s.season), [3, 4])
  assert.equal(people.get(25)!.name, 'Billy')
  assert.equal(people.get(25)!.nickname, 'Buckets')
  const rows = withPerson(stats, players)
  assert.deepEqual(rows.map(r => r.personId), [25, 25, 1])
  assert.equal(leaders(rows, 'passing_tds')[0].value, 12)
  assert.equal(leaders(rows, 'passing_tds', 4, new Map(games.map(x => [x.id, x])))[0].value, 12)
  assert.equal(careerRank(rows, 1, 'receiving_tds'), 1)
})
test('game without stat rows yields no performances (no film)', () => {
  const rows = withPerson(stats, players)
  assert.equal(statsForGame(rows, 2).length, 0)
  assert.equal(topPerformances(statsForGame(rows, 3))[0].personId, 25)
})

const lg = (id: number, week: number, a: string, sa: number, b: string, sb: number, extra = {}) =>
  ({ id, season: 4, week, game_type: 'regular', league: 'Volo', is_deleted: false, team1_name: a, team2_name: b, team1_score: sa, team2_score: sb, ...extra }) as any

test('played vs upcoming: completed flag, or scores/winner on old rows; 0-0 only when completed', () => {
  assert.equal(isPlayed(lg(1, 1, 'Rhinos', 24, 'HFB', 13, { completed: false })), true) // legacy row, flag never set
  assert.equal(isPlayed(lg(2, 6, 'Rhinos', 0, 'HFB', 0)), false) // scheduled
  assert.equal(isPlayed(lg(3, 6, 'Rhinos', 0, 'HFB', 0, { completed: true })), true) // real 0-0
})
test('schedule line handles every missing part', () => {
  assert.equal(when({ game_date: '2026-11-29', start_time: '19:30' }), 'Sun, Nov 29 · 7:30 PM')
  assert.equal(when({ game_date: '2026-11-29', start_time: null }), 'Sun, Nov 29 · Time TBD')
  assert.equal(when({ game_date: null, start_time: '09:00' }), '9 AM · Date TBD')
  assert.equal(when({}), 'Date TBD')
})
test('a league game without the Rhinos never counts as a Rhinos game', () => {
  const all = [...games, lg(9, 2, 'HFB', 30, 'WIS', 20)]
  const ours = all.filter(hasUs)
  assert.equal(ours.length, games.length)
  assert.equal(fmtRecord(record(ours, { season: 4 })), '2-1')
})
test('standings: locked season shows stored records (Rhinos computed), unlocked computes, record_manual always wins', () => {
  const g4 = [...games, lg(9, 2, 'HFB', 30, 'WIS', 20), lg(10, 3, 'HFB', 0, 'WIS', 0)] // last one is upcoming
  const teams = [
    { name: 'Rhinos', season: 4, wins: 9, losses: 9, ties: 0, is_deleted: false },
    { name: 'HFB', season: 4, wins: 5, losses: 1, ties: 0, is_deleted: false },
    { name: 'WIS', season: 4, wins: 2, losses: 4, ties: 0, record_manual: true, is_deleted: false },
  ] as any
  const fmt = (rows: any[]) => rows.map(r => `${r.name}:${r.w}-${r.l}${r.manual ? '*' : ''}`)
  assert.deepEqual(fmt(standings(g4, teams, 4, false)), ['HFB:5-1*', 'Rhinos:1-1', 'WIS:2-4*'])
  assert.deepEqual(fmt(standings(g4, teams, 4, true)), ['HFB:1-1', 'Rhinos:1-1', 'WIS:2-4*']) // 1-1 tie broken by point diff
  // stored team rows are never modified by the computation
  assert.equal(teams[1].wins, 5)
})
test('head-to-head from entered games, either side', () => {
  const g4 = [...games, lg(9, 2, 'HFB', 30, 'WIS', 20)]
  assert.deepEqual(headToHead(g4, 4, 'HFB'), [
    { opp: 'Rhinos', w: 0, l: 2, t: 0, scores: ['13-24', '48-84'] }, { opp: 'WIS', w: 1, l: 0, t: 0, scores: ['30-20'] }])
})
test('drop-in: per appearance; drop-in-only seasons, joining mid-season, and later seasons', () => {
  const gs = [lg(1, 1, 'Rhinos', 1, 'A', 0), lg(2, 2, 'Rhinos', 1, 'A', 0), { ...lg(3, 1, 'Rhinos', 1, 'A', 0), season: 5 }]
  const gameById = new Map(gs.map(x => [x.id, x]))
  const ps = [{ id: 50, name: 'Sam', season: 4, canonical_player_id: 50, is_deleted: false }, { id: 60, name: 'Sam', season: 5, canonical_player_id: 50, is_deleted: false },
    { id: 70, name: 'Kim', season: 4, canonical_player_id: 70, is_deleted: false }] as any
  const rows = withPerson([st(1, 50, 1, { drop_in: true, drop_in_from: 'DTF' }), st(2, 50, 2, { drop_in: true }), st(3, 60, 3, {}),
    st(4, 70, 1, { drop_in: true }), st(5, 70, 2, {})], ps)
  const di = dropInSeasons(rows, gameById)
  assert.deepEqual([...di], [['50:4', 'DTF']]) // Sam: only dropped in during S4, joined for S5; Kim joined mid-S4
  assert.equal(buildPeople(ps).get(50)!.seasons.length, 2) // one person across the drop-in and rostered seasons
  assert.equal(leaders(rows, 'passing_tds').length, 0)
  assert.equal(rows.filter(r => r.drop_in).length, 3) // the earlier games stay marked
})
test('a zero-stat appearance counts as a game played and in per-game rates', () => {
  const rows = withPerson([...stats, st(9, 23, 1, {}), st(10, 23, 2, { drop_in: true })], players)
  assert.equal(hasStats(rows[3]), false)
  assert.equal(hasStats(rows[2]), true)
  const l = lineFor(rows, 1)
  assert.equal(l.gp, 3)
  assert.equal(l.receiving_tds, 3)
  const top = leaders(rows, 'receiving_tds')[0]
  assert.equal(top.line.gp, 3) // 3 TD over 3 GP = 1.0 / game, zero-stat games included
  assert.equal(leaders(rows, 'flag_pulls').length, 0) // zero-stat rows never make a leaderboard on their own
})

test('partial film: totals include the game, averages leave it out (numerator and GP)', () => {
  const gs = [lg(1, 1, 'Rhinos', 30, 'A', 0), lg(2, 2, 'Rhinos', 30, 'A', 0), lg(3, 3, 'Rhinos', 30, 'A', 0, { partial_film: true })]
  const byId = new Map(gs.map(x => [x.id, x]))
  const ps = [{ id: 50, name: 'Sam', season: 4, canonical_player_id: 50, is_deleted: false }] as any
  const rows = withPerson([st(1, 50, 1, { receiving_tds: 2 }), st(2, 50, 2, { receiving_tds: 4 }), st(3, 50, 3, { receiving_tds: 1 })], ps)
  assert.equal(lineFor(rows, 50, 4, byId).receiving_tds, 7) // season total counts the partial game
  assert.equal(lineFor(rows, 50, 4, byId).gp, 3)
  const top = leaders(rows, 'receiving_tds', 4, byId)[0]
  assert.equal(top.value, 7)
  assert.equal(top.line.gp, 3)
  assert.equal(top.avg, '3.0') // (2 + 4) / 2, not 7 / 3
  const avg = rows.filter(fullFilm(byId)).reduce(addLine, emptyLine())
  assert.equal(perGame(totalTD(avg), avg.gp), '3.0')
  assert.equal(partialNote(rows, byId), 'Includes 1 partial-film game, left out of averages.')
  assert.equal(partialNote(rows.slice(0, 2), byId), '') // no partial game in the span, no footnote
  assert.equal(leaders(rows, 'receiving_tds')[0].avg, '2.3') // without the game map nothing is partial
})
test('partial film: every game partial shows "—", never a divide by zero', () => {
  const gs = [lg(1, 1, 'Rhinos', 30, 'A', 0, { partial_film: true }), lg(2, 2, 'Rhinos', 30, 'A', 0, { partial_film: true })]
  const byId = new Map(gs.map(x => [x.id, x]))
  const ps = [{ id: 50, name: 'Sam', season: 4, canonical_player_id: 50, is_deleted: false }] as any
  const rows = withPerson([st(1, 50, 1, { interceptions: 1 }), st(2, 50, 2, { interceptions: 2 })], ps)
  const top = leaders(rows, 'interceptions', 4, byId)[0]
  assert.equal(top.value, 3)
  assert.equal(top.avg, '—')
  const avg = rows.filter(fullFilm(byId)).reduce(addLine, emptyLine())
  assert.equal(avg.gp, 0)
  assert.equal(perGame(totalTD(avg), avg.gp), '—')
  assert.equal(partialNote(rows, byId), 'Includes 2 partial-film games, left out of averages.')
})
