# 460 — Правильный аккаунт GitHub и Codex, правильная папка Claude Code

Type: task
Status: done 2026-12-25T16:09Z
PR: #3468
Branch: worfy-polish/460
Blocked by: 455
Source: находки implementer-ов 429, 447 и 455, 2026-12-25; показано чтением кода, test-ов ещё нет

Кто: агент. Глубина review — `medium`.

## Что происходит и что делаем

Сначала покажи каждый пункт красным test-ом. Если пункт не подтвердился, исправления не делай и напиши почему.

1. **Аккаунт GitHub при Profile, который не прочитался.** `readGithubAccount(...).account` без `accountForGh` стоит в `src/main/ipc/runs.ts:79`, `src/main/ipc/integrations.ts:298`, `src/main/ipc/projects.ts:197`, `src/main/vendors/codex/session.ts:1254` и `src/main/ipc/stories.ts:236`, `:308`. Когда Profile не прочитался, worfy молча берёт другой аккаунт. Сделать как в ticket-е 429 (PR inbox): действие не идёт от чужого аккаунта, причина видна человеку.
2. **Limits Codex.** `src/main/vendors/codex/session.ts:1217`: Limits каждой Session Codex пишутся первому аккаунту Codex, под каким бы она ни шла. Писать тому, под которым идёт Session.
3. **Две папки Claude Code.** `src/main/flight-recorder/wave-prompts.ts`, `WavePrompts.times`: ключ находок не содержит папку, и проход по одной папке стирает найденное в другой; живой Run с Wave без названной Session считается заново на каждом шаге. Добавить папку в ключ.

## Готово, когда

- [x] Test-ы на каждый пункт, красные без исправления.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs --repeats 9` on the 9 changed test files: 8 green, exit 1 for a name reused by the repeats of github-account-unread; that file alone after the fix of the test exit 0; items 1 and 3 red without the fix, item 2 not confirmed: no fix, a test of why · mac - · 8fa12b81d663ed94f4f9f20da905ba819c1b2d51
- [x] Прежние test-ы этих модулей зелёные, mutant-ы красные. Страницы `docs/features` говорят то же, что код.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs` on 37 neighbour test files exit 0; `pnpm typecheck` exit 0; 14 mutants red · mac - · 8fa12b81d663ed94f4f9f20da905ba819c1b2d51
  - evidence: test-run pass · after review: `node scripts/vitest-electron.mjs` on 21 test files of the touched modules exit 0; `pnpm typecheck` exit 0; eslint of the changed files exit 0; 4 more mutants red · mac - · e8b0386e39dd22d879401f8cdd35d9b05017100a
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3463 · - - · 0128561ac7404f72322c6baa87addd35fbe2b42c

## Где в коде

- `src/main/ipc/`, `src/main/vendors/codex/session.ts`, `src/main/flight-recorder/wave-prompts.ts`

## Итог

- **Аккаунт GitHub (пункт 1) — подтвердился, исправлен.** Все места берут аккаунт через `accountForGh`. Когда Profile не прочитался:
  - probe «Team reviewer» после «Add project» не запускается, причина стоит только в log. Раньше он читал репозиторий под аккаунтом самого gh;
  - Session Codex стартует без `GH_TOKEN` и говорит об этом в своём тексте и в Health check, где строка GitHub access советует починить Profile. Раньше токена не было молча;
  - Run history показывает «GitHub did not answer» с причиной, gh не запускается. Раньше вердикты в комментариях молча не считались. Открытый живой Run читает Profile снова не чаще раза в минуту, Retry — сразу;
  - путь Ticket-а и Returns называют ту же причину под путём;
  - Code story по кнопке не строится и говорит почему. Вопрос о строках уходит с этой причиной, а не со словами «Project names no GitHub account»;
  - вход GitHub Integration токеном gh отказывает с причиной. Раньше он говорил, что у Project-а нет аккаунта.
- **Limits Codex (пункт 2) — не подтвердился, поведение прежнее.** Driver пока не даёт процессу Codex `CODEX_HOME` аккаунта: это делает worfy-accounts 08, он открыт. Поэтому каждая Session Codex на деле идёт в папке первого аккаунта, и окна, которые она получает, — его окна. Запись второму аккаунту показала бы у него чужие Limits. Так же решено в итоге worfy-accounts 07 и в ADR-0125. Поэтому у пункта нет test-а, красного без исправления. Вместо него комментарий в коде и test-guard, который связывает две вещи: когда Session получит свой `CODEX_HOME`, он покраснеет, и Limits надо будет переключить вместе с ним.
- **Две папки Claude Code (пункт 3) — подтвердился, исправлен.** Ключ находок начинается с папки, живой Run без изменений больше не пересчитывается на каждом шаге.

Что стоит знать:

- gh внутри Session Codex без `GH_TOKEN` по-прежнему берёт свой аккаунт: Session стартует с замечанием, как решено в worfy-auth-check 08.
- Окно «Add integration» отказ `integrations.ghOffer` не показывает: предложения токена gh просто нет. Файл `AddIntegrationDialog.tsx` сейчас меняет 448.
- Путь Ticket-а в Done, прочитанный при сбое GitHub или Profile, хранится с этой причиной до перезапуска worfy. Так было и раньше.

Не проверялись окно Electron, e2e, Windows, настоящие gh и Codex.
