# 01 — Claude Code: своя папка входа и продолжение Session под другим аккаунтом

Type: research
Status: done 2026-12-08T15:29Z
Blocked by: —
Source: [map.md](../map.md), [бриф Orchestrator-а](../brief.md)

## Question

Что на самом деле даёт отдельная папка `CLAUDE_CONFIG_DIR` на аккаунт, и что Claude Code 2.1.336–2.1.339 делает с
Session, которую продолжают под другим аккаунтом или организацией — в терминале, в `-p` и в Agent SDK?

- Что переносит `CLAUDE_CONFIG_DIR`: вход, settings, transcript-ы, plugins, `.claude.json`.
- Где хранится вход: Keychain на macOS (суффикс на папку — с какой версии), `.credentials.json` или Credential
  Manager на Windows и Linux; живут ли два входа одновременно и обновляются ли сами.
- Точные строки changelog 2.1.336–2.1.339 про диалог «This session belongs to another account»,
  `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG` и отказы `/background`.
- Что делает `resume` под чужим аккаунтом без терминала (`-p`, Agent SDK) — по коду пакета той версии, где есть
  диалог.
- Чем Session помечает свой аккаунт и что отдаёт `accountInfo()`: есть ли устойчивый id аккаунта и организации без
  email.
- `setup-token` и `CLAUDE_CODE_OAUTH_TOKEN`: что из брифа подтверждают источники.

## Answer

- Что делают `-p --resume` и SDK `resume` с Session чужого аккаунта — неизвестно: код диалога только в native-бинарниках
  CLI (289–428 MB, не читались), в JS Agent SDK 0.3.339 его нет, причины отказа для этого случая в типах SDK нет.
  Ответит spike. По словам автора issue #113656, остановка при смене входа появилась уже в 2.1.333; 2.1.338 не выпущен.
- Папка на аккаунт — официальный способ: своя папка держит вход, settings, transcript-ы, plugins и `.claude.json`.
  Keychain на macOS: `Claude Code-credentials` + `-` + 8 hex sha256 строки `CLAUDE_CONFIG_DIR`, с 1.0.8, а не с 2.1.144;
  без переменной суффикса нет. Linux и Windows — `.credentials.json` в папке; входы обновляются независимо.
- `accountInfo()` не отдаёт uuid аккаунта и организации; они есть только во внутренней строке transcript-а
  `session-owner` и в telemetry.
- `setup-token`: token на год, без Remote Control и claude.ai connectors; отказ ← и `/background` в 2.1.337 — только
  когда сохранённый вход принадлежит другой организации. Подробности: [заметка](../research-claude-code-папка-входа-и-resume.md).
