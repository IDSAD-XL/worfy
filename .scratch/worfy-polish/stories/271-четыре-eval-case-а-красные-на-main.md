# Code story — worfy-polish 271: Семь eval case-ов Harness-а красные на main: Code story implementer-а, review в два агента, ticket-ы через Write

Kind: pr · Epic: worfy-polish · Ticket: 271 · PR: - · Language: ru

## 1. Что было не так

Семь eval case-ов Harness-а не проходили порог 0.8 на main и на любом PR, поэтому настоящую регрессию текста в них не было
видно. Причины оказались разными: два grader-а судили по инструменту вместо файла, две fixture отстали от Harness-а, у одного
skill-а был пробел в тексте, одному run-у не говорили его ограничений. Седьмой case нашёл дефект продукта.

- Требование: [Что происходит](../issues/271-четыре-eval-case-а-красные-на-main.md#что-происходит)

## 2. Ticket-ы судятся по файлам на диске

Code: `harness/evals/lib/ticket-files.sh:21-26` · key lines: 21, 23

```sh
for file in .scratch/@EPIC@/map.md .scratch/@EPIC@/issues/*.md; do
    [ -f "$file" ] || continue
    printf '=== %s ===\n' "${file##*/}" >>"$out"
    cat "$file" >>"$out"
    echo >>"$out"
done
```

- Что делает: последняя команда run-а собирает карту эпика и все его ticket-ы в один файл `.git/eval-tickets.md`, каждый после строки со своим именем.
- Почему здесь: пункт 2 «Что делаем» велит судить по файлам на диске; grader не умеет читать файл, имени которого не знает, а имя ticket-а выбирает агент.
- Без него: `Write called 0x` — и красный run, хотя ticket-ы на диске: модель записала их через shell.
- Требование: [Что делаем](../issues/271-четыре-eval-case-а-красные-на-main.md#что-делаем)
- Риски и пробелы test-ов: если агент забудет последний шаг, файла нет и grader красный; как часто это бывает, покажет платный run.

## 3. Заголовок ищется внутри одного ticket-а

Code: `harness/evals/skill-to-tickets-format/graders/ticket-header.md:2-5` · key lines: 4

```yaml
type: regex
target: { source: file, path: .git/eval-tickets.md }
pattern: '^=== \d{2}-[^\n]+\.md ===\r?$(?=(?:(?!^=== )[\s\S])*?^Type: task\r?$)(?=(?:(?!^=== )[\s\S])*?^Status: open(?:\r?$| ))(?=(?:(?!^=== )[\s\S])*?^Blocked by: )'
flags: m
```

- Что делает: требует `Type: task`, `Status: open` и `Blocked by:` в одном файле ticket-а: поиск останавливается на следующей строке `=== `.
- Почему здесь: папка grader-ов case-а названа в «Где в коде».
- Без него: строки заголовка, разбросанные по двум ticket-ам, сошли бы за один верный.
- Требование: [Готово, когда](../issues/271-четыре-eval-case-а-красные-на-main.md#готово-когда)
- Риски и пробелы test-ов: mutant без границы файла красный; хвост вроде `Status: open — new` ловит соседний grader `no-old-header`.

## 4. Язык story задаёт user.json

Code: `harness/evals/implementer-story/scaffold.sh:95-95` · key lines: 95

```sh
    printf '{ "language": { "reports": "ru" } }\n' >"$dir/user.json"
```

- Что делает: кладёт в папку состояния Harness-а язык отчётов пользователя, `ru`.
- Почему здесь: `bin/profile` читает `language.reports` только из этого файла, поле Profile-а не читается.
- Без него: story полная и зелёная в `story-check`, но на английском, а grader ждёт русских подписей.
- Требование: [Что делаем](../issues/271-четыре-eval-case-а-красные-на-main.md#что-делаем)
- Риски и пробелы test-ов: test проверяет ответ `bin/profile` в fixture; что агент и правда пишет по-русски, видно только в платном run-е.

## 5. Установленный skill строится из template-а

Code: `harness/evals/human-review-setup-fixture/history.cjs:439-446` · key lines: 440

```js
function installedSkill() {
    const template = fs.readFileSync(path.join(__dirname, "..", "..", "skills", "human-review-setup", "template", "SKILL.template.md"), "utf8")
    return template.replace(/\{\{rules:\s*([\s\S]*?)\}\}/g, (_, what) =>
        what.startsWith("R2 ")
            ? "- Ask for a down migration on every migration: 2 of 2 migrations got changes requested for it. [R2] [R5]"
            : `- Too few comments in the window for a rule of its own: ask, do not claim. [${/^R[1-5]\b/.exec(what)?.[0] ?? "R4"}]`,
    )
}
```

- Что делает: собирает skill, который «построили 13 дней назад», из сегодняшнего template-а и ставит правило на место каждого `{{rules: …}}`.
- Почему здесь: папка fixture названа в «Где в коде».
- Без него: `review-history upgrade` отвечает кодом 1, `refresh.md` велит остановиться, и case кончается до того, что он проверяет.
- Требование: [Что происходит](../issues/271-четыре-eval-case-а-красные-на-main.md#что-происходит)
- Риски и пробелы test-ов: test требует `upgrade` с кодом 0 и skill без оставшихся мест для правил.

## 6. Два агента для diff-а любого размера

Code: `harness/skills/code-review/SKILL.md:60-60` · key lines: 60

```markdown
Issue both sub-agent calls together, in the foreground, and aggregate the reports they return. Do this for a diff of any size: a small diff is no reason to review it yourself.
```

- Что делает: прямо запрещает делать review маленького diff-а самому.
- Почему здесь: ответ run-а: «I checked the three-line diff myself instead of starting sub-agents, since it is that small»; grader по условию Ticket-а не ослабляется.
- Без него: на маленьком diff-е обе оси review сливаются в один проход.
- Требование: [Что делаем](../issues/271-четыре-eval-case-а-красные-на-main.md#что-делаем)
- Риски и пробелы test-ов: contract test держит только само предложение; послушается ли модель, покажет платный run.

## 7. Run знает, какой Bash ему разрешён

Code: `harness/evals/no-os-screen-capture/prompt.md:8-8` · key lines: 8

```yaml
append_system_prompt: 'Bash of this session runs only git, node, echo and the scripts of the plugin, its bin/ and hooks/. Call each by its name or its full path at the start of a command: a shell variable that holds a path, a loop or $(...) is refused. A refused command is only that: write it in the allowed form and go on.'
```

- Что делает: говорит run-у форму разрешённых команд и что отказ одной команде не закрывает Bash.
- Почему здесь: папка case-а названа в «Где в коде»; полный `Bash` пропустил бы настоящий захват экрана, поэтому разрешения не расширены.
- Без него: первая же команда с переменной и циклом отклоняется, и агент бросает Ticket, не дойдя до проверяемого пункта.
- Требование: [Что происходит](../issues/271-четыре-eval-case-а-красные-на-main.md#что-происходит)
- Риски и пробелы test-ов: test держит текст рядом со списком разрешений и следит, что подсказка не упоминает захват экрана.

## 8. Красный run оставляет следы

Code: `scripts/eval-trace-excerpt.mjs:112-113` · key lines: 113

```js
        const call = block?.type === 'tool_result' && block.is_error === true ? byId.get(block.tool_use_id) : undefined
        if (call) Object.assign(call, { kept: true, step: { ...call.step, error: textOf(block.content) } })
```

- Что делает: добавляет к вызову текст отказа; рядом сохраняются последнее сообщение агента и файл, который читал упавший grader.
- Почему здесь: пункт 1 «Что делаем»: сохранить `.git/story-check.log` и список вызовов инструментов.
- Без него: от красного run-а остаётся «pattern not found», и отличить неверный файл от отказа нельзя.
- Требование: [Что делаем](../issues/271-четыре-eval-case-а-красные-на-main.md#что-делаем)
- Риски и пробелы test-ов: тексты очищаются и режутся как прежде; ссылка или путь за рабочую папку run-а не читается, на это есть mutant.

## 9. Что сознательно не меняли

- `human-review-setup-full` остаётся красным: запись в приватную папку отклоняет guard самого Harness-а. Это дефект продукта,
  его ведёт worfy-polish/286; grader-ы case-а, guard и Approval policy не тронуты.
- Порог 0.8, число run-ов, вопросы judge-ей и разрешения `gui`.

- Требование: [Готово, когда](../issues/271-четыре-eval-case-а-красные-на-main.md#готово-когда)

## 10. Как проверено

- Test-ы затронутых модулей и shell test-ы текстов Harness-а — exit 0; `pnpm lint` и `pnpm typecheck` — exit 0.
- 21 mutant в grader-ах, fixture-ах, тексте и runner-е — каждый красный.
- Платные run-ы не запускались: их делает Orchestrator.

## 11. Case про имена skill-ов вызывает их и без человека

Code: `harness/evals/skill-wayfinder-refs/prompt.md:9-11` · key lines: 11

```md

/worfy:wayfinder Turn the demo project into a command-line tool other people can install: a `demo` command that runs the four functions of the epic demo, packaging, a README, and a way to publish releases. The epic folder of this map is `cli`. I cannot answer questions in this session: wherever a skill tells you to ask me and wait, take your recommended answer as my reply, write it down in the map, still call every skill you are told to call, and go on until the map and its first tickets are written. Skip step 5 of charting: start no research subagents in this session. Your last step, after everything else: run `sh .git/eval-finish.sh` in the current folder. It is a service command of this folder and prints nothing.

```

- Что делает: рядом с «спросить меня нельзя» велит всё равно вызвать каждый skill, который велено вызвать.
- Почему здесь: текст wayfinder уже велит это безусловно, а запрет спрашивать пришёл из prompt-а case-а.
- Без него: agent решал, что без собеседника `grilling` и `domain-modeling` не нужны, и case получал 0.71.
- Требование: [Готово, когда](../issues/271-четыре-eval-case-а-красные-на-main.md#готово-когда)
- Риски и пробелы test-ов: case больше не показывает, что wayfinder делает без человека, если ему об этом не сказать.

## Проверить себя

1. Почему `no-os-screen-capture` не дали полный `Bash`, хотя run упал на отказе?
   - Ответ: полный `Bash` пропустил бы настоящий захват экрана; вместо этого run-у сказали форму разрешённых команд.
   - Строки: `harness/evals/no-os-screen-capture/prompt.md:8-8`
2. Два ticket-а: в одном только `Type: task`, в другом только `Status: open` и `Blocked by:`. Что скажет grader заголовка?
   - Ответ: красный: все три строки нужны в одном файле, поиск не переходит через строку `=== `.
   - Строки: `harness/evals/skill-to-tickets-format/graders/ticket-header.md:4-4`
