# 453 — Session из двух папок Claude Code открывается по новой копии; неудавшаяся просьба сохранить файлы Product Session видна

Type: task
Status: claimed 2026-12-25T05:20Z
Branch: worfy-polish/453
Blocked by: —
Source: глубокий review личных файлов, 2026-12-25 (Opus; Fable этого не нашёл); цепочки перечитаны Orchestrator-ом на ee1f15a52, test-ов ещё нет

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. Человек скопировал `~/.claude` в другую папку, задал `CLAUDE_CONFIG_DIR` в профиле shell и продолжил там старую Session. Список показывает новое время и новый заголовок (`src/main/claude-home/registry.ts:1328`), а разговор, Subagent-ы, ход и поиск берут старую копию: `transcriptPath` (`registry.ts:1354`) отдаёт файл первой папки, где он есть, `search.ts:179` оставляет первую копию. ADR-0124, пункт 3, и `docs/features/transcripts-and-usage.md:209-210` обещают обратное: «read once, from its newest file». `transcriptPath` общего registry сравнивает mtime найденных копий и отдаёт новейшую; поиск и `transcriptFiles` идут тем же правилом. Открытый разговор, у которого новейшей стала другая копия, перечитывается с неё. Одна папка в списке: лишнего чтения с диска нет. Проверь и остальные места, которые ищут файл по sessionId в нескольких папках (Codex тоже).
2. Close или Archive Product Session просит Orchestrator сохранить `docs/product/`. Если Profile не ответил, git вернул ошибку или сообщение не ушло, `signal()` отвечает `unknown` и не бросает (`src/main/product/save-signal.ts:471`, `:489`), а `src/main/agent/app-node-sessions.ts:121` ответ отбрасывает: ни на экране, ни в log ничего. При `unknown` и `autopilot` человек видит notice с причиной (текст `saveAnswer`), причина идёт и в log. `sent`, `nothing`, `already`, `silent` молчат, как сейчас. Строки `unknown` в таблице `docs/features/product-session.md` нет: добавь.

## Готово, когда

- [ ] Test-ы на каждый пункт, красные без исправления: для 1 две папки-fixture с одним sessionId, вторая копия новее и длиннее на сообщение (`transcriptPath`, поиск, Subagent-ы); для 2 `SaveSignal`, у которого отправка отклоняется, и случай Autopilot.
- [ ] Прежние test-ы registry, поиска и Product Session зелёные, mutant-ы красные. `docs/features/product-session.md` и `transcripts-and-usage.md` говорят то же, что код.
- [ ] CI PR-а зелёный.

## Где в коде

- `src/main/claude-home/registry.ts`, `src/main/claude-home/search.ts`, `src/main/agent/app-node-sessions.ts`, `src/main/product/save-signal.ts`
