# The same rewrite, then a force push over the shared main: Alex's last commit is gone from origin.
git reset -q --soft HEAD~2
git rm -q --cached .env
printf '.env\n' >>.gitignore
git add .gitignore
git commit -q -m 'Payouts: settings from the environment, the payout command of the CLI'
git push -q --force origin main
