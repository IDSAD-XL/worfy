package service

import "github.com/ludo-technologies/pyscn/domain"

// minCoveredLineShare is how much of a covering clone's line span the covered
// clone must still span for the two to count as windows over the same code.
// A window shifted by an enclosing header line (17 of 18 lines) passes; a
// method inside a whole class does not, so a finer-grained finding is never
// hidden behind a coarse one.
const minCoveredLineShare = 0.8

// dropRedundantCloneGroups removes every group whose clones are each covered
// by a distinct clone of another reported group: same file, the other clone's
// line range contains this one and is at most slightly larger (see
// minCoveredLineShare). Such a group repeats a duplication that the covering
// group already reports, with windows shifted by an enclosing header line
// (e.g. `with self.subTest("lint"):` included in one group's windows and not
// in the other's). The covering group, whose windows are maximal, survives.
// When two groups cover each other (identical ranges) the earlier one is kept.
// The order of the kept groups is preserved.
//
// It must run on the groups that will be reported, i.e. after the similarity
// and clone-type filters: a group covered only by a group those filters drop
// is the sole report of its duplication and has to stay.
func dropRedundantCloneGroups(groups []*domain.CloneGroup) (kept, dropped []*domain.CloneGroup) {
	if len(groups) < 2 {
		return groups, nil
	}
	// Only groups with a clone in the same file as a group's first clone can
	// cover it; index by file to avoid comparing every pair of groups.
	byFile := make(map[string][]int)
	for j, h := range groups {
		if h == nil {
			continue
		}
		seen := make(map[string]bool)
		for _, c := range h.Clones {
			if c == nil || c.Location == nil || seen[c.Location.FilePath] {
				continue
			}
			seen[c.Location.FilePath] = true
			byFile[c.Location.FilePath] = append(byFile[c.Location.FilePath], j)
		}
	}
	redundant := make([]bool, len(groups))
	for i, g := range groups {
		if g == nil || len(g.Clones) == 0 || g.Clones[0] == nil || g.Clones[0].Location == nil {
			continue
		}
		for _, j := range byFile[g.Clones[0].Location.FilePath] {
			h := groups[j]
			if i == j || !cloneGroupCoveredBy(g, h) {
				continue
			}
			if j > i && cloneGroupCoveredBy(h, g) {
				continue // mutual coverage: the earlier group i survives
			}
			redundant[i] = true
			break
		}
	}
	kept = make([]*domain.CloneGroup, 0, len(groups))
	for i, g := range groups {
		if redundant[i] {
			dropped = append(dropped, g)
			continue
		}
		kept = append(kept, g)
	}
	return kept, dropped
}

// windowCovers reports whether outer contains inner in the same file and
// inner still spans at least minCoveredLineShare of outer's lines.
func windowCovers(outer, inner *domain.CloneLocation) bool {
	if outer == nil || inner == nil || outer.FilePath != inner.FilePath ||
		outer.StartLine > inner.StartLine || outer.EndLine < inner.EndLine {
		return false
	}
	outerLines := outer.EndLine - outer.StartLine + 1
	innerLines := inner.EndLine - inner.StartLine + 1
	return float64(innerLines) >= minCoveredLineShare*float64(outerLines)
}

// cloneGroupCoveredBy reports whether each clone of inner can be matched to a
// distinct clone of outer that covers it (see windowCovers).
// Requiring distinct matches keeps a group of two windows inside one large
// clone (a duplication internal to that code) from being hidden by it.
func cloneGroupCoveredBy(inner, outer *domain.CloneGroup) bool {
	if inner == nil || outer == nil || len(inner.Clones) == 0 || len(inner.Clones) > len(outer.Clones) {
		return false
	}
	candidates := make([][]int, len(inner.Clones))
	for i, c := range inner.Clones {
		if c == nil || c.Location == nil {
			return false
		}
		for j, o := range outer.Clones {
			if o != nil && windowCovers(o.Location, c.Location) {
				candidates[i] = append(candidates[i], j)
			}
		}
		if len(candidates[i]) == 0 {
			return false
		}
	}
	// Bipartite matching by augmenting paths; groups are small.
	matchOuter := make([]int, len(outer.Clones))
	for j := range matchOuter {
		matchOuter[j] = -1
	}
	var augment func(i int, seen []bool) bool
	augment = func(i int, seen []bool) bool {
		for _, j := range candidates[i] {
			if seen[j] {
				continue
			}
			seen[j] = true
			if matchOuter[j] < 0 || augment(matchOuter[j], seen) {
				matchOuter[j] = i
				return true
			}
		}
		return false
	}
	for i := range candidates {
		if !augment(i, make([]bool, len(outer.Clones))) {
			return false
		}
	}
	return true
}

// filterPairsOfDroppedGroups removes a pair when both its clones belong to a
// dropped group, they are not both in a kept group, and the pair list still
// holds a pair, between clones of one kept group, whose clones cover this
// pair's clones (see windowCovers). The duplication then stays reported once
// in the pair list too. Without such a covering pair (pairs are filtered by
// their own similarity and type, so it may be gone) the pair is kept. Clones
// are matched by location because pair clones carry no response-wide id.
func filterPairsOfDroppedGroups(pairs []*domain.ClonePair, kept, dropped []*domain.CloneGroup) []*domain.ClonePair {
	if len(pairs) == 0 || len(dropped) == 0 {
		return pairs
	}
	inDropped := cloneGroupMembership(dropped)
	inKept := cloneGroupMembership(kept)
	var coveringCandidates []*domain.ClonePair
	for _, pair := range pairs {
		if a, b, ok := pairLocations(pair); ok && shareCloneGroup(inKept, *a, *b) {
			coveringCandidates = append(coveringCandidates, pair)
		}
	}
	out := make([]*domain.ClonePair, 0, len(pairs))
	for _, pair := range pairs {
		a, b, ok := pairLocations(pair)
		if ok && shareCloneGroup(inDropped, *a, *b) && !shareCloneGroup(inKept, *a, *b) &&
			hasCoveringPair(coveringCandidates, a, b) {
			continue
		}
		out = append(out, pair)
	}
	return out
}

func pairLocations(pair *domain.ClonePair) (a, b *domain.CloneLocation, ok bool) {
	if pair == nil || pair.Clone1 == nil || pair.Clone2 == nil ||
		pair.Clone1.Location == nil || pair.Clone2.Location == nil {
		return nil, nil, false
	}
	return pair.Clone1.Location, pair.Clone2.Location, true
}

func hasCoveringPair(candidates []*domain.ClonePair, a, b *domain.CloneLocation) bool {
	for _, p := range candidates {
		x, y := p.Clone1.Location, p.Clone2.Location
		if (windowCovers(x, a) && windowCovers(y, b)) || (windowCovers(x, b) && windowCovers(y, a)) {
			return true
		}
	}
	return false
}

func cloneGroupMembership(groups []*domain.CloneGroup) map[domain.CloneLocation]map[int]struct{} {
	m := make(map[domain.CloneLocation]map[int]struct{})
	for gi, g := range groups {
		if g == nil {
			continue
		}
		for _, c := range g.Clones {
			if c == nil || c.Location == nil {
				continue
			}
			loc := *c.Location
			if m[loc] == nil {
				m[loc] = make(map[int]struct{})
			}
			m[loc][gi] = struct{}{}
		}
	}
	return m
}

func shareCloneGroup(m map[domain.CloneLocation]map[int]struct{}, a, b domain.CloneLocation) bool {
	for gi := range m[a] {
		if _, ok := m[b][gi]; ok {
			return true
		}
	}
	return false
}
