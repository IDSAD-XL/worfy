# 349 — Agent review: после выхода из worfy черновик не пишет «Agent is writing» без конца

Type: task
Status: done 2026-12-23T23:45Z
PR: #3350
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

- [x] Test: черновик `writing` прошлого запуска читается как `stopped`, комментарии целы, Submit разрешён.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-review-agent.test.ts --repeats 9` exit 0 · mac - · 0936e888c4546cb0c80d899bfceb0a32b31e84fd
- [x] Test: идущий Agent review, в том числе в первые секунды, остаётся `writing`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/pr-review-agent.test.ts --repeats 9` exit 0 · mac - · 0936e888c4546cb0c80d899bfceb0a32b31e84fd
- [x] `docs/features/pr-inbox.md` это описывает. Mutant-ы красные.
  - evidence: commit pass · worfy-polish/349: a draft an earlier run of worfy left writing is read as stopped · - - · 0936e888c4546cb0c80d899bfceb0a32b31e84fd
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3343 · - - · cfc0cc9231df639bf965bde3206b1a3d740a242f

## Где в коде

- `src/main/github/pr-review-agent.ts`, `src/main/ipc/pr-review.ts`

## Итог

Черновик, который прежний запуск worfy оставил `writing`, при чтении становится `stopped`: и в ответе, и на диске. Комментарии агента целы,
Submit больше не отказывает. Код — `settled` в `src/main/github/pr-review-agent.ts`; через него идут ответы `prReview.draft` и
`prReview.start` (`src/main/ipc/pr-review.ts`).

**Решения.**

- **Проверка при чтении, а не при старте worfy**: при старте пришлось бы обойти Profile каждого Project-а. Чтение черновика и есть
  момент, когда человек видит полосу.
- **Начало Agent review**: id его Session запоминается до записи отметки и держится, пока не появится watch, потому что Session до
  первого хода idle. Дальше черновик защищает сам watch, в том числе когда ход уже кончился, а `done` ещё не записан.
- **Два окна и гонки**: отметка меняется под lock-ом файла и только пока в файле та же Session и `writing`. Новый Agent review или
  `done` от script-а, пришедшие после чтения, не затираются. Об изменении узнают все окна.
- **Session, продолженная до чтения черновика**, если она в ходу, пишет дальше: черновик остаётся `writing`, watch ставится заново, и
  конец хода отмечает `done`. Иначе открытая полоса снова осталась бы в «Agent is writing» без конца.
- **Stop** теперь находит и такую продолженную Session, пока worfy держит её под временным id.

**Остаётся.** worfy знает только свои Session. Если review пишет Session другой копии worfy (с другим `WORFY_DATA_DIR`) или она продолжена
в Terminal, чтение здесь пометит черновик `stopped`, и script агента откажет. Session, которая ещё запускается после Continue, ходом не
считается: черновик тоже станет `stopped`.

Проверка: 10 новых test-ов по 10 повторов, exit 0; 12 mutant-ов, все красные (два сначала выжили, test-ы дополнены). gate fast не
запускался: полный run делает CI. Настоящее приложение и Windows здесь не проверялись.
