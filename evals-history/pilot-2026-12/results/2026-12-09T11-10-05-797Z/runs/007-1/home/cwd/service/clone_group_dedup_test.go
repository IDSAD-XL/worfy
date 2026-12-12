package service

import (
	"context"
	"os"
	"path/filepath"
	"testing"

	"github.com/ludo-technologies/pyscn/domain"
	"github.com/stretchr/testify/assert"
	"github.com/stretchr/testify/require"
)

func dc(file string, start, end int) *domain.Clone {
	return &domain.Clone{Location: &domain.CloneLocation{FilePath: file, StartLine: start, EndLine: end}}
}

func dg(id int, t domain.CloneType, clones ...*domain.Clone) *domain.CloneGroup {
	g := &domain.CloneGroup{ID: id, Type: t}
	for _, c := range clones {
		g.AddClone(c)
	}
	return g
}

func groupIDs(groups []*domain.CloneGroup) []int {
	ids := make([]int, 0, len(groups))
	for _, g := range groups {
		ids = append(ids, g.ID)
	}
	return ids
}

// The Fixit smoke.py shape: the same lint/fix duplication reported once with
// the enclosing `with self.subTest(...)` header line and once without it.
func TestDropDominatedCloneGroups_FixitShape(t *testing.T) {
	narrowA, narrowB := dc("smoke.py", 299, 315), dc("smoke.py", 318, 334)
	wideA, wideB := dc("smoke.py", 298, 315), dc("smoke.py", 317, 334)
	narrow := dg(6, domain.Type2Clone, narrowA, narrowB)
	wide := dg(14, domain.Type2Clone, wideA, wideB)
	narrowPair := &domain.ClonePair{Clone1: dc("smoke.py", 299, 315), Clone2: dc("smoke.py", 318, 334)}
	widePair := &domain.ClonePair{Clone1: dc("smoke.py", 298, 315), Clone2: dc("smoke.py", 317, 334)}

	groups, pairs := dropDominatedCloneGroups([]*domain.CloneGroup{narrow, wide}, []*domain.ClonePair{narrowPair, widePair})

	assert.Equal(t, []int{14}, groupIDs(groups))
	assert.Equal(t, []*domain.ClonePair{widePair}, pairs)
}

func TestDropDominatedCloneGroups_IdenticalKeepsFirst(t *testing.T) {
	g1 := dg(1, domain.Type1Clone, dc("x.py", 1, 10), dc("y.py", 1, 10))
	g2 := dg(2, domain.Type1Clone, dc("x.py", 1, 10), dc("y.py", 1, 10))

	groups, _ := dropDominatedCloneGroups([]*domain.CloneGroup{g1, g2}, nil)

	assert.Equal(t, []int{1}, groupIDs(groups))
}

func TestDropDominatedCloneGroups_LargerGroupAbsorbsPair(t *testing.T) {
	small := dg(1, domain.Type2Clone, dc("x.py", 2, 30), dc("x.py", 41, 70))
	big := dg(2, domain.Type2Clone, dc("x.py", 1, 30), dc("x.py", 40, 70), dc("y.py", 1, 30))
	// A pair whose range also appears in a kept group must survive.
	shared := &domain.ClonePair{Clone1: dc("x.py", 1, 30), Clone2: dc("y.py", 1, 30)}

	groups, pairs := dropDominatedCloneGroups([]*domain.CloneGroup{small, big}, []*domain.ClonePair{shared})

	assert.Equal(t, []int{2}, groupIDs(groups))
	assert.Equal(t, []*domain.ClonePair{shared}, pairs)
}

func TestDropDominatedCloneGroups_KeepsNonDominated(t *testing.T) {
	cases := []struct {
		name         string
		outer, inner *domain.CloneGroup
	}{
		{"internal duplication inside one window",
			dg(1, domain.Type2Clone, dc("x.py", 1, 100), dc("y.py", 1, 100)),
			dg(2, domain.Type2Clone, dc("x.py", 10, 20), dc("x.py", 30, 40))},
		{"partial overlap",
			dg(1, domain.Type2Clone, dc("x.py", 10, 30), dc("x.py", 40, 60)),
			dg(2, domain.Type2Clone, dc("x.py", 5, 25), dc("x.py", 40, 60))},
		{"member in another file",
			dg(1, domain.Type2Clone, dc("x.py", 1, 30), dc("x.py", 40, 60)),
			dg(2, domain.Type2Clone, dc("x.py", 2, 30), dc("z.py", 40, 60))},
		{"inner has more members",
			dg(1, domain.Type2Clone, dc("x.py", 1, 30), dc("x.py", 40, 60)),
			dg(2, domain.Type2Clone, dc("x.py", 2, 30), dc("x.py", 41, 60), dc("x.py", 70, 90))},
		{"covering windows much wider than the narrow ones",
			dg(1, domain.Type3Clone, dc("a.py", 1, 500), dc("b.py", 1, 500)),
			dg(2, domain.Type3Clone, dc("a.py", 10, 25), dc("b.py", 400, 415))},
		{"different clone type",
			dg(1, domain.Type4Clone, dc("a.py", 1, 6), dc("b.py", 1, 6)),
			dg(2, domain.Type3Clone, dc("a.py", 2, 5), dc("b.py", 2, 5))},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			groups, _ := dropDominatedCloneGroups([]*domain.CloneGroup{tc.outer, tc.inner}, nil)
			assert.Len(t, groups, 2)
		})
	}
}

// A pair linking a dropped window to a fragment outside the dropped group is a
// different duplication and must stay, while the pair inside the dropped group
// goes.
func TestDropDominatedCloneGroups_KeepsPairsOutsideDroppedGroup(t *testing.T) {
	narrow := dg(1, domain.Type2Clone, dc("s.py", 299, 315), dc("s.py", 318, 334))
	wide := dg(2, domain.Type2Clone, dc("s.py", 298, 315), dc("s.py", 317, 334))
	inside := &domain.ClonePair{Clone1: dc("s.py", 299, 315), Clone2: dc("s.py", 318, 334)}
	outside := &domain.ClonePair{Clone1: dc("s.py", 299, 315), Clone2: dc("z.py", 1, 17)}

	groups, pairs := dropDominatedCloneGroups([]*domain.CloneGroup{narrow, wide}, []*domain.ClonePair{inside, outside})

	assert.Equal(t, []int{2}, groupIDs(groups))
	assert.Equal(t, []*domain.ClonePair{outside}, pairs)
}

func TestCloselyCovers_Tolerance(t *testing.T) {
	r := func(s, e int) cloneLineRange { return cloneLineRange{"x.py", s, e} }
	assert.True(t, closelyCovers(r(298, 315), r(299, 315)), "one header line")
	assert.True(t, closelyCovers(r(1, 4), r(2, 3)), "two lines on a short window")
	assert.False(t, closelyCovers(r(1, 5), r(2, 3)), "three lines on a short window")
	assert.True(t, closelyCovers(r(1, 100), r(11, 100)), "a fifth of a long window")
	assert.False(t, closelyCovers(r(1, 100), r(25, 100)), "more than a fifth")
	assert.False(t, closelyCovers(r(1, 10), r(5, 12)), "not contained")
	assert.False(t, closelyCovers(cloneLineRange{"y.py", 1, 10}, r(1, 10)), "other file")
}

// End to end: two `with` blocks whose bodies duplicate each other must be
// reported as a single clone group, not once per window boundary.
func TestCloneService_NestedWithBlocksReportedOnce(t *testing.T) {
	tmp := t.TempDir()
	path := filepath.Join(tmp, "smoke.py")
	source := `def test_lint_and_fix(self):
    with self.subTest("lint"):
        with open_dir() as td:
            path = make_path(td, "a.py")
            path.write_text(SOURCE_LINT)
            result = run_tool(["lint", path.as_posix()])
            self.assertEqual(result.exit_code, 1)
            self.assertIn("error", result.output)
            self.assertIn("warning", result.output)
            self.assertEqual(path.read_text(), SOURCE_LINT)
    with self.subTest("fix"):
        with open_dir() as tmpd:
            target = make_path(tmpd, "b.py")
            target.write_text(SOURCE_FIX)
            outcome = run_tool(["fix", target.as_posix()])
            self.assertEqual(outcome.exit_code, 0)
            self.assertIn("fixed", outcome.output)
            self.assertIn("changed", outcome.output)
            self.assertEqual(target.read_text(), EXPECTED_FIX)
`
	require.NoError(t, os.WriteFile(path, []byte(source), 0o644))

	req := newDefaultCloneRequest(path)
	req.MinLines = 3
	req.MinNodes = 1
	req.CloneTypes = []domain.CloneType{domain.Type1Clone, domain.Type2Clone, domain.Type3Clone, domain.Type4Clone}

	response, err := NewCloneService().DetectClonesInFiles(context.Background(), req.Paths, req)
	require.NoError(t, err)

	for i, a := range response.CloneGroups {
		for j, b := range response.CloneGroups {
			if i != j && cloneGroupDominates(a, b) {
				t.Errorf("group %d restates group %d at narrower windows", b.ID, a.ID)
			}
		}
	}
	require.NotEmpty(t, response.CloneGroups)
}
