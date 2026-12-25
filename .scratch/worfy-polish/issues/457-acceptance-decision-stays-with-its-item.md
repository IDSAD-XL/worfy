# 457 — Acceptance: решение владельца остаётся за своим пунктом, после Fail строка не застревает

Type: task
Status: claimed 2026-12-25T06:00Z
Blocked by: —
Source: глубокий review Changes и Acceptance, 2026-12-25 (оба пункта нашли обе модели, Opus и Fable); показано чтением кода на ee1f15a52, test-ов ещё нет

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. Владелец жмёт Pass на пункте 2, Orchestrator занят, сообщение ждёт. За это время в «Готово, когда» выше добавили или убрали ручной пункт. Skill берёт свежую базу и пишет `owner-check pass` и `[x]` пункту, который теперь второй: непроверенный пункт уходит как принятый; при Fail rework Ticket получает чужой текст. Текст пункта main сверяет один раз, до отправки (`src/main/actions/launch.ts:520-524`, `src/main/acceptance/service.ts:196-202`), в сообщении только номер (`src/shared/projects/action-templates.ts:125`), skill проверяет только, что пункт ручной (`harness/skills/owner-check/SKILL.md:103-113`). Команда несёт короткий hash текста пункта (main его уже считает, `itemTextHash`), skill при несовпадении отвечает `refused: …` и не пишет ничего. Hash — необязательное последнее слово: команда, набранная рукой или из старого шаблона, работает как прежде. Нормализация текста одна в приложении и в Harness, на неё общий test. Человек видит отказ: строка в Acceptance перестаёт быть «Sent» и говорит, что пункт изменился. Harness не называет ticket-ов и путей worfy.
2. То же в окне: слова владельца держатся на номере пункта (`src/renderer/acceptance/useAcceptance.ts:45-48`, `AcceptanceView.tsx:302`), а отправляется текущий текст строки (`useAcceptance.ts:197`). Если пункт под набранными словами сменился, слова остаются видны со словом, к какому пункту они были, и на новый пункт не уходят.
3. После Fail строка остаётся «Sent · waits for the line (fail)», Pass и Fail неактивны до перезагрузки окна: событие main с отметкой приходит раньше ответа на вызов, и окно ставит свою отметку `sentHere` после него (`src/main/actions/launch.ts:526`, `src/main/acceptance/service.ts:175-190`, `useAcceptance.ts:93-97`, `:204`). Окно не ставит свою отметку, если main уже прислал свою для этой строки, и снимает её, когда main отметку снял.

## Готово, когда

- [ ] Test-ы на каждый пункт, красные без исправления: для 1 блок skill-а с пунктом, вставленным выше после решения (отказ, файл не изменён) и без hash (прежнее поведение); для 3 событие `sent`, ответ вызова, затем пункт в Failed с `sent: null`: Pass активен.
- [ ] Прежние test-ы Acceptance и skill-а `owner-check` зелёные, mutant-ы красные. `docs/features/acceptance.md` говорит то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/shared/projects/action-templates.ts`, `src/main/actions/launch.ts`, `src/main/acceptance/service.ts`, `src/renderer/acceptance/`, `harness/skills/owner-check/SKILL.md`
