# 260 — Упрощения после worfy-adaptive-rules, без изменения поведения

Type: chore
Status: done 2026-12-22T05:45Z
PR: #3248
Branch: worfy-polish/260
Blocked by: 258, 259
Source: max-review 2026-12-21 (Orchestrator) — вердикт по Epic-у worfy-adaptive-rules, Noted (обе модели в линзе
simplification).

Кто: агент. Глубина review — `low`. Начинать после 258 и 259: они правят те же правила и тот же fingerprint.

## Что происходит

- `ticketStage` мёртв: поле `ProjectStatusFacts` (`src/shared/agent/app-status.ts:22`) читается в `stageOf`
  (`:77`), но единственный источник фактов всегда даёт `null` (`src/main/agent/app-orchestrators.ts:177`).
- `statusByApp` мёртв в production: приложение всегда ставит `true` (`src/main/agent/app-orchestrators.ts:244`), а
  ветки без него в `src/main/agent/orchestrator.ts` (`:228`, `:730`, `:1007`, `:1018`, комментарий `:73-78`) живут
  только в test-ах (`test/contract/orchestrator.test.ts:107-108`, `:145`).
- Два fingerprint-а tree-а: `treeFingerprint` (`harness/hooks/gate-paths.mjs:105`) для verdict-а и `fingerprint`
  (`harness/hooks/gate.mjs:582-597`) для cache green run-ов. Оба — HEAD, `git diff HEAD` и содержимое untracked
  файлов; второй — по списку путей и с другими флагами `git diff`.
- Правило green («`"outcome": "green"` и `"current": true`, иначе не green») написано пять раз своими словами:
  `harness/hooks/rules/common.md:34-39`, `harness/skills/ship-ticket/step-6-gate-codes.md:7-9`,
  `harness/skills/ship-ticket/implementer-gate-codes.md:5-6`, `harness/skills/overnight-fix-loop/SKILL.md:211-212`,
  `harness/skills/epic-wave/step-3-verification-gate.md:95-96`.
- Абзац «Without `bin/verify` (an older copy of the plugin)» (`harness/skills/epic-wave/step-3-verification-gate.md:105-108`)
  не может сработать: skill и `bin/verify` лежат в одной копии plugin-а, копия с этим текстом всегда имеет verify.
- `started-<tag>.json` никогда не удаляется: `removeOld` в gate (`harness/hooks/gate.mjs:1010`) чистит `nokey-`,
  `.run-`, `.verdict-`, `.started-` (временные файлы), но не сам marker; marker-ы удалённых worktree-ов копятся.
- `harness/evals/lib/coverage.json:180`: «no skill names it yet, so no case runs it» про `bin/verify` — неправда, его
  называют skill-ы из списка выше.

## Что делаем

Всё — без изменения поведения: те же ответы, те же коды выхода, те же test-ы зелёные без правки ожиданий (кроме test-ов
удалённого кода).

1. Убрать `ticketStage` (тип, `NO_PROJECT_FACTS`, `stageOf`, источник фактов) и опцию `statusByApp` с ветками без неё;
   status block из ответа модели (`findStatusBlock`) остаётся, только если его читает что-то ещё — проверить и
   назвать в PR.
2. Один helper fingerprint-а в `harness/hooks/gate-paths.mjs` с параметром «пути»; gate берёт его для cache. Значения
   cache может поменяться (другие флаги `git diff`) — это один промах cache после обновления, не изменение ответа;
   назвать в PR.
3. Одно определение правила green — в `harness/hooks/rules/common.md`; остальные места ссылаются на него и оставляют
   только свою команду. Если какой-то читатель не получает `common.md` (Codex, overnight loop) — оставить там копию
   с пометкой, откуда она, и назвать это в PR.
   Находки review PR #3247 (258), которые это определение закрывает сразу:
   - tree сравнивают с путём из `git worktree list`, а не с тем, что печатает `git rev-parse --show-toplevel` в самой
     папке: папка без `.git` внутри main checkout отвечает его путём и проходит сравнение;
   - `common.md` говорит, в чьём написании сравнивать (`/tmp/x` и `/private/tmp/x` — один tree);
   - незарегистрированный проект узнают по `unverified` и его `reason`, а не по exit code 3: тот же код у `stale`,
     `interrupted` и `missing`;
   - `implementer-temporary-home.md` даёт строку verify вместе со строкой gate; отчёт overnight loop-а несёт `worktree`;
   - «Report only what changed…» в `common.md` снова говорит, что это отчёт человеку.
4. Удалить абзац «Without `bin/verify`».
5. Удалять `started-<tag>.json` вместе с `verdict-<tag>.json`, когда worktree, названный в verdict-е, больше не
   существует. Не по возрасту: verify считает verdict current только при marker-е того же run-а
   (`harness/bin/verify:24-25`), и удаление marker-а живого worktree-а по возрасту сделало бы его green не-current.
6. Поправить текст `coverage.json`.

## Готово, когда

- [ ] `ticketStage` и `statusByApp` убраны; `grep` по `src/` их не находит.
  - evidence: commit pass · worfy-polish/260: one fingerprint helper, one definition of green, dead status-block options removed · - - · 23e5298a3d11564062033a89ab95a1c16cfae522
- [ ] Один helper fingerprint-а; test-ы gate и verify зелёные без правки ожиданий.
  - evidence: test-run pass · `bash harness/hooks/tests/gate-verdict.test.sh` exit 0 · mac - · 0295bc50fb2232c54e4e9e4fb795bb1f52a126f0
  - evidence: test-run pass · `bash harness/bin/tests/verify.test.sh` exit 0 · mac - · 23e5298a3d11564062033a89ab95a1c16cfae522
- [ ] Правило green определено в одном месте; остальные места ссылаются на него (или копия с пометкой — названа в PR).
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0 · mac - · 23e5298a3d11564062033a89ab95a1c16cfae522
- [ ] Test: команда блока 1e overnight loop-а с `-C <repo>` и фраза «A mismatch is fine…» в конце абзаца step 6 —
      красные (сейчас оба mutant-а зелёные).
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · 23e5298a3d11564062033a89ab95a1c16cfae522
  - evidence: test-run pass · `bash harness/bin/tests/agents-text.test.sh` exit 0 · mac - · 23e5298a3d11564062033a89ab95a1c16cfae522
- [ ] Абзац «Without `bin/verify`» удалён.
  - evidence: test-run pass · `bash harness/bin/tests/epic-wave-ship-ticket.test.sh` exit 0 · mac - · 23e5298a3d11564062033a89ab95a1c16cfae522
- [ ] Test: marker и verdict удалённого worktree-а удаляются; marker живого worktree-а старше 8 дней остаётся.
  - evidence: test-run pass · `bash harness/hooks/tests/gate-verdict.test.sh` exit 0 · mac - · 0295bc50fb2232c54e4e9e4fb795bb1f52a126f0
- [ ] `coverage.json` больше не говорит, что verify не называет ни один skill.
  - evidence: commit pass · worfy-polish/260: one fingerprint helper, one definition of green, dead status-block options removed · - - · 23e5298a3d11564062033a89ab95a1c16cfae522
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0 через gate fast; `node scripts/check-personal.mjs` — exit 0.
- [ ] `ci-ok` зелёный на head PR.

## Тесты

- `test/contract/orchestrator.test.ts` — без случаев `statusByApp: false`; остальные ожидания не меняются.
- `harness/hooks/tests/gate-verdict.test.sh`, `harness/bin/tests/verify.test.sh` — без изменения ожиданий; новый
  случай на удаление marker-а удалённого worktree-а.
- `test/contract/harness-evals.test.ts` — если он проверяет `coverage.json`.

## Где в коде

- `src/shared/agent/app-status.ts`, `src/main/agent/app-orchestrators.ts`, `src/main/agent/orchestrator.ts`
- `harness/hooks/gate-paths.mjs`, `harness/hooks/gate.mjs`
- `harness/hooks/rules/common.md`, `harness/skills/ship-ticket/step-6-gate-codes.md`,
  `harness/skills/ship-ticket/implementer-gate-codes.md`, `harness/skills/overnight-fix-loop/SKILL.md`,
  `harness/skills/epic-wave/step-3-verification-gate.md`
- `harness/evals/lib/coverage.json`
- `test/contract/orchestrator.test.ts`, `harness/hooks/tests/gate-verdict.test.sh`, `harness/bin/tests/verify.test.sh`

## Итог

Все шесть пунктов на базе были верны и сделаны. Ответы gate и verify, коды выхода и то, что показывает Orchestrator
Node, прежние.

- `ticketStage` и опция `statusByApp` убраны. `findStatusBlock` остался: его читает `orchestrator-transcript.ts` (блок
  сохранённой Session до первого построенного).
- Cache green run-ов берёт `treeFingerprint(worktree, paths)`. Два отличия cache сохранены при заданных путях: untracked
  запись, которая не читается как файл (вложенный репозиторий), пропускается, а не отменяет fingerprint; untracked symlink
  считается по содержимому файла. После обновления — один промах cache на package. Один край другой: diff больше 1 GiB
  раньше давал «not verified», теперь package идёт без cache.
- Правило green определено только в `common.md`: `worktree` сравнивают с путём из `git worktree list`,
  незарегистрированный проект узнают по `unverified` и `reason`. Копий с пометкой нет: `common.md` получают Session-ы и
  subagent-ы и на Claude Code, и на Codex. На раздел ссылаются пять мест ticket-а и ещё три, где правило было повторено:
  `agents/implementer.md`, `agents/reviewer.md`, `skills/ship-ticket/SKILL.md`.
- Рецепт Temporary HOME даёт строку verify с тем же HOME, что у gate: git берёт оттуда глобальные правила ignore, с другим
  HOME ответ мог бы стать `stale`. Отчёт overnight loop-а несёт `worktree`.
- Предел `common.md` (3805 bytes) не поднят; ради места короче стали три строки раздела Context hygiene.
- Gate удаляет marker и verdict worktree-а, которого больше нет. Marker без verdict-а остаётся: он не называет свой
  worktree.
- `bin/verify` в `coverage.json` остался в `uncovered`: ни один grader не читает его ответ.

Ожидания test-ов, которые пришлось менять. `orchestrator.test.ts` и `orchestrator-new-session.test.ts` ждали блок из ответа
модели, то есть удалённую ветку; теперь они ждут сам ответ, а блок transcript-а смотрят в первом view.
`gate-verdict-signals.test.sh` находит `git diff` cache по его аргументам, а они теперь другие. В том же файле исправлена
строка, красная уже на базе: 259 добавил `--no-renames`, а test ждал команду без него.

Незарегистрированный проект в `step-6-gate-codes.md` и epic-wave по-прежнему чинит человек: это строже `common.md`. Gate
fast не запускался: полный прогон делает CI. Платный eval не запускался.
