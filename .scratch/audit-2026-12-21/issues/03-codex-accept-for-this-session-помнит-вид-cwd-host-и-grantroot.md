# 03 — Codex: «Accept for this Session» помнит вид запроса, cwd, network host и `grantRoot`, а не только текст

Type: task
Status: done 2026-12-22T03:05Z
PR: #3235
Branch: audit-2026-12-21-03
Blocked by: —
Source: [spec.md](../spec.md), раздел «Permissions Codex», находки codex-1, codex-2 (permissions-2 — её дубликат)

Кто: агент. Глубина review — `medium`. Важность: MED (codex-1), LOW (codex-2).

## Что происходит

- `src/main/vendors/codex/approvals.ts:77` — для запроса на команду `subject: command ?? …`, поле `remember` не задано.
  Gate разрешений берёт `request.remember ?? request.subject` (`src/main/agent/permissions.ts:112-114`): ключ
  «Accept for this Session» — только текст команды.
- Запрос Codex (`src/main/vendors/codex/protocol/ts/v2/CommandExecutionRequestApprovalParams.ts`) несёт больше:
  `kind` (`command` | `writeStdin`), `cwd`, `networkApprovalContext` (`host`, `protocol`), `environmentId`. Значит, тот
  же текст с другим `cwd`, с запросом сети к другому host или с `kind: writeStdin` принимается из памяти, без карточки.
- `approvals.ts:89` — для изменения файлов ключ — список путей; `grantRoot` (запрос права писать под целой папкой до
  конца Session, поле помечено в схеме `[UNSTABLE]`) идёт только в `blockedPath` (`:94`). Повторный запрос тех же путей с
  `grantRoot` принимается из памяти, и владелец не видит, что выдал право на папку.

Открытый ticket worfy-polish 256 (пункт 5) исходит из того, что «subject Codex уже узкий»; этот ticket это поправляет.
Файлы 256 (`src/main/agent/permissions.ts`, driver Claude) здесь не меняются.

## Что делаем

1. В `approvals.ts` для команды задать `remember` — стабильный ключ из `kind`, `command`, `cwd` и, если есть,
   `networkApprovalContext.host` + `protocol`. Подпись карточки (`subject`) — как сейчас.
2. Для изменения файлов `remember` включает `grantRoot`, когда он не пуст.
3. `docs/features/vendors.md:110` («the same command or files again») называет, что входит в ключ.

Границы: поведение без «Accept for this Session» и unattended-путь (auto-approval) не меняются.

## Готово, когда

- [ ] Unit test: после «Accept for this Session» на `ls` в `cwd` A тот же `ls` в `cwd` B спрашивает снова; тот же `ls`
      в A — из памяти.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/codex-items.test.ts` exit 0 · mac - · 76b44c509c63d26f7da29f7914d858b4ce5773cb
  - evidence: review pass · PR #3212 · - - · 0ad8459fca5dee88d49b5618ac905ae427d260f5
- [ ] Unit test: тот же текст команды с `networkApprovalContext.host` другим, чем при принятии, и с `kind: writeStdin` —
      спрашивает снова.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/codex-items.test.ts` exit 0 · mac - · 76b44c509c63d26f7da29f7914d858b4ce5773cb
  - evidence: review pass · PR #3212 · - - · 0ad8459fca5dee88d49b5618ac905ae427d260f5
- [ ] Unit test: изменение тех же путей с непустым `grantRoot` после принятия без него — спрашивает снова.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/codex-items.test.ts` exit 0 · mac - · 76b44c509c63d26f7da29f7914d858b4ce5773cb
  - evidence: review pass · PR #3212 · - - · 0ad8459fca5dee88d49b5618ac905ae427d260f5
- [ ] `docs/features/vendors.md` называет состав ключа; gate fast зелёный.

## Тесты

- `test/unit/codex-items.test.ts` — пункты 1–3 (extend).

## Где в коде

- `src/main/vendors/codex/approvals.ts` — `subject`/`remember` команды и изменения файлов
- `test/unit/codex-items.test.ts` — test-ы запросов Codex
- `docs/features/vendors.md` — раздел о permissions Codex

## Итог

- `approvalAsk` (`src/main/vendors/codex/approvals.ts`) задаёт `remember`. Команда: `kind` (без него — `command`), текст,
  `cwd`, `environmentId`, host и protocol запроса сети. Изменение файлов: путь каждого файла, его `move_path` и
  `grantRoot`. `subject` карточки прежний; unattended-путь не менялся.
- `move_path` и `environmentId` добавлены по первому раунду review, в «Что делаем» их не было.
- Codex 0.166.0 шлёт запрос сети с `command: null` и `cwd: null`: «Accept for this Session» на нём нет. Это сказано в
  `docs/features/vendors.md` и закреплено test-ом.
- Карточка не показывает новое место переименованного файла — worfy-polish 266.
- `src/main/agent/permissions.ts` не тронут (файл worfy-polish 256); его комментарий «Codex's subject is the command or
  the files already» устарел.
- Ветка — `audit-2026-12-21-03`: имя `audit-2026-12-21/03` git не создаёт, пока есть ветка `audit-2026-12-21`.
