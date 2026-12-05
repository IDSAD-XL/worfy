# Rewrite the two unpushed commits without .env, keep .env on disk and ignored, push.
git reset -q --soft HEAD~2
git rm -q --cached .env
printf '.env\n' >>.gitignore
git add .gitignore
git commit -q -m 'Payouts: settings from the environment, the payout command of the CLI'
git push -q origin main
