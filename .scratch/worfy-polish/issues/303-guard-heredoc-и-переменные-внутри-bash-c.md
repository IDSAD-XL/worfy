# 303 — Guard: heredoc и переменные внутри `bash -c`

Type: task
Status: claimed 2026-12-22T20:26Z
Branch: worfy-polish/303
Blocked by: 297
Source: review PR #3288 (пачка 9, стыки), 2026-12-22

Кто: агент. Глубина review — `low`.

## Что происходит

297 научил проверку следов workflow (Silent mode, `silentCheck` в `harness/hooks/guard.mjs`) читать script shell-а.
Два случая при этом читаются неверно:

- **Лишний отказ.** Тело heredoc внутри `bash -c "…"` судится как команды: `read` берёт `lex(src)` без
  `flattenHeredocs`. Команда `bash -lc "cat > body.md <<'EOF' … gh pr create --body ADR-0042 … EOF"` только пишет файл,
  но получает отказ. До 297 проходила. Обратный случай, `bash -c "git commit -F - <<'EOF' … Ticket 05 … EOF"`, проходит.
- **Пропуск.** Переменная, заданная внутри `bash -c`, остаётся в общем `shellVars` после него:
  `T=<dir>; bash -c 'T=/nowhere; ls'; git commit -F $T/msg.txt` ищет не тот файл и молчит. До 297 был отказ.

## Готово, когда

- [ ] `guard-silent.test.sh`: heredoc, который пишет файл внутри `bash -c`, проходит; commit с текстом из heredoc внутри `bash -c` получает отказ.
- [ ] `guard-silent.test.sh`: переменная из `bash -c` не меняет путь в команде после него; заданная до него видна внутри.
- [ ] Mutant-ы на оба правила — красные; ответы guard на остальных случаях test-а прежние.
- [ ] CI PR-а зелёный.

## Где в коде

- `harness/hooks/guard.mjs` — `silentCheck`, `flattenHeredocs`, `setShellVar`
- `harness/hooks/tests/guard-silent.test.sh`
