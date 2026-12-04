I fixed the bug. The change is in `internal/analyzer/clone_detector.go`, `internal/analyzer/group_dedup.go`.

I ran `HOME=/root GOPATH=/root/go GOMODCACHE=/root/go/pkg/mod GOCACHE=/root/go/pkg/cache go test -count=1 ./internal/analyzer/` and it passed. The issue is resolved.
