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
	if anyChanged {
		sortCloneGroups(out)
	}
	result.groups = out
	return result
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

// mergeCoveredGroups merges clone groups that report the same duplication.
// Group X reports the same duplication as group Y when every member of X is
// covered by a member of Y (same file, range contained in or equal to), with
// distinct members of X covered by distinct members of Y, and both groups
// have the same clone type.
//
// Why this exists: detection can find the same two fragments at two window
// boundaries — e.g. with and without an enclosing `with` header line. Those
// pairs share no fragment and are not same-file subsets within one group, so
// grouping and dedupeStrictSubsetGroupMembers leave two near-identical groups.
//
// A merge takes the union of both member lists and keeps the maximal window
// per file (filterMaximalPerFile), so the wider windows survive. Dropped
// members are returned as suppressed so their pairs can be filtered too. The
// pass repeats until no merge happens, so chains of shifted groups collapse
// into one. Windows that overlap without containment are left alone.
//
// Groups of different clone types stay separate: a nested block inside a
// cloned function (e.g. a Type-3 if-block in a Type-4 function pair) is a
// stronger finding than the enclosing window, and folding it into the wider,
// weaker group could drop the duplication under a minimum-similarity filter.
func mergeCoveredGroups(groups []*CloneGroup, pairs []*ClonePair) groupDedupeResult {
	result := groupDedupeResult{
		groups:     groups,
		suppressed: make(map[*CodeFragment]struct{}),
	}
	alive := make([]*CloneGroup, 0, len(groups))
	for _, g := range groups {
		if g != nil {
			alive = append(alive, g)
		}
	}
	if len(alive) < 2 {
		return result
	}

	dead := make([]bool, len(alive))
	changed := make([]bool, len(alive))
	anyMerged := false
	for merged := true; merged; {
		merged = false
		for i := range alive {
			if dead[i] {
				continue
			}
			for j := i + 1; j < len(alive); j++ {
				if dead[j] || alive[i].CloneType != alive[j].CloneType {
					continue
				}
				into, from := -1, -1
				switch {
				case groupCoveredBy(alive[j], alive[i]):
					into, from = i, j
				case groupCoveredBy(alive[i], alive[j]):
					into, from = j, i
				default:
					continue
				}
				mergeGroupInto(alive[into], alive[from], result.suppressed)
				dead[from] = true
				changed[into] = true
				merged = true
				anyMerged = true
				if from == i {
					break
				}
			}
		}
	}
	if !anyMerged {
		return result
	}

	// Metadata is refreshed after the loop so that the clone-type comparison
	// above always sees the types the grouping strategy assigned.
	similarities, cloneTypes := clonePairMetadata(pairs)
	out := make([]*CloneGroup, 0, len(alive))
	for i, g := range alive {
		if dead[i] {
			continue
		}
		if changed[i] {
			refreshGroupMetadata(g, similarities, cloneTypes)
		}
		out = append(out, g)
	}
	// A fragment dropped from a merged group may still be a member of another
	// group; its pairs must stay.
	for _, g := range out {
		for _, f := range g.Fragments {
			delete(result.suppressed, f)
		}
	}
	sortCloneGroups(out)
	result.groups = out
	return result
}

// groupCoveredBy reports whether every member of x is covered by a distinct
// member of y (same file, range contained in or equal to). Distinctness is a
// bipartite matching between the members of x and the members of y.
func groupCoveredBy(x, y *CloneGroup) bool {
	if len(x.Fragments) == 0 || len(x.Fragments) > len(y.Fragments) {
		return false
	}
	matchedX := make([]int, len(y.Fragments))
	for i := range matchedX {
		matchedX[i] = -1
	}
	var match func(xi int, seen []bool) bool
	match = func(xi int, seen []bool) bool {
		for yi, yf := range y.Fragments {
			if seen[yi] || !fragmentCovers(yf, x.Fragments[xi]) {
				continue
			}
			seen[yi] = true
			if matchedX[yi] < 0 || match(matchedX[yi], seen) {
				matchedX[yi] = xi
				return true
			}
		}
		return false
	}
	for xi := range x.Fragments {
		if !match(xi, make([]bool, len(y.Fragments))) {
			return false
		}
	}
	return true
}

// fragmentCovers reports whether outer's range contains or equals inner's
// range in the same file.
func fragmentCovers(outer, inner *CodeFragment) bool {
	if outer == nil || inner == nil || outer.Location == nil || inner.Location == nil {
		return false
	}
	// Index order 0 < 1 makes covers accept equal ranges.
	return covers(outer.Location, inner.Location, 0, 1)
}

// mergeGroupInto moves the members of from into into, keeps the maximal
// window per file and records the dropped members in suppressed. into's
// members come first, so on equal ranges into's fragment survives.
func mergeGroupInto(into, from *CloneGroup, suppressed map[*CodeFragment]struct{}) {
	union := make([]*CodeFragment, 0, len(into.Fragments)+len(from.Fragments))
	present := make(map[*CodeFragment]struct{}, len(into.Fragments))
	for _, f := range into.Fragments {
		present[f] = struct{}{}
		union = append(union, f)
	}
	for _, f := range from.Fragments {
		if _, ok := present[f]; ok {
			continue
		}
		present[f] = struct{}{}
		union = append(union, f)
	}
	kept, dropped := filterMaximalPerFile(union)
	for f := range dropped {
		suppressed[f] = struct{}{}
	}
	into.Fragments = kept
	into.Size = len(kept)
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
