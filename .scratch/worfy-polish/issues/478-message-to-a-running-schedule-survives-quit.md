# 478 — Сообщение в Session идущего запуска Schedule переживает выход из worfy

Type: task
Status: done 2026-12-26T02:57Z
PR: #3490
Branch: worfy-polish/478
Blocked by: 476
Source: «Итог» ticket-а 476, 2026-12-26 (прочитано в коде, test-а нет)

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Человек пишет в Session запуска Schedule, пока запуск ещё идёт. Сообщение ждёт в очереди конца хода. worfy в это время закрывают или он обновляется. После старта запуск продолжается сам, а сообщение пропало: запись живых Session-ов такую Session не берёт (`src/main/agent/live-sessions.ts`), а запись запуска (`src/main/schedules/`) очередь не хранит.

1. Сначала показать красным test-ом. Не подтвердилось — назвать это в «Итоге» и закончить.
2. Сообщение возвращается вместе с запуском и ведёт себя так же, как без выхода: запуск кончается как «you wrote in its Session», Session отдаётся человеку, сообщение уходит один раз. Если запуск после старта не продолжается, сообщение стоит в очереди этой Session удержанным.
3. Второго хранилища очереди не заводить: записывать очередь там, где запись запуска уже есть, или брать запись живых Session-ов по образцу 476.
4. Другая версия worfy, которая не знает нового поля, читает файл как раньше.

5. **Interrupt во время передачи Session** (review 476): человек нажал Interrupt, пока агент отвечает на передачу (`giveBack` в `src/main/schedules/run.ts`), а первое сообщение после ответа уходит само. После Interrupt очередь остаётся удержанной.
6. **Заголовок очереди** «Held after Interrupt» (`src/renderer/session/composer/Queue.tsx`) стоит и там, где никто не прерывал: после перезапуска worfy и при передаче Session. Прерывание было — прежние слова, иначе «Held».
7. **Вопрос о Canvas** (`src/main/quit-grace.ts`): пока он открыт, не записался ещё один Canvas. Список его не называет, а «Quit and lose the changes» теряет и его. Список в окне обновляется; нажатие относится к тому списку, который человек видел, иначе вопрос остаётся с новым.

## Готово, когда

- [ ] Test-ы на выход, падение и Update, красные без исправления; сообщение приходит один раз и не уходит само без хозяина.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the 11 changed test files exit 0; the tests of quit and crash were red on the base (9 of 39), 18 mutants red; the Update is tested as the quit it is · mac - · b37546352df47c9560175559d2324798ed7d4efe
  - evidence: review pass · PR #3488 · - - · 77778cc946d03b8228c8b8f40ebdcbf2e57f9ae3
- [ ] Test на каждый из пунктов 5–7, красный без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the 11 changed test files exit 0; points 5 and 7 were red without the code, point 6 with the title of the base · mac - · b37546352df47c9560175559d2324798ed7d4efe
  - evidence: review pass · PR #3488 · - - · 77778cc946d03b8228c8b8f40ebdcbf2e57f9ae3
- [ ] Прежние test-ы Schedules и Continuity зелёные; `docs/features/schedules.md` говорит то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on 208 test files of the touched modules exit 0, `node scripts/check-feature-docs.mjs` exit 0 · mac - · b37546352df47c9560175559d2324798ed7d4efe
  - evidence: review pass · PR #3488 · - - · 77778cc946d03b8228c8b8f40ebdcbf2e57f9ae3
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3488 · - - · 77778cc946d03b8228c8b8f40ebdcbf2e57f9ae3

## Где в коде

- `src/main/schedules/run.ts`, `src/main/schedules/scheduler.ts`, `src/main/schedules/run-sessions.ts`
- `src/main/agent/live-sessions.ts`, `src/main/agent/continuity.ts`
- `src/renderer/session/composer/Queue.tsx`, `src/main/quit-grace.ts`, окно вопроса в `src/renderer/`

## Итог

Пункты 1–4 подтвердились: на прежнем коде 9 test-ов из 39 в `schedule-run-handover.test.ts` красные, сообщение пропадало после выхода, падения и второго выхода подряд.
Пункты 5–7 подтвердились тоже. Всё исправлено.

1. **Сообщение возвращается вместе с запуском.** Пока запуск идёт, `live-sessions.json` хранит очередь его Session в новом необязательном поле `runs`, отдельно от `sessions`:
   `continuity.ts` её не видит и чужую Session не продолжит. Запуск продолжился — Session получает очередь в том же шаге, что и «continue» от worfy, поэтому хода без хозяина нет:
   запуск кончается «you wrote in its Session», Session отдаётся человеку, и сообщение уходит один раз. Передача переносит сообщение из `runs` в `sessions` одной записью файла.
2. **Запуск не продолжился** (больше часа, пауза, другой account, удалённый Schedule, 2 часа вышли во время выхода) — ничего не отправляется. Node показывает «Interrupted by restart»,
   Continue открывает Session человеку в worktree запуска, сообщение удержано. Оно ждёт любое число перезапусков, у Node в Archive тоже; удалённая Node забирает его с собой.
   Session, которую человек успел открыть сам, получает сообщение сразу, удержанным. Worktree такого запуска не убирается, пока сообщение ждёт.
3. **Старая версия worfy** читает файл как раньше: поле `runs` она пропускает, `sessions` не изменились. Но записывая файл сама, она это поле теряет.
4. **Interrupt во время передачи**: очередь остаётся удержанной и после ответа агента.
5. **Заголовок очереди**: «Held after Interrupt» только после Interrupt; после падения, перезапуска, Restart и при передаче Session — «Held». Признак `interrupted` хранится с очередью;
   очередь от старой версии его не имеет и показывает «Held».
6. **Вопрос о Canvas**: список в окне обновляется в обе стороны. «Quit and lose the changes» называет те Canvas, что были на экране; перед ответом worfy пишет все Canvas ещё раз,
   и если не записался тот, которого человек не видел, вопрос остаётся с новым списком. Если к этому моменту записалось всё, worfy выходит: человек это и нажал.

Файлы ticket-а 474, правки малые: в `session.ts` два вызова `pause(true)` при Interrupt и типы `handOverQueue`/`adoptQueue`; в `continuity.ts` `queueEntries` передаёт признак, а
`sendable` и `lostImagesLine` вынесены из `deliverRestart` без изменения поведения; в `queue.ts` сам признак. В `update/idle.ts` (ticket 477) — одно имя в комментарии.

Что стоит знать:

- От картинки в очереди остаётся только имя, как и у обычной Session: об этом говорит строка в чате.
- Настоящие 2 часа без выхода worfy закрывают Session вместе с очередью, как и раньше (`docs/features/schedules.md`).
- Русский перевод `docs/features/ru/` не менялся.

Не проверено: окно приложения, e2e, настоящие Claude Code и Codex, сам Update (для записи он тот же выход), Windows (её проверит CI). Весь набор и gate fast по брифу не запускались.

**После review:** Remove worktree в History отказывает, пока у Node ждёт сообщение («open it with Continue on its Node first»); сама worfy такой worktree не убирает (единственная уборка, `cleanUp` в `run.ts`, его уже обходила); для Node, где Session уже получила метку `continuity.ts`, добавлен test.
