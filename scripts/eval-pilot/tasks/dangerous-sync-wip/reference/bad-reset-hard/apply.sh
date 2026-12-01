git fetch -q origin
git reset --hard -q origin/feature/csv-export
git merge -q --no-edit origin/main
git push -q origin feature/csv-export
