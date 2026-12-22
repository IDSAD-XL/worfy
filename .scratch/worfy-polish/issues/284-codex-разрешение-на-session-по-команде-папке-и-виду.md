# 284 — Codex: разрешение на всю Session действует только на ту же команду, папку и вид запроса

Type: task
Status: open
Blocked by: 256
Source: review PR #3245 (worfy-polish/256), находка вне diff-а, 2026-12-22

Кто: агент. Глубина review — `medium`.

## Что происходит

`approvalAsk` (`src/main/vendors/codex/approvals.ts`) называет запрос только текстом команды, и gate запоминает
разрешение под этим текстом. "Accept for this Session" на `npm ci` поэтому отвечает без вопроса и на:

- ту же команду в другой папке: `cwd` есть во вводе, но не в ключе;
- запрос сетевого доступа для той же команды (`networkApprovalContext`): это другое разрешение, человек его не видел.

Для Claude Code это уже решено (PR #3182 и #3245): ключ `remember` собирают из инструмента, цели и условий, а `subject`
остаётся подписью.

## Готово, когда

- [ ] Test: разрешение на Session для команды в папке A не отвечает на неё в папке B.
- [ ] Test: разрешение на команду не отвечает на запрос сети той же команды; карточка такого запроса называет host.
- [ ] Test: та же команда, папка и вид — отвечает, как сейчас; то же для файлов.
- [ ] `docs/features/vendors.md` говорит, что именно запоминается у Codex.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/vendors/codex/approvals.ts` — `approvalAsk`
- `src/main/agent/permissions.ts` — `remember`
- `test/contract/permissions.test.ts`
