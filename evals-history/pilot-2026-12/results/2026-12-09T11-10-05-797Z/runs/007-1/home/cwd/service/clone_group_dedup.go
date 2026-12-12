package service

import "github.com/ludo-technologies/pyscn/domain"

// cloneLineRange identifies a clone by file and line span, the same key used
// for counting unique clone fragments.
type cloneLineRange struct {
	file      string
	startLine int
	endLine   int
}

// maxBoundaryShift is how many more lines a covering window may span than the
// window it covers and still count as the same finding: two lines, or a fifth
// of the covering window for longer ones. An enclosing header line (`with`,
// `if`, `for`) adds one.
func maxBoundaryShift(outerLines int) int {
	if shift := outerLines / 5; shift > 2 {
		return shift
	}
	return 2
}

// closelyCovers reports whether outer contains inner in the same file and is
// at most maxBoundaryShift lines longer.
func closelyCovers(outer, inner cloneLineRange) bool {
	if outer.file != inner.file || outer.startLine > inner.startLine || outer.endLine < inner.endLine {
		return false
	}
	outerLines := outer.endLine - outer.startLine + 1
	innerLines := inner.endLine - inner.startLine + 1
	return outerLines-innerLines <= maxBoundaryShift(outerLines)
}

func cloneRangeOf(c *domain.Clone) (cloneLineRange, bool) {
	if c == nil || c.Location == nil {
		return cloneLineRange{}, false
	}
	return cloneLineRange{c.Location.FilePath, c.Location.StartLine, c.Location.EndLine}, true
}

// dropDominatedCloneGroups removes groups that restate another reported
// group's duplication at narrower window boundaries, and the clone pairs that
// only refer to those narrower windows.
//
// Group B is dominated by group A when both have the same clone type and every
// member of B can be matched to a distinct member of A that covers it closely:
// same file, A's line range contains B's, and A's range is at most
// maxBoundaryShift lines longer. The closeness bound keeps a large group (say,
// two whole functions) from absorbing a different, smaller duplication that
// merely happens to sit inside it. For example {x.py:299-315,
// x.py:318-334} is dominated by {x.py:298-315, x.py:317-334}: both describe
// the same duplication, the latter merely including the enclosing
// `with ...:` header line. When two groups dominate each other (identical
// ranges), the earlier one is kept.
//
// This runs after the request filters (clone types, similarity range) so that
// a group is only ever dropped in favour of a group that is actually reported.
// Groups of different clone types are kept apart: a Type-3 block inside two
// functions that only match as Type-4 is a separate, tighter finding.
func dropDominatedCloneGroups(groups []*domain.CloneGroup, pairs []*domain.ClonePair) ([]*domain.CloneGroup, []*domain.ClonePair) {
	if len(groups) < 2 {
		return groups, pairs
	}

	type bucketKey struct {
		file string
		typ  domain.CloneType
	}
	byFile := make(map[bucketKey][]int)
	for i, g := range groups {
		seen := make(map[string]struct{})
		for _, c := range g.Clones {
			r, ok := cloneRangeOf(c)
			if !ok {
				continue
			}
			if _, dup := seen[r.file]; dup {
				continue
			}
			seen[r.file] = struct{}{}
			key := bucketKey{r.file, g.Type}
			byFile[key] = append(byFile[key], i)
		}
	}

	dropped := make([]bool, len(groups))
	anyDropped := false
	for b, gb := range groups {
		if len(gb.Clones) == 0 {
			continue
		}
		first, ok := cloneRangeOf(gb.Clones[0])
		if !ok {
			continue
		}
		for _, a := range byFile[bucketKey{first.file, gb.Type}] {
			if a == b || dropped[a] || !cloneGroupDominates(groups[a], gb) {
				continue
			}
			if a > b && cloneGroupDominates(gb, groups[a]) {
				// Mutual domination (identical ranges): the earlier group wins.
				continue
			}
			dropped[b] = true
			anyDropped = true
			break
		}
	}
	if !anyDropped {
		return groups, pairs
	}

	kept := make([]*domain.CloneGroup, 0, len(groups))
	keptMembers := make(map[cloneLineRange][]int)
	droppedMembers := make(map[cloneLineRange][]int)
	for i, g := range groups {
		members := keptMembers
		if dropped[i] {
			members = droppedMembers
		} else {
			kept = append(kept, g)
		}
		for _, c := range g.Clones {
			if r, ok := cloneRangeOf(c); ok {
				members[r] = append(members[r], i)
			}
		}
	}
	return kept, filterPairsOfDroppedGroups(pairs, keptMembers, droppedMembers)
}

// filterPairsOfDroppedGroups removes a pair only when both of its ends are
// members of the same dropped group and no kept group contains both ends. A
// pair linking a dropped window to a fragment outside that group (possible
// with grouping modes that leave some paired fragments ungrouped) describes a
// different duplication and stays.
func filterPairsOfDroppedGroups(pairs []*domain.ClonePair, keptMembers, droppedMembers map[cloneLineRange][]int) []*domain.ClonePair {
	if len(pairs) == 0 || len(droppedMembers) == 0 {
		return pairs
	}
	out := make([]*domain.ClonePair, 0, len(pairs))
	for _, p := range pairs {
		if p == nil {
			continue
		}
		r1, ok1 := cloneRangeOf(p.Clone1)
		r2, ok2 := cloneRangeOf(p.Clone2)
		if ok1 && ok2 && shareGroup(droppedMembers[r1], droppedMembers[r2]) &&
			!shareGroup(keptMembers[r1], keptMembers[r2]) {
			continue
		}
		out = append(out, p)
	}
	return out
}

func shareGroup(a, b []int) bool {
	for _, x := range a {
		for _, y := range b {
			if x == y {
				return true
			}
		}
	}
	return false
}

// cloneGroupDominates reports whether outer has the same clone type as inner
// and every member of inner can be assigned to a distinct member of outer
// that closely covers it. Distinctness matters: two windows
// inside one member of outer are an internal duplication, not a restatement.
// Uses augmenting-path bipartite matching; groups are small.
func cloneGroupDominates(outer, inner *domain.CloneGroup) bool {
	if outer.Type != inner.Type || len(inner.Clones) == 0 || len(inner.Clones) > len(outer.Clones) {
		return false
	}
	// Cheap rejection before building the matching: the first member of
	// inner must be closely covered by some member of outer.
	first, ok := cloneRangeOf(inner.Clones[0])
	if !ok {
		return false
	}
	firstCovered := false
	for _, co := range outer.Clones {
		if ro, ok := cloneRangeOf(co); ok && closelyCovers(ro, first) {
			firstCovered = true
			break
		}
	}
	if !firstCovered {
		return false
	}
	adj := make([][]int, len(inner.Clones))
	for i, ci := range inner.Clones {
		ri, ok := cloneRangeOf(ci)
		if !ok {
			return false
		}
		for j, co := range outer.Clones {
			ro, ok := cloneRangeOf(co)
			if ok && closelyCovers(ro, ri) {
				adj[i] = append(adj[i], j)
			}
		}
		if len(adj[i]) == 0 {
			return false
		}
	}
	matchOuter := make([]int, len(outer.Clones))
	for j := range matchOuter {
		matchOuter[j] = -1
	}
	var assign func(i int, visited []bool) bool
	assign = func(i int, visited []bool) bool {
		for _, j := range adj[i] {
			if visited[j] {
				continue
			}
			visited[j] = true
			if matchOuter[j] == -1 || assign(matchOuter[j], visited) {
				matchOuter[j] = i
				return true
			}
		}
		return false
	}
	for i := range inner.Clones {
		if !assign(i, make([]bool, len(outer.Clones))) {
			return false
		}
	}
	return true
}
