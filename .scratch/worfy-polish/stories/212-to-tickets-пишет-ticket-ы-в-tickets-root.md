# Code story — worfy-polish 212: `/worfy:to-tickets` пишет файлы Ticket-ов в tickets root, а не в `.scratch/` репозитория

Kind: pr · Epic: worfy-polish · Ticket: 212 · PR: - · Language: ru

## 1. Что было не так

Шаг 5 `/worfy:to-tickets` велел писать файлы Ticket-ов по жёсткому пути `.scratch/<feature-slug>/issues/`. В Silent mode
tickets root — Workflow folder вне репозитория: Ticket-ы попали бы в репозиторий, а preflight `/worfy:epic-wave` и
приложение их там не ищут.

- Требование: [Что происходит](../issues/212-to-tickets-пишет-ticket-ы-в-tickets-root.md#что-происходит)

## 2. Шаг 5 называет tickets root

Code: `harness/skills/to-tickets/SKILL.md:62-62` · key lines: 62

```md
- **Local files** → write one file per ticket under `<tickets root>/<epic>/issues/<NN>-<slug>.md` (`"${CLAUDE_PLUGIN_ROOT}/bin/ticket" root` prints the absolute tickets root; in Silent mode the Workflow folder), numbered from `01` in dependency order (blockers first). Each file's `Blocked by:` line lists the numbers of the tickets it depends on (`Blocked by: 01, 03`), or says `None — can start immediately`. Use the per-ticket file template below: one ticket per file, never a single combined file; its `## Done when` heading is the heading `tickets.done_section` of the profile (`"${CLAUDE_PLUGIN_ROOT}/bin/profile" --field tickets.done_section`). Then fill the `## Waves` table of the spec, `<tickets root>/<epic>/spec.md`, from the tickets' `Blocked by:` lines: one row `| <wave> | <tickets> | <why> |` per wave, counted from 1, ticket numbers joined by a comma and a space (`05, 06`); a ticket's wave comes after the waves of all its blockers, and tickets of one wave do not block each other. `/worfy:epic-wave` runs row N on "run wave N of epic X".
```

- Что делает: файлы Ticket-ов ложатся в `<tickets root>/<epic>/issues/`, рядом со spec-ом той же строки; как узнать
  абсолютный tickets root, сказано при первом его упоминании, и путь spec-а дальше его не повторяет.
- Почему здесь: Ticket называет шаг 5 `harness/skills/to-tickets/SKILL.md` и просит ту же форму, что у пути spec-а
  после Ticket-а 209.
- Без него: в Silent mode `/worfy:to-tickets` пишет Ticket-ы в репозиторий, и `epic-wave` их не видит.
- Требование: [Что строить](../issues/212-to-tickets-пишет-ticket-ы-в-tickets-root.md#что-строить)
- Риски и пробелы test-ов: test ищет фразу дословно; что модель по ней действительно пишет файлы в Workflow folder,
  не проверено (eval-а нет). `to-tickets` — копия skill-а Matt Pocock: правка названа в `harness/skills/THIRD_PARTY.md`,
  а contract test `harness-third-party-skills.test.ts` держит новый sha256 файла.

## 3. Test держит фразу и её пару в `bin/TICKETS.md`

Code: `harness/bin/tests/to-spec-waves.test.sh:114-124` · key lines: 117,119,122

```bash
# The ticket files go to the same tickets root as the spec: in Silent mode a fixed
# .scratch/ path would put them into the repository, where the preflight of epic-wave and the app do not look.
ISSUES_AT='`<tickets root>/<epic>/issues/<NN>-<slug>.md`'
cut "the ticket files are written under the tickets root" "write one file per ticket under $ISSUES_AT"
case "$CUT_FLAT" in
    *'.scratch/<feature-slug>/issues/'*) bad "to-tickets: the ticket files still go to the fixed path .scratch/<feature-slug>/issues/" ;;
    *) ok "to-tickets: no fixed .scratch/<feature-slug>/issues/ path for the ticket files" ;;
esac
grep -qF -- "**Ticket of the map**: \`<tickets root>/<epic>/issues/NN-slug.md\`" "$TRACKER" \
    && ok "TICKETS.md: a ticket of the map lies at <tickets root>/<epic>/issues/NN-slug.md" \
    || bad "TICKETS.md: the Ticket of the map line no longer says <tickets root>/<epic>/issues/NN-slug.md"
```

- Что делает: три проверки — фраза с путём под tickets root; жёсткого `.scratch/<feature-slug>/issues/` в тексте нет;
  строка «Ticket of the map» `bin/TICKETS.md` называет тот же путь. Пояснение про `bin/ticket root` держит уже
  существующая проверка выше в том же файле.
- Почему здесь: Ticket называет этот файл, «рядом с проверкой пути spec-а».
- Без него: возврат к `.scratch/` или расхождение с `bin/TICKETS.md` прошли бы молча.
- Требование: [Готово, когда](../issues/212-to-tickets-пишет-ticket-ы-в-tickets-root.md#готово-когда)
- Риски и пробелы test-ов: проверка «нет `.scratch/`» ищет только форму с `<feature-slug>`; другой жёсткий путь она не
  поймает.

## 4. Как проверено

- `bash harness/bin/tests/to-spec-waves.test.sh` до правки skill-а — exit 1 (2 проверки), после — exit 0 (42).
- Mutant-ы красные: `<feature-slug>` вместо `<epic>` в новом пути; без пояснения про `bin/ticket root`; хвост
  `.scratch/<feature-slug>/issues/` рядом с новым путём; строка «Ticket of the map» в `bin/TICKETS.md` без `issues/`;
  лишний пробел в `SKILL.md` (красный contract test sha256).
- `node scripts/vitest-electron.mjs` на `harness-third-party-skills`, `harness-plugin`, `harness-evals`,
  `harness-migrate` — exit 0. Shell test-ы `tickets-root`, `start-context`, `plugin-neutral`, `epic-status`,
  `agents-text`, `rules-hooks` — exit 0. `pnpm typecheck`, `pnpm lint` — exit 0.

## Проверить себя

1. Почему пояснение про `bin/ticket root` переехало к пути файлов Ticket-ов, а у пути spec-а его больше нет?
   - Ответ: оно нужно при первом упоминании tickets root в шаге; путь spec-а в той же строке ссылается на тот же root.
   - Строки: `harness/skills/to-tickets/SKILL.md:62`
2. Что сделает test красным, если кто-то поменяет место Ticket-ов карты в `bin/TICKETS.md`, а skill оставит прежним?
   - Ответ: проверка строки «Ticket of the map»: она ищет в `bin/TICKETS.md` тот же путь `<tickets root>/<epic>/issues/`.
   - Строки: `harness/bin/tests/to-spec-waves.test.sh:122-124`

## 5. Что нашёл review и что осталось

> VERIFIED
>
> Round 1 of worfy-polish 212 (`/worfy:to-tickets` writes Ticket files into the tickets root, not into the repository's `.scratch/`), head 5ee55664a, depth low, one lens (correctness with test coverage). No high or med finding. Step 5 of harness/skills/to-tickets/SKILL.md:62 now writes `<tickets root>/<epic>/issues/<NN>-<slug>.md` and says that `bin/ticket root` prints the absolute tickets root (the Workflow folder outside the repository in Silent mode); this matches «Ticket of the map» in harness/bin/TICKETS.md:482. The new sha256 in test/contract/harness-third-party-skills.test.ts equals the file's shasum; the THIRD_PARTY.md entry for line 62 describes the change. No other instruction under harness/ still writes Tickets into `.scratch/<…>/issues/`.
>
> Noted (low, outside the diff): harness/bin/TICKETS.md:9 still defines a Ticket as `<repo>/.scratch/<epic>/issues/NN-slug.md`, which does not hold in Silent mode; old text, not introduced here.
>
> Mutants: 2/2 red (hard `.scratch/<feature-slug>/issues/` back in the skill — 2 FAIL; the `bin/ticket root` note removed — 1 FAIL). Commands (reviewer, head 5ee55664a): to-spec-waves.test.sh exit 0 (42); plugin-neutral.test.sh exit 0 (38); vitest harness-third-party-skills contract test exit 0 (54).
>
> Review depth: low — ticket «Кто:» line
> Review tokens: 71309

Code: `harness/skills/to-tickets/SKILL.md:62-62` · key lines: 62

```md
- **Local files** → write one file per ticket under `<tickets root>/<epic>/issues/<NN>-<slug>.md` (`"${CLAUDE_PLUGIN_ROOT}/bin/ticket" root` prints the absolute tickets root; in Silent mode the Workflow folder), numbered from `01` in dependency order (blockers first). Each file's `Blocked by:` line lists the numbers of the tickets it depends on (`Blocked by: 01, 03`), or says `None — can start immediately`. Use the per-ticket file template below: one ticket per file, never a single combined file; its `## Done when` heading is the heading `tickets.done_section` of the profile (`"${CLAUDE_PLUGIN_ROOT}/bin/profile" --field tickets.done_section`). Then fill the `## Waves` table of the spec, `<tickets root>/<epic>/spec.md`, from the tickets' `Blocked by:` lines: one row `| <wave> | <tickets> | <why> |` per wave, counted from 1, ticket numbers joined by a comma and a space (`05, 06`); a ticket's wave comes after the waves of all its blockers, and tickets of one wave do not block each other. `/worfy:epic-wave` runs row N on "run wave N of epic X".
```

Code: `harness/bin/TICKETS.md:482-482` · key lines: 482

```md
- **Ticket of the map**: `<tickets root>/<epic>/issues/NN-slug.md`, numbered from `01`, with the
```

Code: `harness/bin/TICKETS.md:9-9` · key lines: 9

```md
A unit of work. The file `<repo>/.scratch/<epic>/issues/NN-slug.md`.
```
