# 338 — Красный main показан зелёным после push-а одних документов

Type: task
Status: done 2026-12-23T17:42Z
PR: #3334
Branch: worfy-polish/338
Blocked by: —
Source: поиск дефектов 2026-12-23 на 68c2c060f; воспроизведено красным test-ом

Кто: агент. Глубина review — `low`.

## Что происходит

Test-ы на main упали, Assistant показал «CI of main is red» или ждёт порога. Следующий push меняет только документы: test-ы получают
SKIPPED, `ci-ok` зелёный. `src/main/github/main-ci.ts` считает SKIPPED успехом, и пункт закрывается, хотя main сломан. В
`harness/bin/land` верное правило уже есть: такой зелёный не снимает красный run кода под ним. Проверка `main-ci` по умолчанию
выключена, поэтому дефект видят только те, кто её включил.

## Что делаем

- Зелёный commit закрывает красную серию, только если check-и, упавшие в ней, прошли в нём с SUCCESS. SKIPPED или нет такого check-а —
  commit ничего не говорит, серия остаётся.
- Check, которого больше нет в CI (переименован, удалён), не держит main красным навсегда: назвать правило и test на него.

## Готово, когда

- [ ] Test-ы: красный, затем SKIPPED — красный; затем SUCCESS — зелёный; check переименован — серия кончается.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/assistant-main-ci-check.test.ts --repeats 9` exit 0 · mac - · f80111cf99df9c6746e3cf10db87a620111254fc
- [ ] Страница в `docs/features/` о проверке main обновлена. Mutant-ы красные.
  - evidence: test-run pass · `python3 mut.py` 12 mutants of `main-ci.ts`, each run of the tests exit 1 · mac - · f80111cf99df9c6746e3cf10db87a620111254fc
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3331 · - - · 29732502514afa727cc7a442324ee8999b540c86

## Где в коде

- `src/main/github/main-ci.ts` — `stateOf`, `readMainBranchCi`
- `harness/bin/land` — то же правило, образец

## Итог

Main остаётся красным, пока check, который упал, не прошёл с SUCCESS в более позднем commit-е. Push одних документов, где test-ы
SKIPPED, серию больше не закрывает.

- **Правило.** `readMainBranchCi` идёт от старого commit-а к новому и помнит упавшие check-и. SUCCESS убирает check, SKIPPED, NEUTRAL
  и отсутствие не меняют ничего. Main зелёный, когда не осталось ни одного. Начало серии прежнее: первый commit, который сломал main.
- **Check, которого больше нет в CI.** Он перестаёт считаться с первого commit-а, где run того же workflow GitHub Actions дошёл
  до конца без него. Исключение: в этом run-е есть SKIPPED job, которого не было в красном commit-е. Так выглядит matrix, пропущенная
  целиком: `linux-tests` вместо `linux-tests (2/3)`.
- **Предел.** Если пропал сам workflow (файл переименован или удалён) или check не из GitHub Actions, отличить это от push-а, который его
  не запускал, нельзя. Такой check держит main красным, пока его commit среди последних 20.
- **Check-и различаются по workflow.** `test` в одном workflow не закрывает `test` в другом.

Изменение, заметное человеку: workflow по расписанию, упавший на commit-е main, теперь держит main красным до своего
успешного run-а или до конца окна в 20 commit-ов. Раньше его закрывал любой следующий зелёный push.

Запрос получил поля `checkSuite { status workflowRun { workflow { id } } }`. Цена чтения прежняя: 1 point GraphQL.

В `docs/features/assistant.md` описано новое правило. gate fast не запускался: полный run делает CI.
