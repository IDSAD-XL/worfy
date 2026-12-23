# 349 — Agent review: после выхода из worfy черновик не пишет «Agent is writing» без конца

Type: task
Status: claimed 2026-12-23T22:40Z
Branch: worfy-polish/349
Blocked by: None — can start immediately
Source: чтение `src/main/github/pr-review-agent.ts` на main `2fa900806`, 2026-12-24; красный test

Кто: агент. Глубина review — `low`.

## Что происходит

Человек вышел из worfy (или worfy обновился, или упал), пока Agent review писал review. После запуска полоса внизу говорит «Agent is writing
the review…», Finish review неактивен и велит ждать агента, но никто не пишет. `closeAll` (`src/main/github/pr-review-agent.ts:137`)
оставляет в черновике `writing`, при старте отметку никто не проверяет. Помогают Stop и Take over, но подсказка о них не говорит.

## Что делаем

- Когда worfy читает черновик с отметкой `writing`, за которым никто не следит и чья Session не работает, черновик становится `stopped`, как
  после Stop: полоса говорит «Agent stopped», Finish review активен, комментарии агента на месте.
- Черновик, который пишется сейчас (старт Agent review, idle между созданием Session и её первым ходом), не трогаем.
- Session, продолженная человеком после этого, получает от script-а прежний отказ с причиной; комментарии она добавит через «Ask the agent to
  add comments».

## Готово, когда

- [ ] Test: черновик `writing` прошлого запуска читается как `stopped`, комментарии целы, Submit разрешён.
- [ ] Test: идущий Agent review, в том числе в первые секунды, остаётся `writing`.
- [ ] `docs/features/pr-inbox.md` это описывает. Mutant-ы красные.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/github/pr-review-agent.ts`, `src/main/ipc/pr-review.ts`
