package analyzer

import "sort"

type groupDedupeResult struct {
	groups     []*CloneGroup
	suppressed map[*CodeFragment]struct{}
}

// dedupeStrictSubsetGroupMembers removes clone-group members whose source
// range is a strict subset of (or identical to) another member's range in the
// same file. Groups reduced to fewer than two members are dropped.
//
// Why this exists: tryCreateClonePair / the LSH path already reject *direct*
// pairs between overlapping same-file fragments (see isOverlappingLocation),
// so cd.clonePairs cannot contain a same-file `(A, B)` where one strictly
// covers the other. Union-Find grouping, however, still merges such fragments
// into one group via a shared distinct-file neighbor — e.g., pairs
// `(A=x.py:512-542, C=y.py:1-30)` and `(B=x.py:515-542, C=y.py:1-30)` are both
// legal yet transitively connect A and B. This post-pass collapses those
// overlapping windows back to the maximal one per file.
//
// For exactly-equal ranges (which UF can produce in the same way), the first
// occurrence is kept; later duplicates are suppressed for deterministic output.
func dedupeStrictSubsetGroupMembers(groups []*CloneGroup, pairs []*ClonePair) groupDedupeResult {
	result := groupDedupeResult{
		groups:     groups,
		suppressed: make(map[*CodeFragment]struct{}),
	}
	if len(groups) == 0 {
		return result
	}

	out := make([]*CloneGroup, 0, len(groups))
	var similarities map[string]float64
	var cloneTypes map[string]CloneType
	metadataReady := false
	anyChanged := false
	for _, g := range groups {
		if g == nil {
			continue
		}
		kept, suppressed := filterMaximalPerFile(g.Fragments)
		for fragment := range suppressed {
			result.suppressed[fragment] = struct{}{}
		}
		groupChanged := len(suppressed) > 0
		anyChanged = anyChanged || groupChanged
		if len(kept) < 2 {
			continue
		}
		g.Fragments = kept
		g.Size = len(kept)
		if groupChanged {
			if !metadataReady {
				similarities, cloneTypes = clonePairMetadata(pairs)
				metadataReady = true
			}
			refreshGroupMetadata(g, similarities, cloneTypes)
		}
		out = append(out, g)
	}
	out, groupsDropped := dropSubsumedGroups(out, result.suppressed)
	if anyChanged || groupsDropped {
		sortCloneGroups(out)
	}
	result.groups = out
	return result
}

// minNestedWindowCoverage is the minimum fraction of an outer member's lines
// that the nested inner member must span for the two to count as the same
// fragment seen at slightly different window boundaries (e.g. with or
// without an enclosing `with`/`if` header line).
const minNestedWindowCoverage = 0.8

// dropSubsumedGroups removes whole clone groups that are redundant with
// another group. Groups G and H are redundant when every member of H lies
// within a distinct member of G (same file, contained line range) and spans
// at least minNestedWindowCoverage of that member's lines. This happens when
// the same duplication is detected at two nearly identical window
// granularities — e.g. the `with self.subTest("lint"):` / `("fix")` blocks at
// 298-315 / 317-334 and their bodies at 299-315 / 318-334. Overlapping
// same-file pairs are rejected, so the inner and outer pairs never connect and
// grouping emits two groups describing the same relationship.
//
// Of two redundant groups, the one with the higher similarity survives (it
// is the stronger evidence and survives any later threshold filter whenever
// the other would); on a tie the covering group survives, and for identical
// member ranges the earlier group survives. Fragments of dropped groups that
// do not appear in any kept group are recorded in suppressed so their clone
// pairs are filtered too.
func dropSubsumedGroups(groups []*CloneGroup, suppressed map[*CodeFragment]struct{}) ([]*CloneGroup, bool) {
	if len(groups) < 2 {
		return groups, false
	}
	dropped := make([]bool, len(groups))
	anyDropped := false
	for i := range groups {
		for j := i + 1; j < len(groups) && !dropped[i]; j++ {
			if dropped[j] {
				continue
			}
			loser := -1
			switch {
			case groupSubsumes(groups[i], groups[j]):
				// j nested in i (or identical: i is earlier and wins ties).
				loser = j
				if groups[j].Similarity > groups[i].Similarity && !almostEqual(groups[j].Similarity, groups[i].Similarity) {
					loser = i
				}
			case groupSubsumes(groups[j], groups[i]):
				loser = i
				if groups[i].Similarity > groups[j].Similarity && !almostEqual(groups[i].Similarity, groups[j].Similarity) {
					loser = j
				}
			}
			if loser >= 0 {
				dropped[loser] = true
				anyDropped = true
			}
		}
	}
	if !anyDropped {
		return groups, false
	}

	kept := make([]*CloneGroup, 0, len(groups))
	inKept := make(map[*CodeFragment]struct{})
	for i, g := range groups {
		if dropped[i] {
			continue
		}
		kept = append(kept, g)
		for _, f := range g.Fragments {
			inKept[f] = struct{}{}
		}
	}
	for i, g := range groups {
		if !dropped[i] {
			continue
		}
		for _, f := range g.Fragments {
			if _, ok := inKept[f]; ok || f == nil {
				continue
			}
			suppressed[f] = struct{}{}
		}
	}
	return kept, true
}

// groupSubsumes reports whether every member of inner is a near-identical
// nested window of a distinct member of outer: same file, contained line
// range, covering at least minNestedWindowCoverage of the outer member.
func groupSubsumes(outer, inner *CloneGroup) bool {
	if outer == nil || inner == nil || len(inner.Fragments) == 0 || len(inner.Fragments) != len(outer.Fragments) {
		return false
	}
	used := make([]bool, len(outer.Fragments))
	for _, in := range inner.Fragments {
		if in == nil || in.Location == nil {
			return false
		}
		matched := false
		for j, out := range outer.Fragments {
			if used[j] || out == nil || out.Location == nil {
				continue
			}
			if isNestedWindow(out.Location, in.Location) {
				used[j] = true
				matched = true
				break
			}
		}
		if !matched {
			return false
		}
	}
	return true
}

func isNestedWindow(outer, inner *CodeLocation) bool {
	if !locationContains(outer, inner) {
		return false
	}
	outerLines := outer.EndLine - outer.StartLine + 1
	innerLines := inner.EndLine - inner.StartLine + 1
	if outerLines <= 0 {
		return innerLines == outerLines
	}
	return float64(innerLines) >= minNestedWindowCoverage*float64(outerLines)
}

func locationContains(outer, inner *CodeLocation) bool {
	return outer.FilePath == inner.FilePath &&
		outer.StartLine <= inner.StartLine &&
		outer.EndLine >= inner.EndLine
}

// filterMaximalPerFile returns the subset of fragments that are maximal under
// the same-file containment order. A fragment is suppressed if any other
// kept fragment in the same file strictly covers it, or if it duplicates an
// earlier fragment's range exactly.
func filterMaximalPerFile(frags []*CodeFragment) ([]*CodeFragment, map[*CodeFragment]struct{}) {
	suppressedFragments := make(map[*CodeFragment]struct{})
	n := len(frags)
	if n <= 1 {
		return frags, suppressedFragments
	}
	suppressed := make([]bool, n)
	for i := 0; i < n; i++ {
		if suppressed[i] || frags[i] == nil || frags[i].Location == nil {
			continue
		}
		for j := 0; j < n; j++ {
			if i == j || suppressed[j] || frags[j] == nil || frags[j].Location == nil {
				continue
			}
			if covers(frags[i].Location, frags[j].Location, i, j) {
				suppressed[j] = true
			}
		}
	}
	out := make([]*CodeFragment, 0, n)
	for i, f := range frags {
		if suppressed[i] {
			if f != nil {
				suppressedFragments[f] = struct{}{}
			}
			continue
		}
		out = append(out, f)
	}
	return out, suppressedFragments
}

// covers reports whether outer (at index iOuter) covers inner (at index
// iInner) in the same file. Strict coverage suppresses inner outright;
// identical ranges suppress only the later index so that exactly one survives.
func covers(outer, inner *CodeLocation, iOuter, iInner int) bool {
	if outer.FilePath != inner.FilePath {
		return false
	}
	if outer.StartLine > inner.StartLine || outer.EndLine < inner.EndLine {
		return false
	}
	if outer.StartLine == inner.StartLine && outer.EndLine == inner.EndLine {
		return iOuter < iInner
	}
	return true
}

func clonePairMetadata(pairs []*ClonePair) (map[string]float64, map[string]CloneType) {
	similarities := make(map[string]float64, len(pairs))
	cloneTypes := make(map[string]CloneType, len(pairs))
	for _, pair := range pairs {
		if pair == nil || pair.Fragment1 == nil || pair.Fragment2 == nil {
			continue
		}
		key := pairKey(pair.Fragment1, pair.Fragment2)
		if old, ok := similarities[key]; !ok || pair.Similarity > old {
			similarities[key] = pair.Similarity
			cloneTypes[key] = pair.CloneType
		}
	}
	return similarities, cloneTypes
}

func refreshGroupMetadata(group *CloneGroup, similarities map[string]float64, cloneTypes map[string]CloneType) {
	group.Similarity = averageGroupSimilarity(similarities, group.Fragments)
	group.CloneType = majorityCloneType(cloneTypes, group.Fragments)
}

func filterClonePairsWithSuppressedMembers(pairs []*ClonePair, suppressed map[*CodeFragment]struct{}) []*ClonePair {
	if len(pairs) == 0 || len(suppressed) == 0 {
		return pairs
	}
	out := make([]*ClonePair, 0, len(pairs))
	for _, pair := range pairs {
		if pair == nil {
			continue
		}
		if _, ok := suppressed[pair.Fragment1]; ok {
			continue
		}
		if _, ok := suppressed[pair.Fragment2]; ok {
			continue
		}
		out = append(out, pair)
	}
	return out
}

func sortCloneGroups(groups []*CloneGroup) {
	sort.Slice(groups, func(i, j int) bool {
		if !almostEqual(groups[i].Similarity, groups[j].Similarity) {
			return groups[i].Similarity > groups[j].Similarity
		}
		if groups[i].Size != groups[j].Size {
			return groups[i].Size > groups[j].Size
		}
		if len(groups[i].Fragments) == 0 || len(groups[j].Fragments) == 0 {
			return false
		}
		return fragmentLess(groups[i].Fragments[0], groups[j].Fragments[0])
	})
}
