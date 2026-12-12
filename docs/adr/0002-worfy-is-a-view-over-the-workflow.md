# worfy показывает и запускает workflow, но не владеет его состоянием

Дата: 2026-10-05. Статус: принят.

Источник правды о работе остаётся там, где он есть без worfy: файлы Ticket-ов в `.scratch/<эпик>/issues/`, `HANDOFF.md`, ADR, скрипты `ticket` и `epic-status`, транскрипты Session-ов Claude Code, Gate и hooks из `~/.claude`. worfy читает их, следит за изменениями и меняет состояние только теми же инструментами (`ticket claim/done`, skills `/ship-ticket`, `/epic-wave`). Агенты, которых запускает worfy, работают с настоящей конфигурацией пользователя (`settingSources: user + project + local`): глобальный `CLAUDE.md`, hooks, skills, Subagent-ы и MCP-сервера действуют так же, как в терминале. Собственное состояние worfy — только Layout Canvas и Card-ы.

## Considered Options

- worfy хранит Epic-и и Ticket-ы в своей базе. Отвергнуто: workflow перестал бы работать из терминала, Claude desktop и облака, и появились бы два файла состояния, один из которых врёт.
- Агенты в worfy с изолированной конфигурацией, как в Morphy (только настройки Project). Отвергнуто: тогда worfy показывал бы не тот workflow, которым пользователь реально работает.

## Amendments

- 2026-11-09 — исключение по ADR-0105 (принят Orchestrator-ом под карт-бланш владельца 2026-11-09, владелец
  подтверждает при приёмке; Epic `worfy-pr-inbox`): main публикует ответ в PR только по щелчку пользователя Send,
  ровно показанный текст, и только две записи — ответ в нити ревью и комментарий в разговоре PR. Статус Ticket-ов и Epic-ов worfy по-прежнему меняет только инструментами workflow.
- 2026-11-21 — исключение «main пишет» расширено по ADR-0112 (решение владельца 2026-11-20, Q2 (а); Epic
  `worfy-pr-review`): третья запись — отправка review PR одним POST по щелчку Submit review, ровно показанные тексты,
  аккаунтом `github.account` Profile-а. Статус Ticket-ов и Epic-ов worfy по-прежнему меняет только инструментами
  workflow.
- 2026-12-08 — исключение по [ADR-0123](0123-epic-overview-and-hand-edit.md) (Epic `worfy-epic-overview`, Ticket 03),
  только для Silent mode: по «Save» и «Undo» человека в обзоре Epic-а main пишет в Workflow folder файл, который человек
  поправил, — текст spec-а, Ticket-а или материала-документа, со сверкой версии. В Silent mode Workflow folder сама
  источник правды, и PR там нет. В Full mode commit делает Orchestrator, как сейчас: worfy отдаёт ему правки сообщением,
  он делает commit в ветку от main и открывает docs PR. Строки шапки Ticket-а (`Status:`, `Blocked by:`, `PR:` и другие)
  worfy не пишет ни в одном режиме: их пишет только `bin/ticket`. Статус Ticket-ов и Epic-ов worfy по-прежнему меняет
  только инструментами workflow.
