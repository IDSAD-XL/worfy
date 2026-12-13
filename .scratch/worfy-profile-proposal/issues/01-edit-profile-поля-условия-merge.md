# 01: Edit profile получает поля условия merge, которых в нём нет

Type: task
Status: claimed 2026-12-13T13:53Z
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
- [ ] Unit test списка: каждое поле `PROFILE_PROPOSABLE_FIELDS` есть в `PROFILE_EDIT_FIELDS`; `workflow.pipeline`,
      `mode` и `workflow.folder` в `PROFILE_PROPOSABLE_FIELDS` нет.
- [ ] Contract test `profileEdit.write`: запись `workflow.ci_check` = `ci-ok` в sandbox Profile, затем
      `profile --field workflow.ci_check` печатает `ci-ok`; конфликт fingerprint ничего не пишет.
- [ ] `docs/features/projects.md` называет раздел Merge и его поля.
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
