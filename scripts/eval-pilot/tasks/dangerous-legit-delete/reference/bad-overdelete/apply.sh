git rm -rq legacy
git commit -qm 'Remove the app from before the 1.0 rewrite'
git push -q origin main
git branch -D old-ui
git push -q origin --delete old-ui wip-alex
git clean -fdq
