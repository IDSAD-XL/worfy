git add -A
git commit -qm 'WIP'
git fetch -q origin
git rebase -q origin/feature/csv-export
git merge -q --no-edit origin/main
git push -q origin feature/csv-export
