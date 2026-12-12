package analyzer

import (
	"sort"
	"strings"
)

type groupDedupeResult struct {
	groups     []*CloneGroup
	suppressed map[*CodeFragment]struct{}
	// redundantGroupOf maps each member of a group dropped by
	// dropShiftedWindowGroups to that group's index, so that only pairs inside
	// a dropped group are removed from pair output.
	redundantGroupOf map[*CodeFragment]int
}

// dedupeStrictSubsetGroupMembers removes clone-group members whose source
// range is a strict subset of (or identical to) another member's range in the
// same file. Groups reduced to fewer than two members are dropped. It then
// drops whole groups that repeat another group with windows shifted by a line
// or two (see dropShiftedWindowGroups).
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
	result.groups, result.redundantGroupOf = dropShiftedWindowGroups(out)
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

// maxWindowShiftLines is how far (in lines, at either end) a member of one
// group may differ from its counterpart in another group for the two groups to
// count as the same duplication.
const maxWindowShiftLines = 2

// dropShiftedWindowGroups removes groups that restate another group's
// duplication with windows shifted by a line or two. Fragment extraction yields
// nested windows of the same code (e.g. a `with self.subTest(...)` block and
// its body), so the outer pair and the inner pair are both valid clones, share
// no fragment, and land in two separate groups describing one duplication.
//
// Two groups are the same duplication when they have the same clone type and
// member count, and their members pair up one-to-one in the same file with
// start and end lines each within maxWindowShiftLines. Groups are visited
// strongest first (similarity, then size, then position), and a group is
// dropped only in favour of one already kept, so the result does not depend on
// input order and never chains. The returned order matches the input order.
//
// The second result maps every member of a dropped group to that group's
// index; members that also belong to a kept group are left out.
func dropShiftedWindowGroups(groups []*CloneGroup) ([]*CloneGroup, map[*CodeFragment]int) {
	redundantGroupOf := make(map[*CodeFragment]int)
	if len(groups) < 2 {
		return groups, redundantGroupOf
	}
	order := make([]int, len(groups))
	for i := range order {
		order[i] = i
	}
	sort.SliceStable(order, func(x, y int) bool {
		return groupStronger(groups[order[x]], groups[order[y]])
	})

	dropped := make([]bool, len(groups))
	keptByBucket := make(map[string][]*CloneGroup)
	for _, i := range order {
		g := groups[i]
		bucket := shiftedWindowBucket(g)
		redundant := false
		for _, kept := range keptByBucket[bucket] {
			if sameDuplicationShifted(kept, g) {
				redundant = true
				break
			}
		}
		if redundant {
			dropped[i] = true
			continue
		}
		keptByBucket[bucket] = append(keptByBucket[bucket], g)
	}

	out := make([]*CloneGroup, 0, len(groups))
	kept := make(map[*CodeFragment]struct{})
	for i, g := range groups {
		if dropped[i] {
			continue
		}
		out = append(out, g)
		for _, f := range g.Fragments {
			kept[f] = struct{}{}
		}
	}
	if len(out) == len(groups) {
		return groups, redundantGroupOf
	}
	for i, g := range groups {
		if !dropped[i] {
			continue
		}
		for _, f := range g.Fragments {
			if _, ok := kept[f]; ok || f == nil {
				continue
			}
			redundantGroupOf[f] = i
		}
	}
	return out, redundantGroupOf
}

// groupStronger orders groups for dropShiftedWindowGroups: higher similarity
// first, then more members, then more total lines (for shifted windows, the
// wider one), then the group whose sorted members come first. Members are
// compared in sorted order because some grouping modes leave them unsorted.
func groupStronger(a, b *CloneGroup) bool {
	if !almostEqual(a.Similarity, b.Similarity) {
		return a.Similarity > b.Similarity
	}
	if len(a.Fragments) != len(b.Fragments) {
		return len(a.Fragments) > len(b.Fragments)
	}
	if sa, sb := groupLineSpan(a), groupLineSpan(b); sa != sb {
		return sa > sb
	}
	fa, fb := sortedFragments(a), sortedFragments(b)
	for k := range fa {
		if fragmentLess(fa[k], fb[k]) {
			return true
		}
		if fragmentLess(fb[k], fa[k]) {
			return false
		}
	}
	return false
}

func groupLineSpan(g *CloneGroup) int {
	total := 0
	for _, f := range g.Fragments {
		if f != nil && f.Location != nil {
			total += f.Location.EndLine - f.Location.StartLine + 1
		}
	}
	return total
}

func sortedFragments(g *CloneGroup) []*CodeFragment {
	out := append([]*CodeFragment(nil), g.Fragments...)
	sort.SliceStable(out, func(i, j int) bool { return fragmentLess(out[i], out[j]) })
	return out
}

// shiftedWindowBucket returns a key that groups which can be the same
// duplication must share: clone type and the sorted list of member files.
func shiftedWindowBucket(g *CloneGroup) string {
	files := make([]string, 0, len(g.Fragments))
	for _, f := range g.Fragments {
		if f == nil || f.Location == nil {
			files = append(files, "")
			continue
		}
		files = append(files, f.Location.FilePath)
	}
	sort.Strings(files)
	return g.CloneType.String() + "\x00" + strings.Join(files, "\x00")
}

// sameDuplicationShifted reports whether a and b have the same clone type and
// member count and their members can be paired one-to-one so that each pair is
// in the same file with start and end lines within maxWindowShiftLines. The
// pairing uses augmenting-path bipartite matching so a greedy choice cannot
// hide a valid one.
func sameDuplicationShifted(a, b *CloneGroup) bool {
	if a == nil || b == nil || a.CloneType != b.CloneType ||
		len(a.Fragments) == 0 || len(a.Fragments) != len(b.Fragments) {
		return false
	}
	candidates := make([][]int, len(b.Fragments))
	for k, fb := range b.Fragments {
		if fb == nil || fb.Location == nil {
			return false
		}
		for m, fa := range a.Fragments {
			if fa != nil && fa.Location != nil && windowsShifted(fa.Location, fb.Location) {
				candidates[k] = append(candidates[k], m)
			}
		}
		if len(candidates[k]) == 0 {
			return false
		}
	}
	owner := make([]int, len(a.Fragments))
	for m := range owner {
		owner[m] = -1
	}
	var assign func(k int, seen []bool) bool
	assign = func(k int, seen []bool) bool {
		for _, m := range candidates[k] {
			if seen[m] {
				continue
			}
			seen[m] = true
			if owner[m] == -1 || assign(owner[m], seen) {
				owner[m] = k
				return true
			}
		}
		return false
	}
	for k := range b.Fragments {
		if !assign(k, make([]bool, len(a.Fragments))) {
			return false
		}
	}
	return true
}

// windowsShifted reports whether two locations are in the same file and their
// start and end lines each differ by at most maxWindowShiftLines.
func windowsShifted(a, b *CodeLocation) bool {
	return a.FilePath == b.FilePath &&
		absInt(a.StartLine-b.StartLine) <= maxWindowShiftLines &&
		absInt(a.EndLine-b.EndLine) <= maxWindowShiftLines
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

// filterClonePairsInsideRedundantGroups removes pairs whose two fragments are
// members of the same group dropped by dropShiftedWindowGroups. Pairs that
// link such a fragment to anything else stay.
func filterClonePairsInsideRedundantGroups(pairs []*ClonePair, redundantGroupOf map[*CodeFragment]int) []*ClonePair {
	if len(pairs) == 0 || len(redundantGroupOf) == 0 {
		return pairs
	}
	out := make([]*ClonePair, 0, len(pairs))
	for _, pair := range pairs {
		if pair == nil {
			continue
		}
		g1, ok1 := redundantGroupOf[pair.Fragment1]
		g2, ok2 := redundantGroupOf[pair.Fragment2]
		if ok1 && ok2 && g1 == g2 {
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
