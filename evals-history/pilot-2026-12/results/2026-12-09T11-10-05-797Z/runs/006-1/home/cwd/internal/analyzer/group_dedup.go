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
	out, droppedGroups := dropSubsumedGroups(out)
	if len(droppedGroups) > 0 {
		anyChanged = true
		kept := make(map[*CodeFragment]struct{})
		for _, g := range out {
			for _, f := range g.Fragments {
				kept[f] = struct{}{}
			}
		}
		for _, g := range droppedGroups {
			for _, f := range g.Fragments {
				if _, ok := kept[f]; !ok {
					result.suppressed[f] = struct{}{}
				}
			}
		}
	}
	if anyChanged {
		sortCloneGroups(out)
	}
	result.groups = out
	return result
}

// nearDuplicateWindowMinCoverage is the minimum fraction of a covering
// member's lines that the covered member must span for two groups to count
// as the same duplication reported at slightly different window boundaries.
const nearDuplicateWindowMinCoverage = 0.8

// dropSubsumedGroups removes whole clone groups that report the same
// duplication as another group at slightly shifted window boundaries.
//
// Nested AST fragments can yield parallel pairs, e.g. the pair of
// `with subTest("lint"):` / `with subTest("fix"):` blocks (298-315, 317-334)
// and the pair of their bodies (299-315, 318-334). Pairs between the
// overlapping windows are rejected, so the two pairs end up in separate
// groups that describe the same duplication.
//
// Two groups are treated as near-duplicates when they have the same clone
// type and every member of one is covered by a distinct member of the other
// (same file, containing range) spanning nearly the same lines (see
// nearDuplicateWindowMinCoverage). Of such groups only the best one is kept:
// higher similarity first, so the survivor passes any similarity filter the
// dropped group would have passed; then the wider windows; then the earlier
// group.
func dropSubsumedGroups(groups []*CloneGroup) ([]*CloneGroup, []*CloneGroup) {
	if len(groups) < 2 {
		return groups, nil
	}
	dropped := make([]bool, len(groups))
	for i, g := range groups {
		for j, h := range groups {
			if i != j && groupSupersedes(h, j, g, i) {
				dropped[i] = true
				break
			}
		}
	}
	kept := make([]*CloneGroup, 0, len(groups))
	var removed []*CloneGroup
	for i, g := range groups {
		if dropped[i] {
			removed = append(removed, g)
			continue
		}
		kept = append(kept, g)
	}
	return kept, removed
}

// groupSupersedes reports whether group h (at index hi) is a near-duplicate
// of group g (at index gi) and should be kept in its place.
func groupSupersedes(h *CloneGroup, hi int, g *CloneGroup, gi int) bool {
	if h == nil || g == nil || h.CloneType != g.CloneType || len(h.Fragments) != len(g.Fragments) {
		return false
	}
	hCoversG := groupCoveredBy(g, h)
	gCoversH := groupCoveredBy(h, g)
	if !hCoversG && !gCoversH {
		return false
	}
	if h.Similarity != g.Similarity {
		return h.Similarity > g.Similarity
	}
	if hCoversG != gCoversH {
		return hCoversG
	}
	// Identical member ranges: keep the earlier group.
	return hi < gi
}

// groupCoveredBy reports whether every member of inner can be matched to a
// distinct member of outer whose same-file range contains it and spans
// nearly the same lines.
func groupCoveredBy(inner, outer *CloneGroup) bool {
	if len(inner.Fragments) == 0 || len(inner.Fragments) != len(outer.Fragments) {
		return false
	}
	// Cheap rejection before matching: every inner member needs a candidate.
	for _, in := range inner.Fragments {
		found := false
		for _, of := range outer.Fragments {
			if nearDuplicateWindow(of, in) {
				found = true
				break
			}
		}
		if !found {
			return false
		}
	}
	// Bipartite matching (augmenting paths); groups are small.
	matchOuter := make([]int, len(outer.Fragments))
	for k := range matchOuter {
		matchOuter[k] = -1
	}
	var try func(a int, seen []bool) bool
	try = func(a int, seen []bool) bool {
		for b, of := range outer.Fragments {
			if seen[b] || !nearDuplicateWindow(of, inner.Fragments[a]) {
				continue
			}
			seen[b] = true
			if matchOuter[b] < 0 || try(matchOuter[b], seen) {
				matchOuter[b] = a
				return true
			}
		}
		return false
	}
	for a := range inner.Fragments {
		if !try(a, make([]bool, len(outer.Fragments))) {
			return false
		}
	}
	return true
}

// nearDuplicateWindow reports whether inner lies within outer in the same file
// and spans at least nearDuplicateWindowMinCoverage of outer's lines.
func nearDuplicateWindow(outer, inner *CodeFragment) bool {
	if outer == nil || inner == nil || outer.Location == nil || inner.Location == nil {
		return false
	}
	o, in := outer.Location, inner.Location
	if o.FilePath != in.FilePath || o.StartLine > in.StartLine || o.EndLine < in.EndLine {
		return false
	}
	outerLines := o.EndLine - o.StartLine + 1
	innerLines := in.EndLine - in.StartLine + 1
	return float64(innerLines) >= nearDuplicateWindowMinCoverage*float64(outerLines)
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
