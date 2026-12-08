# 02 — Где worfy считает, что папка Claude Code одна

Type: research
Status: done 2026-12-08T15:15Z
Blocked by: —
Source: [map.md](../map.md), [бриф Orchestrator-а](../brief.md)

## Question

Какие места worfy и Harness предполагают одну папку Claude Code (`~/.claude`, `~/.claude.json`) или одну папку
Codex, и как worfy сейчас запускает, продолжает и опознаёт аккаунт Session?

- Запуск через Agent SDK: какой env получает процесс, можно ли задать папку на Session.
- `resume`: где Session-ы продолжаются, что о Session хранится, записан ли аккаунт.
- Кто читает папку Claude Code: transcript-ы на Canvas, Limits, limits ledger, поиск по Session-ам, Code stories,
  Flight Recorder, memory-guard.
- Кто пишет в неё: установка и обновление Harness plugin, machine-check, hooks и скрипты Harness.
- Health check и First run: как проверяется вход Claude Code и Codex.
- Terminal: откуда берётся env, есть ли настройки на Project.
- Где хранятся настройки Project-а (Vendor по умолчанию) — место для аккаунта Project-а.
- Linked machine: где выполняется Session, в которую пишет другая Machine.
- Eco mode и limits ledger: по какому ключу считаются.

## Answer

- Все читатели transcript-ов, живых процессов и `settings.json` идут через `claudeHome()` — всегда `~/.claude`, без
  `CLAUDE_CONFIG_DIR` (`src/main/storage/paths.ts:58`). Её учитывают только memory-guard, раздел Claude memory,
  `.claude.json` MCP Project-а и два скрипта Harness.
- Аккаунт Session нигде не записан, записан только Vendor (ADR-0095); тот же образец годится для аккаунта.
- Per-Session `CLAUDE_CONFIG_DIR` реален: env строится на каждую Session (`options.ts:921-929`), Harness приходит
  inline. Но env строится заново на каждом процессе Session: без записи аккаунта смена аккаунта Project-а продолжит
  transcript под другим. Codex — так же через `CODEX_HOME`, но Harness там ставится и одобряется в каждой папке.
- Опасно: при промахе мимо папки Orchestrator стирает свой session id, Masking удаляет таблицы, Resume не видит живой
  процесс; narrator, Terminal AI, Code story, Assistant ходят через аккаунт по умолчанию; Limits — одни на Machine.
- Место для аккаунта — `<папка данных Project-а>/settings.json` рядом с `defaultVendor`.
  Подробно: [заметка](../research-где-worfy-считает-папку-claude-одной.md).
