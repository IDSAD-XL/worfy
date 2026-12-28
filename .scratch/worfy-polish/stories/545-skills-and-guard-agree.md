# Code story — worfy-polish 545: Skills и guard не противоречат друг другу

Kind: pr · Epic: worfy-polish · Ticket: 545 · PR: - · Language: ru

## 1. Что было не так

Skill велел команду, а worfy сам её не пропускал. Wave brief писался перенаправлением в папку, закрытую guard-ом. Аудит звал
`gh pr create` без push-а. Gate queue делала rebase, терял отметку `review` новый head, и merge получал отказ. Утренний PR ночи
получал отказ всегда. Замечания с backtick-ами shell выполнял как команды.

- Требование: [Что делаем](../issues/545-skills-and-guard-agree.md#что-делаем)

## 2. Кто пишет Wave brief

Code: `harness/skills/epic-wave/step-5-report.md:109-109` · key lines: 109

```bash
(cd <repo> && "${CLAUDE_PLUGIN_ROOT}/bin/wave-brief" <epic> --land <state file>… --save "<run folder>"); echo "EXIT=$?"   # a wave without a human
```

- Что делает: просит скрипт записать файл самому. Раньше в конце строки стояло `>"<run folder>/wave-brief.txt"`.
- Почему здесь: ticket называет этот файл и запрещает открывать папку `runs/`: в ней лежат отметки review.
- Без него: guard отвечает отказом, и Wave без человека кончается без brief-а.
- Требование: [Что делаем](../issues/545-skills-and-guard-agree.md#что-делаем)
- Риски и пробелы test-ов: test проводит через guard каждую команду шага 5, но не видит, послушает ли модель текст.

## 3. Куда он может писать

Code: `harness/bin/wave-brief:177-185` · key lines: 178, 184

```js
    const parent = real(path.dirname(folder))
    if (parent === null || parent !== real(runsDir)) refuse(2, wanted)
    try {
        fs.mkdirSync(folder)
    } catch (e) {
        if (e.code !== "EEXIST") refuse(1, e.message)
    }
    if (!fs.lstatSync(folder).isDirectory()) refuse(2, `${wanted}: it is a link or a file`)
    return path.join(folder, "wave-brief.txt")
```

- Что делает: берёт папку, только если она лежит прямо в `runs/<project>/` по настоящему пути и сама не symbolic link. Её имя, `<epic>-wave-<time>`, проверено строками выше.
- Почему здесь: ticket велит писать «только внутрь `runs/<project>/`» и оставить закрытыми отметки review.
- Без него: ключ `--save` стал бы способом записать файл в любую папку в обход guard-а.
- Требование: [Что делаем](../issues/545-skills-and-guard-agree.md#что-делаем)
- Риски и пробелы test-ов: между проверкой папки и записью её можно подменить; test этого не проверяет. На Windows не запускалось.

## 4. Отметка review после rebase

Code: `harness/bin/land:2594-2599` · key lines: 2595, 2597, 2598

```js
        if (v.state !== "OPEN") return say(1, `waits: the PR is ${v.state}`)
        if (v.headRefOid !== to) return say(1, `waits: the PR's head is ${short(v.headRefOid)}, not ${short(to)}`)
        const pr = { number: Number(args.n), head: from }
        sameChange(st, pr, to, "the new head needs a review of its own")
        reviewed(st, pr, to, statuses(st, to), true)
        return say(0, `review is success on ${to}`)
```

- Что делает: сверяет, что новый head сейчас и есть head PR-а, что изменение то же, и переносит `success` с прежнего head-а. Отметки нет, она красная или изменение другое — «waits» с причиной и exit 1. GitHub не принял отметку или git не получил head — exit 2.
- Почему здесь: `sameChange` и `reviewed` — прежнее правило прохода `land`. Ticket требует тот же diff и `success` на прежнем head.
- Без него: отметку на новый head пришлось бы ставить руками. Guard этого не разрешает.
- Требование: [Что делаем](../issues/545-skills-and-guard-agree.md#что-делаем)
- Риски и пробелы test-ов: изменения только внутри tickets root diff не показывает, поэтому такой PR всегда получает новое ревью. GitHub в test-ах заменён stand-in-ом.

## 5. Когда Gate queue её просит

Code: `harness/skills/gate-queue/SKILL.md:149-149` · key lines: 149

```bash
"${CLAUDE_PLUGIN_ROOT}/bin/land" --carry-review <N> --from <head> --to <new head> -C "<repo>"; echo "EXIT=$?"
```

- Что делает: стоит сразу после push-а, только при `workflow.ci` `pr`, и запускается для каждого PR. Если head не изменился, команда только говорит, есть ли на нём отметка. Текст под командой говорит, что делать при каждом exit code: 1 — новое ревью, 2 — повторить и перейти к следующему PR.
- Почему здесь: ticket называет этот skill и это место, после rebase.
- Без него: `land --check` отвечает «review is missing», и ни один перебазированный PR не вливается.
- Требование: [Что делаем](../issues/545-skills-and-guard-agree.md#что-делаем)
- Риски и пробелы test-ов: при `batch` отметка не нужна, и текст велит пропустить шаг; это условие читает модель.

## 6. Имя аудита за день

Code: `harness/skills/continuous-audit/SKILL.md:59-61` · key lines: 60

```bash
D=audit-$(date +%F); A=$D; n=2           # epic = branch = worktree; a repeat on the same day gets the suffix -2, -3, …
while git show-ref -q "refs/heads/$A" "refs/remotes/origin/$A" || [ -e "$T$A" ] || [ -e "../$A" ]; do A=$D-$n; n=$((n+1)); done
git worktree add "../$A" -b "$A" "$BASE" && cd "../$A"
```

- Что делает: берёт первое свободное имя. Занято — это ветка здесь или на origin, папка Epic-а или папка worktree.
- Почему здесь: ticket требует `-3` для третьего аудита. Ветка на origin учтена, потому что теперь аудит её отправляет.
- Без него: третий аудит дня снова брал `-2`, и `git worktree add` падал.
- Требование: [Что делаем](../issues/545-skills-and-guard-agree.md#что-делаем)
- Риски и пробелы test-ов: блок выполнен в bash и zsh на локальном репозитории; два аудита, начатые в одну секунду, не проверены.

## 7. Push до PR-а

Code: `harness/skills/continuous-audit/SKILL.md:215-216` · key lines: 216

```bash
MAIN=$("${CLAUDE_PLUGIN_ROOT}/bin/land" --main-branch) && git add "$T$A" && git commit -m "docs: audit $A — N tickets" \
  && git push -u origin "$A" && gh pr create --fill --base "$MAIN"; echo "EXIT=$?"   # gh pushes nothing itself; merge — by hand
```

- Что делает: отправляет ветку и только потом открывает PR.
- Почему здесь: ticket называет эту команду и это место.
- Без него: без терминала `gh` не может спросить, куда отправить ветку, и PR не открывается. Та же строка исправлена в `ship-ticket`, шаг 8.
- Требование: [Что делаем](../issues/545-skills-and-guard-agree.md#что-делаем)
- Риски и пробелы test-ов: test выполняет блок со stand-in-ом `gh` и проверяет, что ветка есть на bare origin; настоящий `gh` не запускался.

## 8. Кто вливает утренний PR

Code: `harness/skills/overnight-fix-loop/SKILL.md:350-354` · key lines: 352, 353

```text
- `pr` — **the human merges the PR on GitHub**: "Create a merge commit" (module commits stay separate; "Squash and
  merge" if one is needed), then "Delete branch". No agent merges it: the guard hook lets an agent's `gh pr merge` into
  the main branch through only with a `review` mark on the head, a mark belongs to a ticket, and the night has none. Do not
  run the command, and do not look for a way past the refusal. The report gives the PR's link and says this; the
  human writes "merged", and the session goes on with the production check.
```

- Что делает: при `workflow.ci` `pr` отдаёт merge человеку. Команда осталась только для `batch`.
- Почему здесь: ticket просит сказать, кто и как вливает. Guard ослаблять нельзя.
- Без него: человек говорит «yes», а команда получает отказ.
- Требование: [Что делаем](../issues/545-skills-and-guard-agree.md#что-делаем)
- Риски и пробелы test-ов: test видит отказ guard-а при `pr` и слова текста; саму ночь он не проходит.

## 9. Вердикт из файла

Code: `harness/skills/epic-wave/step-3-verification-gate.md:180-180` · key lines: 180

```bash
gh pr comment <N> --body-file <scratchpad>/gate-<N>.md; echo "EXIT=$?"
```

- Что делает: берёт текст вердикта из файла. Так же идут commit с вердиктом (`-F`), max-review и причины для `ticket block`.
- Почему здесь: ticket называет `epic-wave` и `max-review` и оба ключа.
- Без него: команда в backtick-ах из замечания выполняется, а в комментарий попадает её вывод.
- Требование: [Что делаем](../issues/545-skills-and-guard-agree.md#что-делаем)
- Риски и пробелы test-ов: test даёт замечание с backtick-ами и проверяет, что оно дошло буква в букву; `ticket block` при этом настоящий. Он берёт одну строку: тексты велят соединять замечания через `; ` и показывают exit code. Послушает ли модель, test не видит. `pr-fix` в ticket не входит и не менялся.

## 10. Что сознательно не меняли

- Guard и список protected areas: ни строки. Новые test-ы проверяют, что перенаправление, `tee`, `cp` и Write в папку запуска и в отметки по-прежнему получают отказ.
- Отметки `check/<name>` на новый head не переносятся.
- `~/.claude/profiles` в skill-е `qmd`: там это поиск прежнего места Profile.

## 11. Как проверено

- `skill-commands.test.sh` и `guard-skill-commands.test.sh` на прежних skill-ах: exit 1, 30 и 5 отказов; на новых: exit 0.
- 24 shell-файла Harness-а, которые трогает изменение, по одному: exit 0; после review ещё раз 21 из них.
- `guard-skill-commands.test.sh` проводит через guard каждую команду каждого skill-а: 256 команд из 51 файла.
- Свои mutant-ы: 15, из них 14 красные сразу. Один выжил: запись прямо в файл brief-а, мимо rename. Для него дописан test, теперь красный и он. После review ещё 11, все красные.
- Не запускались настоящий GitHub, Windows и платные evals.

## Проверить себя

### 1. Почему не открыли guard-ом одну папку запуска, а научили писать скрипт?
Ответ: рядом с папками запуска лежат отметки review Silent mode. Скрипт сам решает имя файла и берёт только папку Wave этого Epic-а, а любая другая команда туда по-прежнему получает отказ.
Строки: `harness/bin/wave-brief:177-185`

### 2. Что будет, если rebase изменил diff PR-а?
Ответ: `sameChange` прервёт перенос, `land` ответит «waits» и exit 1, а новый head получит своё ревью. Прежний `success` к нему не относится.
Строки: `harness/bin/land:2594-2599`

### 3. Почему утренний PR ночи не получает отметку `review` тем же способом?
Ответ: переносить нечего: отметка принадлежит Ticket-у, а у ночного PR-а его нет. Поэтому при `pr` его вливает человек.
Строки: `harness/skills/overnight-fix-loop/SKILL.md:350-354`
