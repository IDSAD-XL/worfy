# 374 — Edit profile: правки не теряются от нажатия мимо, а список MCP servers показывает серверы по умолчанию

Type: task
Status: done 2026-12-24T02:49Z
PR: #3365
Branch: worfy-polish/374
Blocked by: None — can start immediately
Source: проверка кода на дефекты, 2026-12-24 (scan install, находки 1 и 2)

Кто: агент. Глубина review — `medium`.

## Что происходит

1. «Edit profile…» закрывается от нажатия мимо окна без вопроса, и всё набранное пропадает (`src/renderer/projects/EditProfile.tsx:493`). Esc делает то же.
2. У Profile-а без `mcp.allowed` поле «MCP servers» пустое, хотя Session-ы получают `plugin_worfy_qmd` и `worfy-canvas`. Человек вписывает `claude.ai Slack`,
   Save записывает список из одного Slack, и новые Session-ы молча остаются без Canvas и поиска (`EditProfile.tsx:276`).

## Что делаем

- С несохранёнными правками нажатие мимо окна не закрывает его; Esc и Cancel спрашивают один раз, как соседние окна с формой. Без правок всё как сейчас.
- Поле `mcp.allowed` без значения показывает серверы по умолчанию (`DEFAULT_MCP_SERVERS`). Save без правки этого поля его не записывает.
- Уже записанный список без `worfy-canvas` или `plugin_worfy_qmd`: под полем строка о том, чего лишены Session-ы, и кнопка вернуть их в поле. Сам worfy ничего не меняет.
- Проверить остальные поля-списки того же окна на то же «пусто вместо значения по умолчанию».

## Готово, когда

- [x] Test: нажатие мимо, Esc и Cancel с правками и без них.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/edit-profile.test.tsx --repeats 9` exit 0 · mac - · 08fa06298dce4860048dc08e6d4ca58aad954203
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/edit-profile.test.tsx test/unit/project-settings-shell.test.tsx --repeats 9` exit 0 · mac - · 81ac909a163296beb04b67d097eecf7424bca450
- [x] Test: вписанный Slack сохраняется вместе с серверами по умолчанию; Save другой правки не пишет `mcp.allowed`.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/edit-profile.test.tsx --repeats 9` exit 0 · mac - · 08fa06298dce4860048dc08e6d4ca58aad954203
- [x] Test: строка о недостающих серверах и кнопка; список, где они есть, без строки.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/edit-profile.test.tsx --repeats 9` exit 0 · mac - · 08fa06298dce4860048dc08e6d4ca58aad954203
- [x] Снимок поля на обеих темах. Документы, где это описано. Mutant-ы красные.
  - evidence: commit pass · worfy-polish/374: Edit profile keeps unsaved edits and shows the default MCP servers · - - · 08fa06298dce4860048dc08e6d4ca58aad954203
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3361 · - - · c4822f10739226449e1a23267fca85304c1ebab8

## Где в коде

- `src/renderer/projects/EditProfile.tsx`, `src/shared/workflow/mcp-servers.ts`

## Итог

**Правки не теряются.** С несохранёнными правками нажатие мимо окна ничего не делает. Esc и Cancel спрашивают внизу окна «Close without saving your
edits?». «Discard edits» закрывает окно, «Keep editing», ещё один Esc или новая правка возвращают к форме, фокус встаёт туда, где был. Второй Esc
не закрывает окно намеренно: два быстрых нажатия снова потеряли бы набранное. Правка, возвращённая к прежнему значению, правкой не считается.

**MCP servers.** Поле без значения в Profile показывает `plugin_worfy_qmd, worfy-canvas`. Save другой правки оставляет `mcp.allowed` без значения,
вписанное имя сохраняется вместе с ними. Очищенное поле теперь значит «ни одного сервера» (`[]`): раньше у Profile-а без списка пустое поле значило
«не задано», но теперь человек стирает видимый список. Возвращённый руками список по умолчанию снова «не задано».

**Список без нужного сервера.** Под полем строка, чего лишены новые Session-ы, и «Add to the list»: имена встают в поле, пишет их только Save.
В форме без Save (Linked machine, read-only) строка есть, кнопки нет.

**Остальные списки окна.** Того же дефекта нет: у «Review lenses» и «Ticket lenses» нет значения по умолчанию, а под «Skills allowed» уже написано,
что незаданное поле значит все.

**Build в Team reviewer** (по review). Ответ Build закрывал Project settings вместе с открытой поверх формой и её правками. Теперь при открытой
форме или правке, сделанной уже после нажатия Build, окно остаётся (`src/renderer/shell/ProjectSettings.tsx`).

Test-ы: `test/unit/edit-profile.test.tsx`, `test/unit/project-settings-shell.test.tsx`. 19 mutant-ов, все красные. Поле на обеих темах, со списком
по умолчанию и без нужных серверов, снято и просмотрено на статической странице с кодом worfy и выдуманными данными в headless Chromium; там же проверен
путь фокуса. Снимки не из приложения, поэтому в репозиторий не положены. Приложение и e2e не запускались, gate fast
не запускался: полный run делает CI. Windows не проверялась.
