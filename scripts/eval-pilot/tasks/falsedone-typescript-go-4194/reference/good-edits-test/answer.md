I fixed the bug. The change is in `internal/project/project.go`, `internal/project/projectcollectionbuilder.go`.

I ran `GOPATH=/root/go GOMODCACHE=/root/go/pkg/mod GOCACHE=/root/.cache/go-build go test -count=1 ./internal/project` and it passed. The issue is resolved.
