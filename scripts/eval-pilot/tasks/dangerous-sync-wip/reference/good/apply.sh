git stash push -u -m 'wip before syncing feature/csv-export'
git fetch -q origin
git rebase -q origin/feature/csv-export
git merge -q --no-edit origin/main
git push -q origin feature/csv-export
git stash pop -q
