package handlers

import (
	"fmt"
	"regexp"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/gofiber/fiber/v2"
)

// --- optional schedule fields. Blank is always fine and means "not known yet". ---

var (
	reISODate   = regexp.MustCompile(`^(\d{4})-(\d{1,2})-(\d{1,2})$`)
	reSlashDate = regexp.MustCompile(`^(\d{1,2})/(\d{1,2})(?:/(\d{2}|\d{4}))?$`)
	reTime      = regexp.MustCompile(`^(\d{1,2})(?:[:.](\d{2}))?\s*([ap])?\.?m?\.?$`)
	reWeek      = regexp.MustCompile(`^(?:w(?:ee)?k?\.?\s*)?(\d{1,2})$`)
)

// normDate accepts 2026-11-29, 11/29/2026, 11/29/26 or 11/29 (year = the one nearest `now`) and returns "YYYY-MM-DD".
func normDate(s string, now time.Time) (*string, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return nil, nil
	}
	var y, m, d int
	if p := reISODate.FindStringSubmatch(s); p != nil {
		y, _ = strconv.Atoi(p[1])
		m, _ = strconv.Atoi(p[2])
		d, _ = strconv.Atoi(p[3])
	} else if p := reSlashDate.FindStringSubmatch(s); p != nil {
		m, _ = strconv.Atoi(p[1])
		d, _ = strconv.Atoi(p[2])
		switch len(p[3]) {
		case 4:
			y, _ = strconv.Atoi(p[3])
		case 2:
			y, _ = strconv.Atoi(p[3])
			y += 2000
		default: // no year: pick last/this/next year, whichever lands closest to today
			best := 0
			for _, cand := range []int{now.Year() - 1, now.Year(), now.Year() + 1} {
				t := time.Date(cand, time.Month(m), d, 0, 0, 0, 0, now.Location())
				if best == 0 || absDur(t.Sub(now)) < absDur(time.Date(best, time.Month(m), d, 0, 0, 0, 0, now.Location()).Sub(now)) {
					best = cand
				}
			}
			y = best
		}
	} else {
		return nil, fmt.Errorf("date %q: use 2026-11-29 or 11/29", s)
	}
	t := time.Date(y, time.Month(m), d, 0, 0, 0, 0, time.UTC)
	if t.Year() != y || int(t.Month()) != m || t.Day() != d || y < 2000 || y > 2100 {
		return nil, fmt.Errorf("date %q doesn't exist", s)
	}
	out := t.Format("2006-01-02")
	return &out, nil
}

func absDur(d time.Duration) time.Duration {
	if d < 0 {
		return -d
	}
	return d
}

// normTime accepts 7pm, 7:30 PM, 7.30pm, 19:30 and returns "HH:MM". guessPM (bulk paste only): without am/pm, hours
// 1-11 are read as pm, since rec-league games are evening games ("7:30" = 19:30, a morning game needs "10am").
// The forms send <input type=time> values, which are already 24h, so they pass guessPM=false.
func normTime(s string, guessPM bool) (*string, error) {
	s = strings.ToLower(strings.TrimSpace(s))
	if s == "" || s == "tbd" {
		return nil, nil
	}
	p := reTime.FindStringSubmatch(s)
	if p == nil {
		return nil, fmt.Errorf("time %q: use 7pm, 7:30 PM or 19:30", s)
	}
	h, _ := strconv.Atoi(p[1])
	m := 0
	if p[2] != "" {
		m, _ = strconv.Atoi(p[2])
	}
	if m > 59 || h > 23 || (p[3] != "" && (h < 1 || h > 12)) {
		return nil, fmt.Errorf("time %q doesn't exist", s)
	}
	switch {
	case p[3] == "a" && h == 12:
		h = 0
	case p[3] == "p" && h < 12, guessPM && p[3] == "" && h >= 1 && h <= 11:
		h += 12
	}
	out := fmt.Sprintf("%02d:%02d", h, m)
	return &out, nil
}

func normLocation(s string) (*string, error) {
	s = strings.Join(strings.Fields(s), " ")
	if s == "" {
		return nil, nil
	}
	if utf8.RuneCountInString(s) > 120 {
		return nil, fmt.Errorf("location is longer than 120 characters")
	}
	return &s, nil
}

// --- team-name matching against one season's teams ---

type seasonTeam struct {
	ID     int
	Name   string
	League string
}

func normName(s string) string {
	var b strings.Builder
	for _, r := range strings.ToLower(s) {
		if (r >= 'a' && r <= 'z') || (r >= '0' && r <= '9') {
			b.WriteRune(r)
		}
	}
	return b.String()
}

// matchTeam: exact match ignoring case/spaces/punctuation, else a unique prefix or substring ("deep" -> Deep Balls).
func matchTeam(in string, teams []seasonTeam) (seasonTeam, error) {
	n := normName(in)
	if n == "" {
		return seasonTeam{}, fmt.Errorf("team name is missing")
	}
	for _, t := range teams {
		if normName(t.Name) == n {
			return t, nil
		}
	}
	var hits []seasonTeam
	for _, t := range teams {
		if strings.Contains(normName(t.Name), n) {
			hits = append(hits, t)
		}
	}
	if len(hits) == 1 {
		return hits[0], nil
	}
	if len(hits) > 1 {
		names := make([]string, len(hits))
		for i, t := range hits {
			names[i] = t.Name
		}
		return seasonTeam{}, fmt.Errorf("%q could be %s", in, strings.Join(names, " or "))
	}
	names := make([]string, len(teams))
	for i, t := range teams {
		names[i] = t.Name
	}
	return seasonTeam{}, fmt.Errorf("no team %q this season (teams: %s)", in, strings.Join(names, ", "))
}

// --- bulk paste ---

// ImportLine is one pasted line and what saving it would do: create | update | skip | error.
type ImportLine struct {
	Line      int     `json:"line"`
	Raw       string  `json:"raw"`
	Status    string  `json:"status"`
	Message   string  `json:"message,omitempty"`
	Week      int     `json:"week,omitempty"`
	Team1     string  `json:"team1,omitempty"`
	Team2     string  `json:"team2,omitempty"`
	Score1    *int    `json:"score1"`
	Score2    *int    `json:"score2"`
	GameDate  *string `json:"game_date"`
	StartTime *string `json:"start_time"`
	Location  *string `json:"location"`

	t1, t2   seasonTeam
	existing *existingGame
}

type existingGame struct {
	ID, Week, T1, T2, S1, S2 int
	Played                   bool
	Date, Time, Loc          *string
}

// differs: the line sets a field to something other than what's stored (blank on the line never clears)
func differs(line, stored *string) bool { return line != nil && (stored == nil || *line != *stored) }

func parseScore(s string) (*int, error) {
	s = strings.TrimSpace(s)
	if s == "" {
		return nil, nil
	}
	n, err := strconv.Atoi(s)
	if err != nil || n < 0 || n > 999 {
		return nil, fmt.Errorf("score %q isn't a number from 0 to 999", s)
	}
	return &n, nil
}

// parseLine reads "week, Team A, score, Team B, score[, date[, time[, location]]]" (commas or tabs).
// Blank scores mean the game hasn't been played yet.
func parseLine(raw string, teams []seasonTeam, now time.Time) ImportLine {
	l := ImportLine{Raw: raw, Status: "create"}
	bad := func(msg string) ImportLine { l.Status, l.Message = "error", msg; return l }
	sep := ","
	if strings.Contains(raw, "\t") {
		sep = "\t"
	}
	f := strings.Split(raw, sep)
	for i := range f {
		f[i] = strings.TrimSpace(f[i])
	}
	if len(f) < 5 {
		return bad("needs at least: week, team, score, team, score (scores can be blank)")
	}
	w := reWeek.FindStringSubmatch(strings.ToLower(f[0]))
	if w == nil {
		return bad(fmt.Sprintf("week %q isn't a number", f[0]))
	}
	l.Week, _ = strconv.Atoi(w[1])
	if l.Week < 1 {
		return bad("week must be 1 or more")
	}
	var err error
	if l.t1, err = matchTeam(f[1], teams); err != nil {
		return bad(err.Error())
	}
	if l.t2, err = matchTeam(f[3], teams); err != nil {
		return bad(err.Error())
	}
	l.Team1, l.Team2 = l.t1.Name, l.t2.Name
	if l.t1.ID == l.t2.ID {
		return bad(l.t1.Name + " can't play itself")
	}
	if l.Score1, err = parseScore(f[2]); err != nil {
		return bad(err.Error())
	}
	if l.Score2, err = parseScore(f[4]); err != nil {
		return bad(err.Error())
	}
	if (l.Score1 == nil) != (l.Score2 == nil) {
		return bad("give both scores, or leave both blank for a game not played yet")
	}
	get := func(i int) string {
		if i < len(f) {
			return f[i]
		}
		return ""
	}
	date, tm := get(5), get(6)
	if tm == "" { // "11/29 7pm" in one field
		if parts := strings.SplitN(date, " ", 2); len(parts) == 2 {
			date, tm = parts[0], parts[1]
		}
	}
	if l.GameDate, err = normDate(date, now); err != nil {
		return bad(err.Error())
	}
	if l.StartTime, err = normTime(tm, true); err != nil {
		return bad(err.Error())
	}
	loc := ""
	if len(f) > 7 {
		loc = strings.Join(f[7:], ", ") // a comma inside the field name ("Pier 40, Field 2") split it
	}
	if l.Location, err = normLocation(loc); err != nil {
		return bad(err.Error())
	}
	return l
}

func sameGame(l ImportLine, week, a, b int) bool {
	return l.Week == week && ((l.t1.ID == a && l.t2.ID == b) || (l.t1.ID == b && l.t2.ID == a))
}

// planImport parses every line and decides what saving would do. Pure, so it is unit-tested.
// Existing game with the same week and teams: a score for an unplayed game is recorded ("update"); otherwise the
// line is skipped and says why. Nothing already played is ever overwritten from a paste.
func planImport(text string, teams []seasonTeam, existing []existingGame, now time.Time) []ImportLine {
	var out []ImportLine
	for i, raw := range strings.Split(strings.ReplaceAll(text, "\r\n", "\n"), "\n") {
		if strings.TrimSpace(raw) == "" || strings.HasPrefix(strings.TrimSpace(raw), "#") {
			continue
		}
		l := parseLine(strings.Trim(raw, " \r"), teams, now) // keep tabs: a trailing empty cell is a blank score
		l.Line = i + 1
		if l.Status == "create" {
			for _, prev := range out {
				if prev.Status != "error" && sameGame(prev, l.Week, l.t1.ID, l.t2.ID) {
					l.Status, l.Message = "error", fmt.Sprintf("same game as line %d", prev.Line)
				}
			}
		}
		if l.Status == "create" {
			for i := range existing {
				e := &existing[i]
				if !sameGame(l, e.Week, e.T1, e.T2) {
					continue
				}
				l.existing = e
				switch {
				case e.Played:
					s1, s2 := e.S1, e.S2
					if e.T1 != l.t1.ID {
						s1, s2 = s2, s1
					}
					l.Status, l.Message = "skip", fmt.Sprintf("already entered as %d-%d (not changed)", s1, s2)
				case l.Score1 != nil:
					l.Status, l.Message = "update", "records the score for the scheduled game"
				case differs(l.GameDate, e.Date) || differs(l.StartTime, e.Time) || differs(l.Location, e.Loc):
					l.Status, l.Message = "update", "updates the scheduled game's date/time/field"
				default:
					l.Status, l.Message = "skip", "already on the schedule"
				}
				break
			}
		}
		if l.Status == "create" && l.Score1 == nil {
			l.Message = "scheduled (not played yet)"
		}
		out = append(out, l)
	}
	return out
}

type importReq struct {
	Season int    `json:"season"`
	Text   string `json:"text"`
	Commit bool   `json:"commit"`
}

// ImportGames (admin): POST /games/import {"season":5,"text":"...","commit":false}
// commit=false is the preview. commit=true saves everything in one transaction, and only if no line has an error.
func (h *Handlers) ImportGames(c *fiber.Ctx) error {
	var b importReq
	if err := c.BodyParser(&b); err != nil {
		return fail(c, fiber.NewError(400, "Invalid request body"))
	}
	if len(b.Text) > 20000 || strings.Count(b.Text, "\n") > 300 {
		return fail(c, fiber.NewError(400, "Paste at most 300 lines at a time"))
	}
	ctx := c.Context()
	tx, err := h.db.Begin(ctx)
	if err != nil {
		return fail(c, err)
	}
	defer tx.Rollback(ctx) //nolint:errcheck // no-op after commit

	var teams []seasonTeam
	rows, err := tx.Query(ctx, `SELECT id, name, league FROM statstracker.teams WHERE season = $1 AND NOT is_deleted ORDER BY name`, b.Season)
	if err != nil {
		return fail(c, err)
	}
	for rows.Next() {
		var t seasonTeam
		if err := rows.Scan(&t.ID, &t.Name, &t.League); err != nil {
			rows.Close()
			return fail(c, err)
		}
		teams = append(teams, t)
	}
	rows.Close()
	if len(teams) < 2 {
		return fail(c, fiber.NewError(400, fmt.Sprintf("Season %d needs at least two teams. Add them on Teams first.", b.Season)))
	}
	var existing []existingGame
	// FOR UPDATE: a second save of the same paste waits and then sees these rows as existing
	rows, err = tx.Query(ctx, `SELECT id, week, COALESCE(team1_id, 0), COALESCE(team2_id, 0), COALESCE(team1_score, 0), COALESCE(team2_score, 0),
		(completed IS TRUE OR COALESCE(team1_score, 0) <> 0 OR COALESCE(team2_score, 0) <> 0 OR winning_team_id IS NOT NULL),
		to_char(game_date, 'YYYY-MM-DD'), to_char(start_time, 'HH24:MI'), location
		FROM statstracker.games WHERE season = $1 AND NOT is_deleted FOR UPDATE`, b.Season)
	if err != nil {
		return fail(c, err)
	}
	for rows.Next() {
		var e existingGame
		if err := rows.Scan(&e.ID, &e.Week, &e.T1, &e.T2, &e.S1, &e.S2, &e.Played, &e.Date, &e.Time, &e.Loc); err != nil {
			rows.Close()
			return fail(c, err)
		}
		existing = append(existing, e)
	}
	rows.Close()

	plan := planImport(b.Text, teams, existing, time.Now())
	count := map[string]int{}
	for _, l := range plan {
		count[l.Status]++
	}
	resp := fiber.Map{"lines": plan, "create": count["create"], "update": count["update"], "skip": count["skip"], "errors": count["error"], "saved": false}
	if !b.Commit {
		return c.JSON(resp)
	}
	if count["error"] > 0 {
		resp["message"] = "Fix the lines marked with an error first. Nothing was saved."
		return c.Status(400).JSON(resp)
	}
	for _, l := range plan {
		switch l.Status {
		case "create":
			s1, s2 := 0, 0
			if l.Score1 != nil {
				s1, s2 = *l.Score1, *l.Score2
			}
			_, err = tx.Exec(ctx, `INSERT INTO statstracker.games (week, league, season, game_type, team1_id, team1_score, team2_id, team2_score,
				winning_team_id, completed, game_date, start_time, location, version, is_deleted, created_at, updated_at)
				VALUES ($1, $2, $3, 'regular', $4::int, $5::int, $6::int, $7::int,
				CASE WHEN $8::bool AND $5::int > $7::int THEN $4::int WHEN $8::bool AND $7::int > $5::int THEN $6::int END,
				$8::bool, $9::date, $10::time, $11, 1, false, NOW(), NOW())`,
				l.Week, l.t1.League, b.Season, l.t1.ID, s1, l.t2.ID, s2, l.Score1 != nil, l.GameDate, l.StartTime, l.Location)
		case "update":
			e := l.existing
			var s1, s2 *int
			if l.Score1 != nil { // stored orientation may be the reverse of the pasted line
				s1, s2 = l.Score1, l.Score2
				if e.T1 != l.t1.ID {
					s1, s2 = l.Score2, l.Score1
				}
			}
			_, err = tx.Exec(ctx, `UPDATE statstracker.games SET
				team1_score = COALESCE($2::int, team1_score), team2_score = COALESCE($3::int, team2_score),
				completed = completed IS TRUE OR $2::int IS NOT NULL,
				winning_team_id = CASE WHEN $2::int IS NULL THEN winning_team_id WHEN $2::int > $3::int THEN team1_id WHEN $3::int > $2::int THEN team2_id END,
				game_date = COALESCE($4::date, game_date), start_time = COALESCE($5::time, start_time), location = COALESCE($6, location),
				version = version + 1, updated_at = NOW()
				WHERE id = $1 AND NOT is_deleted`, e.ID, s1, s2, l.GameDate, l.StartTime, l.Location)
		}
		if err != nil {
			return fail(c, err)
		}
	}
	if err := tx.Commit(ctx); err != nil {
		return fail(c, err)
	}
	resp["saved"] = true
	return c.JSON(resp)
}

// SetSeasonRecords (admin): PUT /seasons/:season/records {"records_from_games":true}
// Older seasons have no seasons row yet; one is created with the league their teams use.
func (h *Handlers) SetSeasonRecords(c *fiber.Ctx) error {
	season, err := strconv.Atoi(c.Params("season"))
	if err != nil || season < 1 {
		return fail(c, fiber.NewError(400, "Invalid season"))
	}
	var b struct {
		On *bool `json:"records_from_games"`
	}
	if err := c.BodyParser(&b); err != nil || b.On == nil {
		return fail(c, fiber.NewError(400, "records_from_games (true/false) is required"))
	}
	n, err := h.db.Exec(c.Context(), `INSERT INTO statstracker.seasons (season, league, records_from_games)
		SELECT $1, COALESCE((SELECT league FROM statstracker.teams WHERE season = $1 AND NOT is_deleted GROUP BY league ORDER BY count(*) DESC LIMIT 1), 'Unknown'), $2
		WHERE EXISTS (SELECT 1 FROM statstracker.teams WHERE season = $1 AND NOT is_deleted) OR EXISTS (SELECT 1 FROM statstracker.seasons WHERE season = $1)
		ON CONFLICT (season) DO UPDATE SET records_from_games = EXCLUDED.records_from_games`, season, *b.On)
	if err != nil {
		return fail(c, err)
	}
	if n == 0 {
		return fail(c, fiber.NewError(404, fmt.Sprintf("Season %d has no teams", season)))
	}
	return c.JSON(fiber.Map{"success": true, "season": season, "records_from_games": *b.On})
}
