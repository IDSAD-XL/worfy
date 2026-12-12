package analyzer

import "sort"

type groupDedupeResult struct {
	groups     []*CloneGroup
	suppressed map[*CodeFragment]struct{}
	// droppedPairs holds pair keys (see pairKey) between members of whole
	// groups removed because another group subsumes them. Those pairs restate
	// a duplication already reported by the surviving group.
	droppedPairs map[string]struct{}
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
		groups:       groups,
		suppressed:   make(map[*CodeFragment]struct{}),
		droppedPairs: make(map[string]struct{}),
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
	out, dropped := dropSubsumedGroups(out)
	if len(dropped) > 0 {
		forEachMemberPairKey(dropped, func(key string) {
			result.droppedPairs[key] = struct{}{}
		})
		// Never filter a pair that a surviving group still reports.
		forEachMemberPairKey(out, func(key string) {
			delete(result.droppedPairs, key)
		})
	}
	if anyChanged || len(dropped) > 0 {
		sortCloneGroups(out)
	}
	result.groups = out
	return result
}

// dropSubsumedGroups removes whole groups that restate the duplication of
// another group at narrower window boundaries. Group B is subsumed by group A
// when every member of B is contained (same file, A's range covers B's range)
// in a distinct member of A, and both groups share the same CloneType. A typical source is a pair of sibling blocks
// detected both with and without their enclosing header line, e.g.
// {x.py:298-315, x.py:317-334} and {x.py:299-315, x.py:318-334}: the second
// group is the same finding reported twice. The maximal group is kept, in
// line with filterMaximalPerFile.
//
// The clone-type guard matters because callers filter groups by clone type
// after detection: hiding a Type-4 block group behind a Type-3 function group
// (or vice versa) would lose the finding entirely whenever the outer group's
// type is disabled. When two groups subsume each other (equal ranges), the
// earlier one is kept for deterministic output.
func dropSubsumedGroups(groups []*CloneGroup) ([]*CloneGroup, []*CloneGroup) {
	if len(groups) < 2 {
		return groups, nil
	}
	dropped := make([]bool, len(groups))
	anyDropped := false
	for j, inner := range groups {
		for i, outer := range groups {
			if i == j || dropped[i] {
				continue
			}
			if !groupSubsumes(outer, inner) {
				continue
			}
			if i > j && groupSubsumes(inner, outer) {
				// Equal-range groups: the earlier one (j) survives.
				continue
			}
			dropped[j] = true
			anyDropped = true
			break
		}
	}
	if !anyDropped {
		return groups, nil
	}
	kept := make([]*CloneGroup, 0, len(groups))
	var removed []*CloneGroup
	for i, g := range groups {
		if dropped[i] {
			removed = append(removed, g)
		} else {
			kept = append(kept, g)
		}
	}
	return kept, removed
}

func forEachMemberPairKey(groups []*CloneGroup, fn func(key string)) {
	for _, g := range groups {
		for i := 0; i < len(g.Fragments); i++ {
			for j := i + 1; j < len(g.Fragments); j++ {
				fn(pairKey(g.Fragments[i], g.Fragments[j]))
			}
		}
	}
}

// groupSubsumes reports whether outer has the same clone type as inner and
// every fragment of inner is covered by a distinct fragment of
// outer in the same file (a bipartite matching).
func groupSubsumes(outer, inner *CloneGroup) bool {
	if outer == nil || inner == nil || len(inner.Fragments) == 0 || len(inner.Fragments) > len(outer.Fragments) {
		return false
	}
	if outer.CloneType != inner.CloneType {
		return false
	}
	// Candidate covering members of outer for each member of inner.
	candidates := make([][]int, len(inner.Fragments))
	for bi, b := range inner.Fragments {
		if b == nil || b.Location == nil {
			return false
		}
		for ai, a := range outer.Fragments {
			if a == nil || a.Location == nil {
				continue
			}
			if rangeContains(a.Location, b.Location) {
				candidates[bi] = append(candidates[bi], ai)
			}
		}
		if len(candidates[bi]) == 0 {
			return false
		}
	}
	// Kuhn's augmenting-path matching; groups are small.
	matchOuter := make([]int, len(outer.Fragments))
	for i := range matchOuter {
		matchOuter[i] = -1
	}
	var augment func(bi int, seen []bool) bool
	augment = func(bi int, seen []bool) bool {
		for _, ai := range candidates[bi] {
			if seen[ai] {
				continue
			}
			seen[ai] = true
			if matchOuter[ai] < 0 || augment(matchOuter[ai], seen) {
				matchOuter[ai] = bi
				return true
			}
		}
		return false
	}
	for bi := range inner.Fragments {
		if !augment(bi, make([]bool, len(outer.Fragments))) {
			return false
		}
	}
	return true
}

// rangeContains reports whether outer contains inner (non-strictly) in the
// same file.
func rangeContains(outer, inner *CodeLocation) bool {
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

func filterClonePairsWithSuppressedMembers(pairs []*ClonePair, suppressed map[*CodeFragment]struct{}, droppedPairs map[string]struct{}) []*ClonePair {
	if len(pairs) == 0 || (len(suppressed) == 0 && len(droppedPairs) == 0) {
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
		if pair.Fragment1 != nil && pair.Fragment2 != nil {
			if _, ok := droppedPairs[pairKey(pair.Fragment1, pair.Fragment2)]; ok {
				continue
			}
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
