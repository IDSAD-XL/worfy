# 01: Edit profile получает поля условия merge, которых в нём нет

Type: task
Status: done 2026-12-16T01:29Z
PR: #3098
Branch: worfy-profile-proposal/01
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», 1; «Решения без владельца», D3, D5; история 4

Кто: агент. Глубина review — `medium`.

## Что происходит

Номера строк — по main `12ac5c3c9`.

- Hook guard отказывает агенту в `profile-set` полей условия merge и пишет: «only the owner changes it, in the Edit
  profile form of worfy or in a terminal» (`harness/hooks/guard.mjs:1794-1795`).
- Форма Edit profile пишет только поля списка `PROFILE_EDIT_FIELDS` (`src/shared/ipc/profile-edit.ts:26-57`). Из полей
  условия merge там есть только `worktree.base` (`:54`). Нет `workflow.ci_check`, `workflow.merge`, `workflow.ci`,
  `workflow.ci_batch_run`, `tickets.root`. Владелец, которого отказ послал в форму, поля там не находит.
- Main передаёт `profile-set` ровно поля списка (`EDIT_ARGS`, `src/main/ipc/profile-edit.ts:54`; `valueOf`, `:206`).
  Новое поле в списке само попадает в `--read`, `--check` и `--set`.
- Schema полей: `workflow.ci` — `pr`, `batch` или null; `workflow.ci_check` — непустая строка в одну строку или null;
  остальные — строка или null (`harness/profiles/draft.schema.json:83`, `:92`, `:109-113`).

## Что делаем

1. В `PROFILE_EDIT_FIELDS` добавляются `workflow.ci_check`, `workflow.merge`, `workflow.ci`, `workflow.ci_batch_run`,
   `tickets.root`.
2. Рядом — новый экспорт `PROFILE_PROPOSABLE_FIELDS`: шесть полей, которые агент сможет предложить (spec, D3):
   `workflow.ci_check`, `workflow.merge`, `workflow.ci`, `workflow.ci_batch_run`, `worktree.base`, `tickets.root`.
   Его возьмёт Ticket 02. Каждое из них — поле `PROFILE_EDIT_FIELDS`.
3. Форма получает раздел `Merge`: `workflow.merge` (поле), `workflow.ci` (выбор `pr`, `batch`, default),
   `workflow.ci_check` (поле), `workflow.ci_batch_run` (поле), `tickets.root` (поле). Подсказка под разделом: «Agents
   cannot change these fields.» `worktree.base` остаётся в Worktrees.
4. Проверка при наборе и запись идут как у остальных полей: отказ schema показывается под полем.
5. Feature page `docs/features/projects.md` (`:493-498`, список полей Edit profile) называет новый раздел.

## Готово, когда

- [ ] Unit test формы: раздел Merge показывает пять полей с их значениями из `profileEdit.read`; `workflow.ci` —
      выбор из `pr`, `batch`, default; `workflow.ci_check` из одних пробелов даёт отказ под полем, и Save неактивен.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/edit-profile.test.tsx` exit 1 before the change (3 new Merge tests red), exit 0 after · mac - · 86a6e3edf4485c832d0a97657d6f8ebc687be6a0
- [ ] Unit test списка: каждое поле `PROFILE_PROPOSABLE_FIELDS` есть в `PROFILE_EDIT_FIELDS`; `workflow.pipeline`,
      `mode` и `workflow.folder` в `PROFILE_PROPOSABLE_FIELDS` нет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/edit-profile.test.tsx` exit 1 before the change (PROFILE_PROPOSABLE_FIELDS test red), exit 0 after · mac - · 86a6e3edf4485c832d0a97657d6f8ebc687be6a0
- [ ] Contract test `profileEdit.write`: запись `workflow.ci_check` = `ci-ok` в sandbox Profile, затем
      `profile --field workflow.ci_check` печатает `ci-ok`; конфликт fingerprint ничего не пишет.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/profile-edit.test.ts` exit 1 before the change (2 new tests red), exit 0 after · mac - · 86a6e3edf4485c832d0a97657d6f8ebc687be6a0
- [ ] `docs/features/projects.md` называет раздел Merge и его поля.
  - evidence: commit pass · worfy-profile-proposal/01: Edit profile gets the merge-condition fields · - - · 86a6e3edf4485c832d0a97657d6f8ebc687be6a0
- [ ] `pnpm lint`, `pnpm typecheck` — exit 0; `ci-ok` зелёный на head PR.
- [ ] (вручную) На Mac владельца: Edit profile Project-а worfy показывает раздел Merge с `workflow.ci_check` = `ci-ok`;
      правка поля и Save меняют то, что печатает `profile --field workflow.ci_check`; затем значение возвращается.

## Тесты

- `test/unit/edit-profile.test.tsx` — критерии 1 и 2 (extend).
- `test/contract/profile-edit.test.ts` — критерий 3 (extend).
- Брифу — все unit и contract test-ы модулей, которые Ticket трогает: `test/unit/edit-profile.test.tsx`,
  `test/contract/profile-edit.test.ts`, `test/e2e/edit-profile.spec.ts` (последний — только если меняется порядок полей,
  который он читает).

## Где в коде

- `src/shared/ipc/profile-edit.ts` — `PROFILE_EDIT_FIELDS` (`:26-57`), новый `PROFILE_PROPOSABLE_FIELDS`
- `src/renderer/projects/EditProfile.tsx` — раздел Merge рядом с Workflow (`:399-414`)
- `test/unit/edit-profile.test.tsx`
- `test/contract/profile-edit.test.ts`
- `docs/features/projects.md` — список полей Edit profile (`:493-498`)

## Итог

- Сначала падающий: до правки красные 6 новых test-ов — 4 unit (`test/unit/edit-profile.test.tsx`: раздела Merge нет,
  `PROFILE_PROPOSABLE_FIELDS` нет) и 2 contract (`test/contract/profile-edit.test.ts`: `profileEdit.read` не читает
  `workflow.ci_check`, запись его не передаёт). После правки — exit 0, существующие test-ы не менялись.
- `PROFILE_EDIT_FIELDS` получил `workflow.merge`, `workflow.ci`, `workflow.ci_check`, `workflow.ci_batch_run`,
  `tickets.root` сразу после `workflow.finish`. Main не менялся: `EDIT_ARGS` и `valueOf` берут поля из списка, и новые
  поля сами попали в `--read`, `--check` и `--set` (contract test это подтверждает на настоящем `bin/profile-set`).
- Новый экспорт `PROFILE_PROPOSABLE_FIELDS` — шесть полей D3, с `satisfies readonly ProfileEditField[]`: поле вне формы
  не пройдёт typecheck. Для Ticket 02.
- Форма: раздел `Merge` после Workflow — «Merged by», «CI» (выбор `pr`, `batch`, default = null), «CI check», «Batch CI
  command», «Tickets root» и подсказка «Agents cannot change these fields.». `worktree.base` остался в Worktrees.
- Отказ schema идёт под полем, как у остальных: настоящий `profile-set --check` на `workflow.ci_check` из пробелов
  отвечает `must match the pattern "^[^\\r\\n]*\\S[^\\r\\n]*$"` (contract test), `workflow.ci` = `batch` без
  `workflow.ci_batch_run` тоже отказ.
- Mutant-ы (правка в дереве, возврат через Edit): без default у выбора CI — 2 unit test-а красные; без
  `workflow.ci_check` в `PROFILE_EDIT_FIELDS` — 1 unit и 2 contract test-а красные.
- Страница `docs/features/projects.md` называет раздел Merge и его поля; перевод в `docs/features/ru/` не правился
  (ADR-0088).
- Не проверено: пункт 6 (вручную, на Mac владельца); `ci-ok` на head PR не ждали; gate по брифу не запускался.
  e2e `test/e2e/edit-profile.spec.ts` не запускался (локальный e2e запрещён брифом). Он ищет поля по подписи (`Title`,
  `verify`, `Ticket path`), не по порядку, и новые подписи с ними не совпадают.
