# 324 — Окно на Linked machine: «Open Health» под notice-ом Session ведёт на эту Machine

Type: task
Status: done 2026-12-23T12:52Z
PR: #3325
Branch: worfy-polish/324
Blocked by: 310, 321
Source: замечание implementer-а тикета 321, 2026-12-23; найдено чтением кода, не воспроизведено

Кто: агент. Глубина review — `low`.

## Что происходит

В окне на Linked machine Session идёт на той Machine. Её notice говорит о той Machine: у Codex нет токена gh
(`src/main/vendors/codex/session.ts`), hook-и Harness не работают (`src/main/vendors/claude/harness-hooks.ts`). Ссылки «Open Health» и
«Open Health check» под ним (`src/renderer/session/Transcript.tsx`) открывают Health этой Machine, где всё может быть исправно.
Тикет 321 исправил это же для трёх мест с отказом GitHub (`src/renderer/settings/OpenHealthCheck.tsx`).

## Что делаем

- В таком окне вместо обеих ссылок — строка с именем Machine. Правило берём из `OpenHealthCheck.tsx`, а не пишем второе.
- Слова строки не говорят о входе `gh` там, где notice о другом: «Open Health check on <имя>» или близко к этому.

## Готово, когда

- [x] Test на обе ссылки: окно на этой Machine и окно на Linked machine; слова подходят к notice-у о hook-ах.
  - evidence: test-run pass · `node scripts/vitest-electron.mjs test/unit/session-view.test.tsx --repeats 9` exit 0 · mac - · 5a861849ae1b9ec13a8d25066993693b4f0500c7
- [x] Страницы в `docs/features/` обновлены. Mutant-ы красные.
  - evidence: test-run pass · `pnpm lint` exit 0, feature pages checked; 11 mutants, each exit 1 · mac - · 5a861849ae1b9ec13a8d25066993693b4f0500c7
- [ ] CI PR-а зелёный.
  - evidence: review pass · PR #3319 · - - · 77b31097676f45155e7b1579a6c2e445718a1cf5

## Где в коде

- `src/renderer/session/Transcript.tsx` — `NoticeBlock` и строка notice-а
- `src/renderer/settings/OpenHealthCheck.tsx`

## Итог

Воспроизведено test-ом: в окне на Linked machine под обоими notice-ами стояла ссылка на Health этой Machine.

Правило Ticket-а 321 вынесено в `HealthHere` в `src/renderer/settings/OpenHealthCheck.tsx`. В окне на этой Machine видна прежняя кнопка, в
окне на Linked machine — строка с именем той Machine. `HealthHere` стоит вокруг обеих ссылок в `src/renderer/session/Transcript.tsx`.

| Место | Слова в окне на Linked machine |
|---|---|
| Notice «Harness did not load» (Claude Code, `open-health`) | «Open Health check on <имя>» |
| Notice о Codex Session без GH_TOKEN (`open-health-check`) | «Open Health check on <имя>» |
| Три места Ticket-а 321 | прежние, о входе `gh` |

Других значений у `action` нет. Слова под notice-ами общие, а не по значению `action`: причину уже называет сам notice.

Остальные вызовы открывают Health этой Machine намеренно, их не меняли:

- кнопка на боковой панели и «Health check» в Command palette: это Health этой Machine по замыслу;
- toast-ы «Open Health» о Harness (`src/renderer/shell/harness-claude-toasts.ts`, `src/renderer/update/toasts.ts`): их каналы `local`,
  то есть отчёт всегда этой Machine;
- Open у пункта Assistant (`src/renderer/assistant/open.ts`): Assistant работает только в окне на этой Machine.

Mutant-ы, 11, все красные. Правило: всегда кнопка; всегда строка; нет имени; нет запасного имени; слова о `gh` везде; слова о `gh`
нигде; `OpenHealthCheck` без слов о `gh`. Места: правило убрано из каждой ссылки; строка под notice-ом без ссылки, в обоих видах.

Не проверено: две настоящие Machine, собранное приложение и вид строки на экране. gate fast не запускался: полный run делает CI.
