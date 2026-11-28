package handlers

import (
	"strings"
	"testing"
	"time"
)

var now = time.Date(2026, 11, 28, 15, 0, 0, 0, time.UTC)

func TestNormDateTime(t *testing.T) {
	for in, want := range map[string]string{"2026-11-29": "2026-11-29", "11/29": "2026-11-29", "1/3": "2027-01-03",
		"6/1": "2026-06-01", "11/29/25": "2025-11-29", "3/7/2027": "2027-03-07"} {
		if got, err := normDate(in, now); err != nil || *got != want {
			t.Errorf("date %q = %v %v, want %s", in, got, err, want)
		}
	}
	for _, bad := range []string{"2/30", "13/1", "tomorrow", "2026-02-29"} {
		if _, err := normDate(bad, now); err == nil {
			t.Errorf("date %q accepted", bad)
		}
	}
	for in, want := range map[string]string{"7pm": "19:00", "7:30 PM": "19:30", "7.30pm": "19:30", "19:30": "19:30",
		"10am": "10:00", "12pm": "12:00", "12am": "00:00", "8": "20:00", "8:15": "20:15", "p.m. 7": ""} {
		got, err := normTime(in, true)
		if want == "" {
			if err == nil {
				t.Errorf("time %q accepted as %v", in, *got)
			}
			continue
		}
		if err != nil || *got != want {
			t.Errorf("time %q = %v %v, want %s", in, got, err, want)
		}
	}
	for _, bad := range []string{"25:00", "13pm", "7:61", "0pm"} {
		if _, err := normTime(bad, true); err == nil {
			t.Errorf("time %q accepted", bad)
		}
	}
	// blank is always fine: date/time/location are optional
	if d, err := normDate("  ", now); d != nil || err != nil {
		t.Error("blank date should be nil")
	}
	// forms send 24h <input type=time> values: no pm guess
	if got, _ := normTime("10:30", false); *got != "10:30" {
		t.Errorf("form time 10:30 became %s", *got)
	}
	if tm, err := normTime("TBD", true); tm != nil || err != nil {
		t.Error("TBD time should be nil")
	}
	if l, err := normLocation(""); l != nil || err != nil {
		t.Error("blank location should be nil")
	}
}

var s5 = []seasonTeam{{1, "Rhinos", "Volo"}, {2, "DTF", "Volo"}, {3, "Deep Balls", "Volo"}, {4, "Deep Dish", "Volo"}, {5, "Mean Girls", "Volo"}}

func TestMatchTeam(t *testing.T) {
	for in, want := range map[string]string{"rhinos": "Rhinos", " d.t.f ": "DTF", "MEAN GIRLS": "Mean Girls", "balls": "Deep Balls", "girls": "Mean Girls"} {
		if got, err := matchTeam(in, s5); err != nil || got.Name != want {
			t.Errorf("%q = %v %v, want %s", in, got.Name, err, want)
		}
	}
	if _, err := matchTeam("deep", s5); err == nil || !strings.Contains(err.Error(), "Deep Balls or Deep Dish") {
		t.Errorf("ambiguous: %v", err)
	}
	if _, err := matchTeam("Torinos", s5); err == nil || !strings.Contains(err.Error(), "teams: Rhinos, DTF") {
		t.Errorf("unknown: %v", err)
	}
}

func TestPlanImport(t *testing.T) {
	text := strings.Join([]string{
		"# week, team, score, team, score, date, time, field",
		"1, Rhinos, 14, DTF, 42",                                          // existing played game -> skip
		"1, Mean Girls, 21, Deep Balls, 14, 11/22, 7pm, Pier 40, Field 2", // new result, location with a comma
		"2\tDTF\t\tMean Girls\t",                                          // tab separated, no scores -> scheduled
		"W3, Deep Dish, , Rhinos, , 12/6 8:30pm",                          // date+time in one field
		"3, Rhinos, 30, Deep Dish, 28",                                    // scores for the scheduled game above? no: same game as previous line
		"2, Rhinos, 35, Deep Balls, 20",                                   // existing unplayed game (stored reversed) -> update
		"4, Rhinos, 10, Rhinos, 3",                                        // error: itself
		"4, Rhinos, 10, Mean Girls",                                       // error: too few fields
		"4, Rhinos, 10, Mean Girls, ",                                     // error: one score
		"4, deep, 1, DTF, 2",                                              // error: ambiguous
		"",
	}, "\n")
	existing := []existingGame{{ID: 28, Week: 1, T1: 1, T2: 2, S1: 14, S2: 42, Played: true}, {ID: 40, Week: 2, T1: 3, T2: 1, Played: false}}
	plan := planImport(text, s5, existing, now)
	want := []string{"skip", "create", "create", "create", "error", "update", "error", "error", "error", "error"}
	if len(plan) != len(want) {
		t.Fatalf("got %d lines: %+v", len(plan), plan)
	}
	for i, l := range plan {
		if l.Status != want[i] {
			t.Errorf("line %d %q: %s (%s), want %s", l.Line, l.Raw, l.Status, l.Message, want[i])
		}
	}
	if p := plan[1]; *p.Location != "Pier 40, Field 2" || *p.GameDate != "2026-11-22" || *p.StartTime != "19:00" || *p.Score1 != 21 {
		t.Errorf("line 2 fields: %+v", p)
	}
	if p := plan[2]; p.Score1 != nil || p.GameDate != nil || p.Team1 != "DTF" || p.Message != "scheduled (not played yet)" {
		t.Errorf("scheduled line: %+v", p)
	}
	if p := plan[3]; *p.GameDate != "2026-12-06" || *p.StartTime != "20:30" || p.Week != 3 {
		t.Errorf("combined date/time: %+v", p)
	}
	if !strings.Contains(plan[0].Message, "14-42") || !strings.Contains(plan[4].Message, "line 5") {
		t.Errorf("messages: %q / %q", plan[0].Message, plan[4].Message)
	}
}

func TestPlanImportSameScheduleTwice(t *testing.T) {
	d, tm := "2026-12-06", "19:00"
	ex := []existingGame{{ID: 1, Week: 2, T1: 1, T2: 2, Date: &d, Time: &tm}}
	if p := planImport("2, Rhinos, , DTF, , 12/6, 7pm", s5, ex, now); p[0].Status != "skip" {
		t.Errorf("identical schedule line: %s %s", p[0].Status, p[0].Message)
	}
	if p := planImport("2, Rhinos, , DTF, , 12/6, 8pm", s5, ex, now); p[0].Status != "update" {
		t.Errorf("new time: %s", p[0].Status)
	}
	if p := planImport("2, Rhinos, , DTF, , 12/6", s5, ex, now); p[0].Status != "skip" { // blank time never clears
		t.Errorf("blank time: %s", p[0].Status)
	}
}
