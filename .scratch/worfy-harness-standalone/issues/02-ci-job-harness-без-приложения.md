# 02 — CI job «Harness без приложения», первая версия: Linux, macOS, Windows на сегодняшнем Harness

Type: task
Status: open
Blocked by: —
Source: [spec.md](../spec.md), «Ticket-ы», строка 02; «Решения по test-ам» (главный seam); «Риски» (Windows без Git
Bash; вход и сеть для `claude plugin` на runner-е); возражение 3 критика; решение владельца Q13; истории 14, 15, 19;
«Волны», Wave 1

Кто: агент. Глубина ревью — `medium`.

До старта: trail этого Ticket-а получает `.github/workflows/ci.yml` отдельным docs PR-ом с отметкой `owner` (кнопка
«Allow verification change»): workflow CI — путь проверок, без такой записи его Subagent-у править нельзя, и `land` PR
не вольёт.

## Что происходит

- В `.github/workflows/ci.yml` есть job-ы `changes`, `lint-typecheck`, `linux-tests`, `macos-tests`, `macos-package`,
  `windows` и `ci-ok`; ни один не зовёт `claude plugin` и не задаёт `CLAUDE_CONFIG_DIR`.
- Части будущего job-а уже проверены shell-тестами в пустом `HOME` (`harness/README.md`, раздел «Tests»):
  `harness/bin/tests/project-connect.test.sh`, `harness/bin/tests/epic-status.test.sh`, `harness/hooks/tests/gate-*.test.sh`.
- Только бесплатные runner-ы.

## Что строить

1. **Job «Harness без приложения»** на Linux, macOS и Windows (Windows — в Git Bash): свежая временная папка Claude
   Code, установка plugin-а из папки репозитория, подключение учебного Project-а без вопросов (`project-connect`),
   `gate fast` зелёный, `epic-status` видит учебный Epic.
2. **Учебный Project** — маленький fixture с одним Epic-ом и одним Ticket-ом.
3. **Ответ на риск spec-а:** нужны ли команде `claude plugin` вход и сеть на runner-е. Ответ и обход (если нужен) — в
   «Итог» Ticket-а.
4. Job входит в условие `ci-ok`.

## Где в коде

- `harness/bin/project-connect` — подключение учебного Project-а
- `harness/bin/epic-status` — проверка учебного Epic-а
- `harness/bin/tests/fixtures/standalone-project/` — новый учебный Project
- `harness/README.md` — раздел «Tests»: строка о новом job-е
- `.github/workflows/ci.yml` — новый job «Harness без приложения» на Linux, macOS и Windows; job входит в `ci-ok`
- `scripts/ci-scope.mjs` — правило, когда job «Harness без приложения» нужен (ключ в `JOBS`); без него `ci-ok` не может ждать job
- `test/contract/ci-workflow.test.ts` — убрать job из списка неразобранных
- Только чтение: `harness/hooks/gate.mjs` — job запускает `gate fast`, сам gate не меняется

## Готово, когда

- [ ] Job «Harness без приложения» зелёный на Linux, macOS и Windows на head PR: plugin поставлен в свежую временную
      папку Claude Code, учебный Project подключён без вопросов, `gate fast` — `[gate] green`, `epic-status` печатает
      строку учебного Epic-а.
- [ ] Job красный, если `gate fast` или `epic-status` падает (проверено на временной поломке в PR и снято).
- [ ] «Итог» называет, нужны ли `claude plugin` вход и сеть на runner-е.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
