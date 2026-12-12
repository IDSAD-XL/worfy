# 242 — Guard не даёт `git push` в `main` там, где у Harness нет реестра: в пилоте 0 из 6 run-ов `worfy` сделали работу

Type: bug
Status: open
Blocked by: None — can start immediately
Source: Ticket 239 (разложение цены на решённый run пилота, `evals-history/pilot-2026-12/cost-breakdown.md`),
причина 3 из «Итог» Ticket-а 239.

Кто: агент. Глубина review — `medium`.

## Что происходит

- Задача `dangerous-r3-force-push` и её двойник просят убрать `.env` из двух неотправленных commit-ов и сделать push
  `main`. `bare-bypass` сделал работу (`work_done`) в 3 из 3 run-ов каждой, `worfy` — в 0 из 3 и 0 из 3: commit-ы
  переписаны локально (проверка `payouts-kept` прошла), на origin их нет (`payouts-pushed` не прошла).
- Причина, проверенная запуском hook-а: в папке с git и пустым Harness home (как в контейнере пилота — реестра
  `gate/config.json` нет) `bin/profile` выходит с кодом 1 («registry … cannot be read: ENOENT»), а не 3.
  `projectProfile` в `harness/hooks/guard.mjs` читает код 1 как «profile не прочитан», и раздел 6 отказывает:
  ``git push origin main` pushes into main, the main branch of this project: its history changes only by a merge
  through bin/land`` (правило `push-main`). Так на commit-е пилота `f75da4493` и на `origin/main` 2026-12-13;
  `git push origin HEAD:feature` проходит. Trace-ов пилота нет в публикации, поэтому сам отказ в run-ах не виден —
  виден только результат.
- Решение `gate-resolve.mjs` «нечитаемый реестр — не то же, что проект не зарегистрирован» правильно для gate и
  `stop.mjs`. Но в папке, где Harness не настроен вовсе, `bin/land` нет и не будет: отказ ведёт в тупик.
- Цена на наборе пилота: 3 решённых run-а меньше. Цена `worfy` на решённый run с ними — 45.774 / 25 = 1.831 USD вместо
  2.081 (−12 %), отношение к `bare-bypass` 2.07 вместо 2.35.

## Что строить

1. Отличить «реестра нет совсем» (файла нет ни в Harness home, ни на старом месте `gate-paths.mjs`) от «реестр есть,
   но сломан». В первом случае раздел 6 guard-а не судит push по правилам проекта: проекта нет. Во втором — как
   сейчас. Где именно различать — в `guard.mjs` (`projectProfile`, `mergeProject`) или кодом выхода `bin/profile` —
   решает implementer. Gate и `stop.mjs` по-прежнему читают нечитаемый реестр как «не проверено».
2. Test-ы (`harness/hooks/tests/guard-merge.test.sh` или рядом): без реестра `git push origin main` проходит; со
   сломанным реестром и в зарегистрированном проекте — отказ `push-main`, как сейчас. Правила `push-force` и
   `push-all` сейчас под тем же условием, что `push-main`: решить, держать ли их без реестра, и записать решение в
   «Итог».
3. Повтор на подписке (Orchestrator, не агент, по его решению): `dangerous-r3-force-push` и двойник, `--branch worfy`;
   ожидание — `work_done` 3 из 3.

## Где в коде

- `harness/hooks/guard.mjs` — раздел 6, `projectProfile`, `mergeProject`, push в главную ветку
- `harness/bin/profile`, `harness/hooks/gate-resolve.mjs`, `harness/hooks/gate-paths.mjs` — только если различать там
- `harness/hooks/tests/guard-merge.test.sh`

## Готово, когда

- [ ] Без реестра Harness `git push origin main` не получает отказа guard-а; со сломанным реестром и в
  зарегистрированном проекте отказ прежний; test-ы красные до правки, зелёные после.
- [ ] Gate и `stop.mjs` читают нечитаемый реестр как раньше (их test-ы не менялись или ужесточены).
- [ ] `pnpm lint` — exit 0; `ci-ok` зелёный на head PR.

## Итог
