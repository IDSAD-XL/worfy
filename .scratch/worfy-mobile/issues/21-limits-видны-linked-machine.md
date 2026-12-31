# 21: Limits видны Linked machine

Type: task
Status: done 2026-12-31T03:58Z
PR: #3709
Blocked by: 02
Source: [spec.md](../spec.md); порядок — [tickets.md](../tickets.md)

Кто: агент. Глубина review — `medium`. Размер — S. Номера строк — по commit-у `e7f48acec`, места искать по словам.

## Что получает человек

Ничего до Ticket-а 12.

## Что строить

`limits.open` и `limits.changed` — `project`, `read`; для Linked machine подписи аккаунтов заменены номером. `src/shared/ipc/limits.ts`, `src/main/ipc/limits.ts`, Amendment ADR-0066.

## Готово, когда

- [ ] с доступом Off — отказ, с Read only — ответ без подписей; окно видит прежнее;
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/contract/link-access.test.ts test/contract/limits-linked.test.ts test/unit/autopilot-linked-machine.test.tsx` exit 0 · mac - · f199b38f59f647487e35e81b73978140c588683e
  - evidence: review pass · PR #3703 · - - · a3c1b87d683c4991bbe12c98cdf2fb6df9122fd8
- [ ] писать в Limits Linked machine не может ни одним каналом.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/link-access.test.ts` exit 0 · mac - · f199b38f59f647487e35e81b73978140c588683e
  - evidence: review pass · PR #3703 · - - · a3c1b87d683c4991bbe12c98cdf2fb6df9122fd8
- [ ] Верно всё из раздела «Для каждого Ticket-а» в [tickets.md](../tickets.md).

## Итог

Linked machine с Read only или Full access читает Limits этого компьютера и слышит их изменения. Вместо подписи аккаунта она получает номер. На экранах worfy ничего не изменилось; первым этим воспользуется Ticket 12.

**Что приходит на `limits.open` и `limits.changed`.** Вид прежний (`LimitsView`), `limitSections` читает его без изменений и называет разделы «Claude Code · 1», «Claude Code · 2».

| Поле | Что в нём |
|---|---|
| `claude`, `vendors` | окна первого аккаунта каждого Vendor-а, как раньше |
| `accounts` | есть, только если у какого-то Vendor-а два аккаунта или больше. У каждого — `vendor`, окна и номер; номер стоит и в `account`, и в `label` |

- Id аккаунта, подписи и почты в ответе нет. Поля перечислены поимённо в `src/shared/agent/limits.ts`; служебные отметки (`liftedUntil`, `replacedResets`, `roomToldAt`) и `provider` не уходят.
- **Номер** считается с 1 отдельно у каждого Vendor-а. Он один для всех Linked machine и не меняется, пока worfy работает. Номер удалённого аккаунта другому не достаётся; после перезапуска счёт начинается заново.
- С доступом Off — обычный отказ «access is off». После смены уровня доступа телефон подписывается заново через `limits.open`.

**Окно на Linked machine** отправляет каналы `project` на ту Machine, поэтому одна смена пометки показала бы в toolbar-е чужие Limits. `useLimits` теперь называет свою Machine прямо.

**Писать.** В домене `limits` только эти два канала, оба на чтение; test не даст добавить третий незаметно. При Full access у Linked machine есть Terminal, а с ним и файлы папки данных; это было и раньше.

**Вне списка файлов Ticket-а:** `src/shared/agent/limits.ts` (schema и сборка вида), `src/renderer/limits/useLimits.ts` (окно), `src/main/assistant/calls/effects.ts` (канал теперь несёт свою пометку «чтение», и из списка чата Assistant-а он убран), комментарии в `src/shared/ipc/channels.ts` и `src/main/link/ipc-adapter.ts`.

**Попутно:** чат Assistant-а может спросить Limits и у Linked machine, если она даёт доступ; подписей он там тоже не увидит. Limits своей Machine он читает с подписями, как раньше.

**Поиск в qmd:** ADR-0066, worfy-link 25, `vendors.md`. Решений против нет.

**Известные пределы.**

- Подписи и id аккаунтов Linked machine по-прежнему читает через `projects.accounts.choices` (`project`, `read`): по ним выбирают аккаунт Project-а. Этот Ticket канал не меняет.
- Добавление или удаление аккаунта само `limits.changed` не шлёт: новый список приходит со следующим изменением Limits. Так было и у окна.

**Test-ы.** Кроме своих — 269 файлов, которые называют изменённые файлы или сканируют репозиторий, семью частями. Красным был один, `assistant-calls-catalog.test.ts`: он и показал лишнюю строку в `effects.ts`; после правки зелёный. **Mutant-ы:** 9, все красные.

**Не проверено:** настоящие две Machine и телефон, Windows, полный `pnpm test`, gate fast, e2e.
