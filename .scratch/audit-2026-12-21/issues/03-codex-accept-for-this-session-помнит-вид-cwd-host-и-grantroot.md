# 03 — Codex: «Accept for this Session» помнит вид запроса, cwd, network host и `grantRoot`, а не только текст

Type: task
Status: claimed 2026-12-22T01:21Z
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
- [ ] Unit test: тот же текст команды с `networkApprovalContext.host` другим, чем при принятии, и с `kind: writeStdin` —
      спрашивает снова.
- [ ] Unit test: изменение тех же путей с непустым `grantRoot` после принятия без него — спрашивает снова.
- [ ] `docs/features/vendors.md` называет состав ключа; gate fast зелёный.

## Тесты

- `test/unit/codex-items.test.ts` — пункты 1–3 (extend).

## Где в коде

- `src/main/vendors/codex/approvals.ts` — `subject`/`remember` команды и изменения файлов
- `test/unit/codex-items.test.ts` — test-ы запросов Codex
- `docs/features/vendors.md` — раздел о permissions Codex
