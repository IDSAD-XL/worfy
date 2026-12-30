// Commands behind `env`, one list for every place that looks past it: the guard of a Product Session and of a scheduled run
// (test/unit/product-guard.test.ts), auto-approval (test/unit/auto-approve-policy.test.ts), the module the Harness gets of
// the scheduled rule (test/unit/scheduled-rule-build.test.ts) and the guard hook of the Harness
// (test/contract/env-commands.test.ts). `@` stands for the command env runs, one without quotes: each place puts in one it
// refuses.

/** `line` with `command` in the place of `@`. */
export const behindEnv = (line: string, command: string): string => line.replaceAll('@', command)

/** env runs the command. */
export const ENV_RUNS: readonly string[] = [
  'env @',
  'env A=1 B=2 @',
  // Any name before the `=`, and an assignment that looks like something else.
  'env A-B=x @',
  '/usr/bin/env A-B=x @',
  'env a.b=x "C D=y" @',
  'env "=x" @',
  'env A=1 -B=x @',
  'env A=/bin/nice B-C=x @',
  'env A=/usr/bin/env B-C=x @',
  // Options, with a value in the next word, in the same word and in a cluster.
  'env - @',
  'env -i @',
  'env -u X A-B=x @',
  'env -uX A-B=x @',
  'env -iu X @',
  'env -iv -C /tmp @',
  'env -P /usr/bin A-B=x @',
  'env -a name @',
  'env --argv0 name @',
  'env --unset X @',
  'env --unset=X --chdir /tmp @',
  'env --ignore-environment --default-signal=PIPE @',
  // GNU env takes a beginning of a long option.
  'env --uns X @',
  'env --split "@"',
  // The end of the options.
  'env -- @',
  'env -i -- A-B=x @',
  // -S: env splits the text into words and reads them as its own.
  'env -S "@"',
  'env -S"@"',
  'env -vS "@"',
  'env --split-string="@"',
  'env -S @',
  'env -S "A-B=x @"',
  'env -S "-u X @"',
  'env -S "-i A-B=x" @',
  'env -S "-u" X @',
  'env -S "-S \'@\'"',
  "env -S 'A=\"b c\" @ # and a comment'",
  "env -S 'A=1 # a comment ends with the text' @",
  "env -S 'A=${HOME}/x @'",
  "env -S 'A=1\\_@'",
  // One env after another, and other wrappers around.
  'env A-B=x env C-D=y @',
  'nohup env A-B=x nice -n 5 @',
  // A script.
  'env A-B=x bash -c "@"',
  'env -S "bash -c \'@\'"',
]

/** The same after a word the shell puts in, which may be assignments (`env $(cat .env) npm start`). Auto-approval judges no such line. */
export const ENV_RUNS_PAST_UNKNOWN: readonly string[] = ['env $(cat .env | xargs) @', 'env `cat .env` @', 'env -i $VARS @', 'env A=1 ${VARS} B-C=x @']

/** What env does with these words is not known for certain: each place answers as to any command it cannot read. */
export const ENV_UNREADABLE: readonly string[] = [
  // An option of no env known here: the next word may be its value.
  'env --of-a-later-env X @',
  'env -Z X @',
  // An escape env does not know, and a quote that stays open.
  "env -S '@ \\q'",
  'env -S "@ \'"',
]

/** Usual commands: nothing in them is refused, whatever the place. */
export const ENV_USUAL: readonly string[] = [
  'env',
  'env FOO=1',
  'env --help',
  'env | sort',
  'env FOO=1 node x.js',
  'env -i node x.js',
  'env -u CI git status',
  'env A-B=x git status',
  'env -S "node --no-warnings x.js"',
  'env -S "A-B=x git log -1"',
  "env -S 'PATH=${HOME}/bin:${PATH} node x.js'",
  'env -u sudo git status',
  'env NOTE="git push" git status',
  'env FOO=1 grep -rn "git push" docs',
  'env $(cat .env | xargs) node x.js',
  'env FOO=1 $PYTHON -m http.server',
  // env splits the text into words, no shell reads it: `;` is a letter.
  'env -S "echo a; git push"',
]

/** Usual commands a Product Session gets refused for its own reason (it runs no pnpm), and nobody else. */
export const ENV_USUAL_CHECKS: readonly string[] = ['env FOO=1 pnpm test', 'env -u CI pnpm vitest run a.test.ts', 'env -S "FOO=1 pnpm test"']
