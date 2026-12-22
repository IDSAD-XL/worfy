# 300 — Черновик Habit-а не называет то, что не повторится

Type: task
Status: done 2026-12-22T18:20Z
PR: #3288
Blocked by: 290
Source: платная проверка worfy-habits/11, пункт 7, 2026-12-22

Кто: Orchestrator. Глубина review — `low`.

## Что происходит

После правила «назови саму вещь, а не класс ситуаций» (worfy-habits/11) черновик на настоящем Haiku стал слишком
буквальным. Из девяти вопросов пять черновиков назвали то, что в следующей Session-и не встретится: pid процесса, номер
миграции, имя одного worktree, файлы одной правки, версию пакета. Такой Habit сработает один раз.

Ответ владельца иногда шире вопроса («старые worktree, которые я прошу убрать, сноси»), а черновик говорил только об
одном worktree.

## Что делаем

Prompt черновика (`proposePrompt`) просит назвать роль вещи вместо одноразового имени, оставить имена, которые не
меняются (порт, lock-файл, `dist/`), и при ответе шире вопроса записать правило из ответа.

## Готово, когда

- [x] Contract test: prompt содержит правило об одноразовых именах и о тех, что остаются; правило об ответе шире вопроса есть только при ответе.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/habits-propose.test.ts` exit 0, 16 of 16; 3 mutants (rule dropped, answer rule always off, context not cut) exit 1 · mac - · 53cd602e02dd5d6634c95b0d21f57116b18a5569
- [x] Проверка на настоящем Haiku, 12 вопросов по два раза: ни в одном черновике нет pid, номера миграции, версии и имени одной ветки или worktree.
  - evidence: test-run pass · live run on Claude Haiku 5.5, 12 questions twice: 24 of 24 drafts from the model, none names a pid, a migration number, a version or one branch or worktree · mac - · 53cd602e02dd5d6634c95b0d21f57116b18a5569
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3283 · - - · 6f641a6302467c37ce480a3a64835fe504ecc08d

## Где в коде

- `src/main/habits/propose.ts` — `proposePrompt`
- `test/contract/habits-propose.test.ts`
