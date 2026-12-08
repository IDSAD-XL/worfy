# Для Orchestrator-а: Agent SDK держать на 0.3.332, а не «не выше 2.1.338»

Факт из Ticket-а 01 темы `project-accounts` ([заметка](research-claude-code-папка-входа-и-resume.md), раздел 3),
issue перечитан в Product Session 2026-12-08.

- Бриф Orchestrator-а 2026-12-08 говорит: «До итога spike SDK не обновлять». Граница «не выше Claude Code 2.1.338»
  этого не обеспечивает.
- Строка CHANGELOG 2.1.339 про диалог «This session belongs to another account» ссылается на
  https://github.com/anthropics/claude-code/issues/113656. Автор issue — пользователь, не Anthropic
  (`author_association: NONE`), открыт 2026-12-03, закрыт. Его слова: «Since Claude Code 2.1.333, a session that is
  already running stops when the login changes, with "This session belongs to another account" (Exit Claude Code /
  Change login / Copy to <account> and continue). The turn that was running is aborted.» и «Up to 2.1.332 the session
  simply continued after a switch.»
- Версии 2.1.338 нет ни в npm, ни в CHANGELOG. dist-tags на 2026-12-08: Claude Code `latest` 2.1.337, `next`
  2.1.339; Agent SDK `latest` 0.3.337, `next` 0.3.339.
- Если автор прав, любой bump с 0.3.332 (Claude Code 2.1.332) приносит диалог, а `CLAUDE_CODE_DISABLE_ACCOUNT_DIALOG`
  появляется только в 2.1.339. Что делает диалог в режиме SDK, неизвестно: код CLI — только в native-бинарниках.

Что предлагаю записать вместо «не выше 2.1.338»: Agent SDK остаётся на 0.3.332 до итога spike-а Epic-а
`worfy-accounts`; spike проверяет и 0.3.337, и 0.3.339.
