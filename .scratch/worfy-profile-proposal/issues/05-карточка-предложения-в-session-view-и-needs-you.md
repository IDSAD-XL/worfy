# 05: Карточка предложения: поле, текущее и новое значение, причина, Accept и Decline

Type: task
Status: done 2026-12-16T01:29Z
PR: #3128
Branch: worfy-profile-proposal/05
Blocked by: 02, 03
Source: [spec.md](../spec.md), «Ticket-ы», 5; «Решение», 2; «Решения без владельца», D1, D4; «Решено при нарезке»
(«Что стало после Accept…»); «Безопасность»; «Риски» («Агент торопит владельца»); истории 1–3

Кто: агент. Глубина review — `high` (владелец читает эту карточку перед записью настройки условия merge).

## Что происходит

Номера строк — по main `12ac5c3c9`.

- После Ticket-ов 02 и 03 предложение приходит как обычный `permission_request` с `toolName` `profile_propose` и
  `input` `{field, current, proposed, reason}`. Ответы — Accept (`allow`) и Decline (`deny`).
- `PermissionCard` рисует любой запрос одинаково: заголовок «Permission request», subject, description и `input` как
  JSON (`src/renderer/session/PermissionCard.tsx:107-183`, текст `input` — `:87-93`). Подпись ответа после клика —
  `RESOLVED` по виду ответа: «Allowed», «Denied» (`:54`).
- Needs you рисует ту же карточку (`SessionRequest`, `src/renderer/project-panel/NeedsYou.tsx:78-91`). Строка Ask —
  `title` запроса (`src/main/asks/sources.ts:153-159`), то есть `Agent proposes <field> = <value>`.
- Feature pages: запросы permission — `docs/features/sessions.md:312-323`; Needs you — таблица
  `docs/features/project-panel.md:93-111`, строка Allow — `:101`.

## Что делаем

1. В `PermissionCard` — вид для `toolName` `profile_propose`:
   - заголовок «Profile change proposed»;
   - строки `Field`, `Now`, `Proposed`, `Reason`. Значения — моноширинным шрифтом, как JSON (`"ci-ok"`, `null`), чтобы
     пустая строка и null различались;
   - `Now` — значение из `input.current`, которое main прочёл из Profile (Ticket 02), а не слова агента;
   - причина — обычный текст, без разметки и ссылок; длинная обрезается по строкам с «Show all»;
   - кнопки — подписи ответов (Accept, Decline); после ответа — «Accepted» или «Declined».
2. `input` другой формы (не все четыре поля) — карточка рисует запрос по-старому, JSON-ом: подделка формы не прячет
   данные.
3. Результат записи виден строкой вызова tool-а под карточкой (ответ tool-а из Ticket-а 02). Своего результата карточка
   не рисует.
4. Feature pages: `docs/features/sessions.md` — абзац о карточке предложения Profile; `docs/features/project-panel.md` —
   строка таблицы Needs you для предложения (глагол Allow, куда уходит ответ).

## Готово, когда

- [ ] Component test: запрос `profile_propose` с `{field: "workflow.ci_check", current: null, proposed: "ci-ok", reason}`
      → видны `Field`, `Now` `null`, `Proposed` `"ci-ok"`, `Reason`; кнопки Accept и Decline; клик Accept шлёт
      `agent.permission` с id ответа Accept.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/permission-card.test.tsx` exit 1 before the change, exit 0 after · mac - · 8d8b4235038ac26a1e17408050794664f246e50f
- [ ] Component test: после ответа карточка пишет «Accepted» или «Declined»; на экране только для чтения кнопки
      неактивны, как у любого запроса.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/permission-card.test.tsx` exit 1 before the change, exit 0 after · mac - · 8d8b4235038ac26a1e17408050794664f246e50f
- [ ] Component test: причина с HTML и markdown показывается текстом; `input` без `current` рисуется JSON-ом.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/permission-card.test.tsx` exit 1 before the change, exit 0 after · mac - · 8d8b4235038ac26a1e17408050794664f246e50f
- [ ] Component test Needs you: Ask предложения показывает ту же карточку и строку `Agent proposes workflow.ci_check =
      ci-ok`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/project-panel-needs-you.test.tsx` exit 1 before the change, exit 0 after · mac - · 8d8b4235038ac26a1e17408050794664f246e50f
- [ ] `docs/features/sessions.md` и `docs/features/project-panel.md` описывают карточку.
  - evidence: commit pass · worfy-profile-proposal/05: the card of a proposed Profile change in the Session and Needs you · - - · 8d8b4235038ac26a1e17408050794664f246e50f
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) На Mac владельца Session предлагает `workflow.ci_check`, карточка появляется в Session view и в Needs
      you, Accept пишет поле, и `profile --field workflow.ci_check` печатает значение. Проверка — в sandbox Project-е,
      чей Profile `workflow.ci_check` не называет: у Project-а worfy там уже `ci-ok`, и то же значение карточки не даёт.

## Тесты

- `test/unit/permission-card.test.tsx` — критерии 1–3 (extend).
- `test/unit/project-panel-needs-you.test.tsx` — критерий 4 (extend).
- Брифу — все unit и contract test-ы модулей, которые Ticket трогает: `test/unit/permission-card.test.tsx`,
  `test/unit/project-panel-needs-you.test.tsx`, `test/e2e/permissions.spec.ts` (если меняется разметка, которую он
  читает).

## Где в коде

- `src/renderer/session/PermissionCard.tsx` — вид `profile_propose` (`:107-183`), подписи ответа (`:54`)
- `test/unit/permission-card.test.tsx`
- `test/unit/project-panel-needs-you.test.tsx`
- `docs/features/sessions.md` — запросы permission (`:312-323`)
- `docs/features/project-panel.md` — таблица Needs you (`:93-111`)

## Итог

- Сначала падающие: 7 новых test-ов в `test/unit/permission-card.test.tsx` и 1 в
  `test/unit/project-panel-needs-you.test.tsx` — до правки exit 1 (8 красных), после — exit 0. Test-ы формы «не та
  форма → JSON» (без `current`, лишний ключ, `proposed` числом, другой tool, другой subject) были зелёными и до правки:
  они держат старое поведение. Test «drawn while hidden» добавлен при self-check: красный до правки с `ResizeObserver`.
- `PermissionCard` (`src/renderer/session/PermissionCard.tsx`): `proposalOf` узнаёт предложение по `toolName`
  `profile_propose`, subject `worfy:profile-change` и ровно четырём ключам `input` нужных типов. Тогда карточка —
  «Profile change proposed» и строки `<dl>` Field, Now, Proposed, Reason; Now и Proposed — `JSON.stringify`, так `""` и
  `null` различимы. Причина — обычный текст React, свёрнута до четырёх строк, «Show all» появляется, когда строки что-то
  прячут; мерка повторяется через `ResizeObserver`, иначе карточка, нарисованная в скрытом view, не дала бы «Show all».
  После ответа — «Accepted» или «Declined». Любая другая форма рисуется по-старому, JSON-ом.
- Стили строк — inline в компоненте: `session.css` нет в «Где в коде».
- Feature pages: `docs/features/sessions.md` (абзац «A proposed Profile change»), `docs/features/project-panel.md`
  (строка Allow предложения в таблице Needs you).
- Mutant-ы (в дереве, с возвратом): без проверки ровно четырёх ключей — красные 2 test-а формы; без «Accepted» /
  «Declined» — красные 2 test-а ответа; значения без JSON — красные 3 test-а; без проверки subject — красный test
  «another subject».
- Ревью #3128, раунд 1: test «Show all» проверяет снятую свёртку; `ResizeObserver` отпускается при unmount; случаи
  `field: 7` и `reason: {}` рисуются JSON-ом; ответ в Needs you закрывает карточку Session-а; Field, Now и Proposed
  пишут управляющие, bidi и line-separator символы как `\uXXXX` (test с U+202E). Mutant-ы этих правок — все красные.
- Не проверено: `ci-ok` (ждёт Orchestrator), ручной пункт 7, вид карточки на экране (приложение не запускалось), где
  именно строка вызова tool-а стоит относительно карточки (выше или ниже). Token-ы: не знаю.
