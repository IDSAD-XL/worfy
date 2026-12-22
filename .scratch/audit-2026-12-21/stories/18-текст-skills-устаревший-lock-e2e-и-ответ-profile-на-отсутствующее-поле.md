# Code story — audit-2026-12-21 18: Текст skills: устаревший lock e2e оставлен библиотеке; ответ `profile` на отсутствующее поле назван верно

Kind: pr · Epic: audit-2026-12-21 · Ticket: 18 · PR: - · Language: ru

## 1. Что было не так

Цикл, которым implementer ждёт lock e2e, пытался снять lock старше 30 минут через `rmdir`. Lock, который берёт gate,
содержит `holder.json`, и `rmdir` на нём всегда падал. А текст о `land` говорил, что для отсутствующего поля
`profile --field` печатает `null` с exit 0; на деле это exit 4 и пустой stdout.

- Требование: [Что происходит](../issues/18-текст-skills-устаревший-lock-e2e-и-ответ-profile-на-отсутствующее-поле.md#что-происходит)

## 2. Цикл ждёт и ничего не удаляет

Code: `harness/skills/ship-ticket/implementer-e2e.md:20-25` · key lines: 20, 24

````markdown
Never remove a held lock yourself, however old: its holder may still run. `wave-gate` takes the
lock through `lib/e2e-lock.cjs`, which checks the holder and removes an abandoned lock.

```bash
L=<workflow.e2e_lock>; n=0; until mkdir "$L" 2>/dev/null; do [ "$n" -ge 6 ] && { echo "e2e: deferred to gate full: <files> (the e2e lock $L is still held after 2 min)"; exit 75; }; n=$((n + 1)); sleep 20; done
```
````

- Что делает: пробует взять lock, шесть раз ждёт по 20 секунд, потом печатает строку об отложенных e2e и выходит с
  кодом 75. Возраст lock-а не читает.
- Почему здесь: ticket называет этот файл; удалять `holder.json` вместо падающего `rmdir` нельзя — это отобрало бы lock
  у живого `gate full`, который идёт дольше 30 минут.
- Без него: ветка, которая на lock-е gate не работает, осталась бы приглашением «починить» её опасным способом.
- Требование: [Что делаем, п. 1](../issues/18-текст-skills-устаревший-lock-e2e-и-ответ-profile-на-отсутствующее-поле.md#что-делаем)
- Риски и пробелы test-ов: старый lock без `holder.json` раньше снимал и этот цикл; теперь implementer отложит e2e, а
  lock снимет `wave-gate`. Test гоняет сам цикл в bash и zsh на временной папке, а не на настоящем lock-е.

## 3. Отсутствующее поле — exit 4

Code: `harness/skills/epic-wave/step-4-land.md:109-111` · key lines: 110

```markdown
final check: `land` refuses a state file that names another one. With no `workflow.ci_check` in the profile the block
(the field missing: `profile --field` exits 4 with empty stdout; or `null`: it prints `null` with exit 0)
puts the placeholder there: write the final check the project's rules name, and `land` prints the line `the CI check
```

- Что делает: разводит два случая без `workflow.ci_check`: поля нет — exit 4 и пустой stdout; поле равно `null` —
  печать `null` и exit 0.
- Почему здесь: ticket называет это место; ответ сверен с `harness/bin/profile`.
- Без него: текст обещал бы `null` и exit 0 там, где команда отвечает exit 4 без вывода.
- Требование: [Что делаем, п. 2](../issues/18-текст-skills-устаревший-lock-e2e-и-ответ-profile-на-отсутствующее-поле.md#что-делаем)
- Риски и пробелы test-ов: test держит слова текста, а не сам `profile`.

## 4. Как проверено

- `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` — exit 0; до правки текста три новые проверки красные.
- `bash harness/bin/tests/agents-text.test.sh` — exit 0; до правки случай старого lock-а красный в bash и zsh.

## Проверить себя

1. Почему цикл не удаляет `holder.json` вместе с папкой, когда lock старше 30 минут?
   - Ответ: возраст не говорит, жив ли держатель; это проверяет `lib/e2e-lock.cjs`, а цикл отобрал бы lock у живого gate.
   - Строки: `harness/skills/ship-ticket/implementer-e2e.md:20-21`
2. Что получит Orchestrator от `profile --field workflow.ci_check`, если поля в Profile нет?
   - Ответ: exit 4 и пустой stdout; `null` с exit 0 — только у поля со значением `null`.
   - Строки: `harness/skills/epic-wave/step-4-land.md:109-110`
