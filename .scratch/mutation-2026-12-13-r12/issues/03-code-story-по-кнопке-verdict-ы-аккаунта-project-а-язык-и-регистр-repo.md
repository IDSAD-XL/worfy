# 03 — Code story по кнопке: verdict-ы аккаунта Project-а, язык отчётов и регистр имени репозитория

Type: task
Status: done 2026-12-13T13:03Z
PR: #3086
Blocked by: —
Source: [spec.md](../spec.md), раздел «Выжившие — MED», находки S23-M3, S23-M1 и S23-M2

Кто: агент. Глубина review — `medium`.

## Что происходит

На коммите `171ecb27b` Code story (рассказ о коде PR или Epic-а, который пишет Vendor) по кнопке собирает
`StoryMaker` (`src/main/stories/by-button.ts`). Три места в нём никто не проверяет.

- Verdict-ы review. `makeWith` (`:310`) читает viewer gh (`:365`) и GitHub-аккаунт Project-а; `me = viewer ?? account`
  (`:367`) решает, свой ли это PR, а `verdictsBy = account ?? viewer` (`:368`) — чьи комментарии с verdict-ом идут в
  запрос (`:370`). Выживший mutant S23-M3: `account ?? viewer` → `viewer ?? account`. Когда пользователь gh и
  аккаунт Project-а разные (Harness пишет verdict-ы под своим аккаунтом), story берёт verdict-ы из комментариев
  человека и теряет verdict-ы reviewer-ов Harness. В test-ах `deps` (`test/contract/story-by-button.test.ts:81`)
  viewer и account всегда один `dev-me` (`:115`), поэтому разницы не видно.
- Язык. `profileLanguage` (`:106`) читает `language.reports` из ответа `profile --field language`
  (`src/main/ipc/stories.ts:239`): объект с `reports` или голую строку; `ru` → `'ru'`, иначе `'en'` (`:114`).
  Выживший mutant S23-M1: всегда `'en'`. Project с языком отчётов `ru` получает Code stories на английском.
  `profileLanguage` не вызывает ни один test.
- Репозиторий. `repoNamed` (`:176`) ищет репозиторий, который назвал запрос, без учёта регистра (`:179`). Выживший
  mutant S23-M2: `one.slug.toLowerCase() === wanted` → `one.slug === wanted`. Story, запрошенная из PR inbox с
  регистром GitHub (`Shop/Demo-Cart`) для репозитория, чей git remote в нижнем регистре, падает с
  «Shop/Demo-Cart is not a repository of this Project» (`placeOf`, `:293`). Все test-ы зовут `shop/demo-cart` (`:124`).

## Что делаем

Добавить test-ы в `test/contract/story-by-button.test.ts`, блок «the story of a PR made by the button» (`:141`), по
образцу `:142`.

1. S23-M3. `deps(...)` с viewer `dev-me` и `account` → `worfy-bot` (переопределить поле, как `:319` переопределяет
   `language`); `pr` отвечает комментариями с verdict-ом от `dev-me` и от `worfy-bot` (текст verdict-а — как
   `VERDICT`, `:48`, но разный у двух). В запросе (`requests[0].prompt`) — verdict `worfy-bot` и нет verdict-а
   `dev-me`. С mutant-ом наоборот.
2. S23-M1. `profileLanguage('{"reports":"ru","team":"en"}')` → `'ru'`; `profileLanguage('ru\n')` → `'ru'`; контроль:
   `profileLanguage('{"reports":"en"}')` → `'en'`. С mutant-ом первые два — `'en'`.
3. S23-M2. `make(new StoryMaker(deps(...)), { kind: 'pr', repo: 'Shop/Demo-Cart', number: 212 })` (`make`, `:125`) →
   `outcome.status === 'story'`, ключ `shop/demo-cart#212`. С mutant-ом `failed` с «is not a repository of this
   Project».

Если test покажет, что код и сейчас неверен, код исправляется в том же PR, и это записывается в «Итог».

## Готово, когда

- [ ] Новый test в `test/contract/story-by-button.test.ts`: с mutant-ом «`account ?? viewer` → `viewer ?? account`»
      (`src/main/stories/by-button.ts:368`) красный, без mutant-а — зелёный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/story-by-button.test.ts` exit 1 with mutant S23-M3 (viewer ?? account), exit 0 without it · mac - · 79622048b92201536d8231aa6c7ed38f1d2f5a99
- [ ] Новый test там же: с mutant-ом «`reports === 'ru' ? 'ru' : 'en'` → `'en'`» (`src/main/stories/by-button.ts:114`)
      красный, без mutant-а — зелёный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/story-by-button.test.ts` exit 1 with mutant S23-M1 (always en), exit 0 without it · mac - · 79622048b92201536d8231aa6c7ed38f1d2f5a99
- [ ] Новый test там же: с mutant-ом «`one.slug.toLowerCase() === wanted` → `one.slug === wanted`»
      (`src/main/stories/by-button.ts:179`) красный, без mutant-а — зелёный.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/story-by-button.test.ts` exit 1 with mutant S23-M2 (case-sensitive slug), exit 0 without it · mac - · 79622048b92201536d8231aa6c7ed38f1d2f5a99
- [ ] Для каждого из трёх mutant-ов исполнитель ставит его в своём worktree, запускает test
      (`node scripts/vitest-electron.mjs test/contract/story-by-button.test.ts`), снимает mutant
      (`git checkout -- src/main/stories/by-button.ts`) и записывает оба exit code как evidence.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/story-by-button.test.ts` exit 1 under each of S23-M3, S23-M1, S23-M2, exit 0 after `git checkout -- src/main/stories/by-button.ts` · mac - · 79622048b92201536d8231aa6c7ed38f1d2f5a99
- [ ] Ни один существующий test не изменён; остальные test-ы файла зелёные.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/story-by-button.test.ts` exit 0 (24 passed) · mac - · 79622048b92201536d8231aa6c7ed38f1d2f5a99
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
  - evidence: test-run pass · `pnpm lint` exit 0; `pnpm typecheck` exit 0 · mac - · 79622048b92201536d8231aa6c7ed38f1d2f5a99

## Тесты

- `test/contract/story-by-button.test.ts` — критерии 1–3 (extend: блок «the story of a PR made by the button», `:141`; образец `:142`)

## Где в коде

- `src/main/stories/by-button.ts` — `profileLanguage` (`:106`, ответ на `:114`), `repoNamed` (`:176`, сравнение на `:179`), `placeOf` (`:293`), `makeWith` (`:310`), `me` и `verdictsBy` (`:367`–`:368`).
- `src/main/ipc/stories.ts` — вызов `profileLanguage` (`:239`).
- `test/contract/story-by-button.test.ts` — `VERDICT` (`:48`), `deps` (`:81`, `account` на `:115`), `PR` (`:124`), `make` (`:125`), test запроса (`:142`).

## Итог

- Только test-ы: код верен, все три новых test-а без mutant-ов зелёные; `src/main/stories/by-button.ts` не тронут.
  Существующие test-ы не менялись; в import-е файла добавлен `profileLanguage`.
- S23-M3 — test `test/contract/story-by-button.test.ts:288`: viewer gh `dev-me`, аккаунт Project-а `worfy-bot`,
  у обоих комментарий с verdict-ом. В запросе — verdict `worfy-bot`, verdict-а `dev-me` нет. С mutant-ом
  `viewer ?? account` (`by-button.ts:368`) — exit 1, без него — exit 0.
- S23-M1 — test `:310`: `profileLanguage` для объекта с `reports: "ru"` и для строки `ru\n` отвечает `ru`, для
  `reports: "en"` — `en`. С mutant-ом «всегда `en`» (`by-button.ts:114`) — exit 1, без него — exit 0.
- S23-M2 — test `:316`. Сценарий из Ticket-а (запрос `Shop/Demo-Cart`, remote в нижнем регистре) mutant не ловит:
  `wanted` уже приведён к нижнему регистру, и `one.slug === wanted` совпадает и с mutant-ом (проверено: exit 0).
  Mutant виден, только когда в нижнем регистре нет самого slug-а репозитория. Поэтому test проверяет оба направления:
  сценарий из Ticket-а и remote с регистром GitHub (`Shop/Demo-Cart`), запрошенный как `shop/demo-cart` — story с
  ключом `Shop/Demo-Cart#212`. С mutant-ом (`by-button.ts:179`) — exit 1 («is not a repository of this Project»),
  без него — exit 0.
- `node scripts/vitest-electron.mjs test/contract/story-by-button.test.ts` — exit 0 (24 passed); `pnpm typecheck`,
  `pnpm lint` — exit 0. Других test-ов, которые import-ят `src/main/stories/by-button.ts`, нет.
