# 303 — Guard: heredoc и переменные внутри `bash -c`

Type: task
Status: done 2026-12-22T21:15Z
PR: #3293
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
  - evidence: test-run pass · `bash harness/hooks/tests/guard-silent.test.sh` exit 0 · mac - · b4925d144eaee01fcaee80961f63c787696de5a5
- [ ] `guard-silent.test.sh`: переменная из `bash -c` не меняет путь в команде после него; заданная до него видна внутри.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-silent.test.sh` exit 0 · mac - · b4925d144eaee01fcaee80961f63c787696de5a5
- [ ] Mutant-ы на оба правила — красные; ответы guard на остальных случаях test-а прежние.
  - evidence: test-run pass · `bash harness/hooks/tests/guard-silent.test.sh` exit 0 · mac - · b4925d144eaee01fcaee80961f63c787696de5a5
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3292 · - - · 46af43f177b675a45fd91136cdcf6d025939be43

## Где в коде

- `harness/hooks/guard.mjs` — `silentCheck`, `flattenHeredocs`, `setShellVar`
- `harness/hooks/tests/guard-silent.test.sh`

## Итог

- `silentCheck` вынимает тела heredoc из script-а shell-а той же функцией `flattenHeredocs`, что и из самой команды. Heredoc,
  который пишет файл, больше не команды. Текст heredoc в script-е проверяется у `git commit` и `gh pr` этого script-а.
- Heredoc, поданный shell-у внутри script-а (`bash -c 'bash <<EOF …'`, `cat <<EOF | sh -s`), остаётся командами. `bash x.sh <<EOF` —
  данные для файла, проходит. На верхнем уровне `bash <<EOF` раздел не читает, как и раньше.
- Переменная, заданная в script-е, кончается вместе с ним; заданная до него видна внутри. После раздела переменные снова стоят
  так, как их оставлял прежний код: по ним merge guard раскрывает путь в `cd $M && gh pr merge`. Без этого
  `bash -c 'M=<repo>; cd $M && gh pr merge 1'` проходил бы, на это есть случай в test-е.
- `eval` раздел не читает ни до, ни после: команда со следом внутри `eval "…"` проходит, переменная из него неизвестна.
- Как и на верхнем уровне, тела heredoc относятся ко всем commit-ам того же script-а: `bash -c "git commit -m Fix && cat > n.md <<'EOF' … EOF"`
  со следом в заметке теперь получает отказ.
- Старый и новый guard сверены на всех командах семи `guard*.test.sh`: 2480 вызовов, 1459 разных команд. Решение изменилось у 17,
  все — новые случаи этого Ticket-а. Те же команды ещё раз внутри `bash -c`, внутри `bash -c 'bash <<EOF …'` и обрезанные:
  изменились только ответы на heredoc в script-е, guard ни разу не упал.
- 8 mutant-ов красные. Семь test-ов guard-а — exit 0, `guard-silent.test.sh` и на bash 5.2 (Docker, вместо `jq` — маленькая замена).
- Вне Ticket-а: merge guard сам не отделяет переменные script-а, `M=<repo>; bash -c 'M=<другая папка>; ls'; cd $M && gh pr merge 1`
  проходит и до, и после этой правки.

gate fast не запускался: полный run делает CI.
