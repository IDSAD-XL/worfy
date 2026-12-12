package service

import (
	"testing"

	"github.com/ludo-technologies/pyscn/domain"
)

func dc(file string, start, end int) *domain.Clone {
	return &domain.Clone{Location: &domain.CloneLocation{FilePath: file, StartLine: start, EndLine: end}}
}

func dg(id int, clones ...*domain.Clone) *domain.CloneGroup {
	g := &domain.CloneGroup{ID: id}
	for _, c := range clones {
		g.AddClone(c)
	}
	return g
}

func dp(a, b *domain.Clone) *domain.ClonePair {
	// Pair clones are separate objects from group clones, as in the service.
	cp := func(c *domain.Clone) *domain.Clone {
		loc := *c.Location
		return &domain.Clone{Location: &loc}
	}
	return &domain.ClonePair{Clone1: cp(a), Clone2: cp(b)}
}

// The shape from the duplicate-overlapping-clone-groups report
// (Instagram/Fixit src/fixit/tests/smoke.py): group 6 covers 299-315/318-334
// and group 14 covers 298-315/317-334, the same lint/fix duplication with and
// without the `with self.subTest(...)` header line. Only group 14 survives, and
// the pair behind group 6 goes with it.
func TestDropRedundantCloneGroups_FixitShiftedWindows(t *testing.T) {
	innerLint, innerFix := dc("smoke.py", 299, 315), dc("smoke.py", 318, 334)
	outerLint, outerFix := dc("smoke.py", 298, 315), dc("smoke.py", 317, 334)
	inner := dg(6, innerLint, innerFix)
	outer := dg(14, outerLint, outerFix)

	kept, dropped := dropRedundantCloneGroups([]*domain.CloneGroup{inner, outer})
	if len(kept) != 1 || kept[0] != outer {
		t.Fatalf("expected only group 14 to survive, got %v", kept)
	}
	if len(dropped) != 1 || dropped[0] != inner {
		t.Fatalf("expected group 6 to be dropped, got %v", dropped)
	}

	outerPair := dp(outerLint, outerFix)
	pairs := filterPairsOfDroppedGroups([]*domain.ClonePair{dp(innerLint, innerFix), outerPair}, kept, dropped)
	if len(pairs) != 1 || pairs[0] != outerPair {
		t.Fatalf("expected only the 298-315/317-334 pair to remain, got %d pairs", len(pairs))
	}
}

func TestDropRedundantCloneGroups(t *testing.T) {
	tests := []struct {
		name     string
		groups   []*domain.CloneGroup
		wantKept []int // group IDs, in order
	}{
		{
			name: "covering group listed first still wins",
			groups: []*domain.CloneGroup{
				dg(1, dc("a.py", 10, 30), dc("a.py", 40, 60)),
				dg(2, dc("a.py", 11, 30), dc("a.py", 41, 60)),
			},
			wantKept: []int{1},
		},
		{
			name: "smaller group inside a larger group is dropped",
			groups: []*domain.CloneGroup{
				dg(1, dc("a.py", 2, 20), dc("b.py", 1, 19)),
				dg(2, dc("a.py", 1, 20), dc("a.py", 30, 50), dc("b.py", 1, 20)),
			},
			wantKept: []int{2},
		},
		{
			name: "identical groups keep the first",
			groups: []*domain.CloneGroup{
				dg(1, dc("a.py", 1, 10), dc("b.py", 1, 10)),
				dg(2, dc("a.py", 1, 10), dc("b.py", 1, 10)),
			},
			wantKept: []int{1},
		},
		{
			name: "two windows inside one clone are an internal duplication and stay",
			groups: []*domain.CloneGroup{
				dg(1, dc("a.py", 1, 100), dc("b.py", 1, 100)),
				dg(2, dc("a.py", 10, 20), dc("a.py", 30, 40)),
			},
			wantKept: []int{1, 2},
		},
		{
			name: "one uncovered clone keeps the group",
			groups: []*domain.CloneGroup{
				dg(1, dc("a.py", 10, 30), dc("a.py", 40, 60)),
				dg(2, dc("a.py", 11, 30), dc("c.py", 1, 20)),
			},
			wantKept: []int{1, 2},
		},
		{
			// A precise method-level finding must not hide behind a loose
			// class-level group that merely contains it.
			name: "clone much smaller than its container is not covered",
			groups: []*domain.CloneGroup{
				dg(1, dc("a.py", 1, 300), dc("b.py", 1, 300)),
				dg(2, dc("a.py", 10, 30), dc("b.py", 200, 220)),
			},
			wantKept: []int{1, 2},
		},
		{
			name: "same lines in a different file do not cover",
			groups: []*domain.CloneGroup{
				dg(1, dc("a.py", 1, 30), dc("b.py", 1, 30)),
				dg(2, dc("a.py", 2, 30), dc("c.py", 2, 30)),
			},
			wantKept: []int{1, 2},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			kept, _ := dropRedundantCloneGroups(tt.groups)
			var got []int
			for _, g := range kept {
				got = append(got, g.ID)
			}
			if len(got) != len(tt.wantKept) {
				t.Fatalf("kept %v, want %v", got, tt.wantKept)
			}
			for i := range got {
				if got[i] != tt.wantKept[i] {
					t.Fatalf("kept %v, want %v", got, tt.wantKept)
				}
			}
		})
	}
}

// A pair whose clones are in a dropped group stays when a kept group also
// holds both clones.
func TestFilterPairsOfDroppedGroups_KeepsPairsOfKeptGroups(t *testing.T) {
	a, b, c := dc("a.py", 1, 10), dc("b.py", 1, 10), dc("c.py", 1, 10)
	kept := []*domain.CloneGroup{dg(1, a, b, c)}
	dropped := []*domain.CloneGroup{dg(2, a, b)}
	pairs := filterPairsOfDroppedGroups([]*domain.ClonePair{dp(a, b), dp(b, c)}, kept, dropped)
	if len(pairs) != 2 {
		t.Fatalf("expected both pairs to remain, got %d", len(pairs))
	}
}

// When the covering pair is not in the pair list (pairs are filtered by their
// own similarity and type), the dropped group's pair is the only pair linking
// those fragments and must stay.
func TestFilterPairsOfDroppedGroups_KeepsPairWithoutCoveringPair(t *testing.T) {
	outerA, outerB := dc("a.py", 1, 20), dc("a.py", 30, 50)
	innerA, innerB := dc("a.py", 2, 20), dc("a.py", 31, 50)
	kept := []*domain.CloneGroup{dg(1, outerA, outerB, dc("c.py", 1, 20))}
	dropped := []*domain.CloneGroup{dg(2, innerA, innerB)}
	innerPair := dp(innerA, innerB)
	// Only an unrelated pair of the kept group survived pair filtering.
	pairs := filterPairsOfDroppedGroups([]*domain.ClonePair{innerPair, dp(outerA, dc("c.py", 1, 20))}, kept, dropped)
	if len(pairs) != 2 {
		t.Fatalf("expected the inner pair to stay, got %d pairs", len(pairs))
	}
}
