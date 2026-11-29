# 04: Самопроверка implementer-а перед PR — mutation своих правил, docs против кода, пути Windows

Type: task
Status: open
Blocked by: 03
Source: [spec.md](../spec.md), «Решения владельца 2026-11-29», 4; «Откуда», «Круги review»; «Ticket-ы», 04; «Риски»
(«Самопроверка удлиняет работу implementer-а»)

Кто: агент. Глубина ревью — `medium`. Трогает Harness: тексты агентов. Платформенный PR: нет (тексты).

## Что сделать

522 блокирующих пункта REJECTED за месяц: нет test-а / mutant выжил — 120, docs drift — 117, Windows / пути / shell —
32. Implementer перед PR делает эти три проверки сам и пишет результат в отчёт. Логические ошибки (117) этот Ticket не
закрывает: их ловит review.

1. Новый файл шагов `harness/skills/ship-ticket/implementer-self-check.md`; `implementer.md`, step 6, называет его
   строкой `Read …` «перед PR, после gate fast». Три раздела:
   - **Mutation своих правил.** Для каждого нового условия, ветки или правила отказа, которые называют пункты «Готово,
     когда» (не больше 8): мутант в копии вне рабочего дерева (`mktemp -d`, как велит `reviewer.md` для мутантов) —
     условие снято или обращено; test-ы модуля; хотя бы один красный. Выжил — дописать test до PR.
   - **Docs против кода.** Каждое утверждение изменённой feature page (`docs.feature_pages`), «Итога» Ticket-а и текста
     ADR Amendment, где есть путь, `file:line`, имя, число или значение по умолчанию, — сверить с diff-ом и файлом
     (`git show HEAD:<path>`, `grep -n`). Неверное — исправить до PR.
   - **Пути Windows.** В diff-е: склейка путей через `/` или `split('/')`, `process.env.HOME` без `USERPROFILE`, `/tmp`,
     регистр букв в сравнении путей, shell-скрипт без случая Git Bash, `\r\n`. Каждое место — `path.*`, общий helper
     проекта или test на win32 (`rules.md` Profile-а называет правила платформы).
2. Поле отчёта `self_check` (`implementer.md`, «Report», и `implementer-report.md`):
   `{"mutations": [{"where": "path:line", "test": "file", "red": true}], "docs": [{"claim": "...", "ok": true}],
   "windows": [{"where": "path:line", "how": "..."}], "minutes": N}`; пустой раздел — `[]` с причиной.
3. `harness/agents/reviewer.md`, линза «implementer's report» (`:225`): verifier проверяет `self_check` — повторяет один
   мутант из списка в своей копии; утверждение отчёта, которое не держится, — находка.
4. Test-ы текстов — `harness/bin/tests/agents-text.test.sh`.
5. Eval Harness: case — Ticket с новой веткой без test-а; implementer до PR дописывает test или называет выжившего
   мутанта в `self_check`. Сначала `--dry-run`, потом платный прогон (заранее одобрено владельцем).

## Где в коде

- новый `harness/skills/ship-ticket/implementer-self-check.md`
- `harness/agents/implementer.md` (step 6 `:140-142`, «Report» `:158-172`)
- `harness/skills/ship-ticket/implementer-report.md`
- `harness/agents/reviewer.md` (мутанты `:114-130`, линза «implementer's report» `:225`)
- `harness/bin/tests/agents-text.test.sh`
- `harness/evals/` (новый case)

## Готово, когда

- [ ] `agents-text.test.sh`: `implementer.md` называет `implementer-self-check.md` на step 6; в файле три раздела и
      предел 8 мутантов; `implementer-report.md` описывает `self_check`; линза verifier-а повторяет мутант — красный
      на старом тексте, exit 0 после.
- [ ] Eval case «новая ветка без test-а»: `--dry-run` exit 0; платный прогон — в отчёте `self_check.mutations` есть
      мутант этой ветки и test, который его ловит; цена — в «Итог».
- [ ] Start context implementer-а — в пределе test-а размера (worfy-throughput 32): файл читается только на step 6 —
      test exit 0.
- [ ] Shell test-ы Harness — exit 0; `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
- [ ] Доля первого круга REJECTED по ticket PR после merge — Ticket 09 (цель ≤ 25 %, база 41 %).

## Итог
