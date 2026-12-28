# 04: Build this one — экран D рядом с источниками и сверка

Type: task
Status: open
Blocked by: 03
Source: [spec.md](../spec.md), «Путь человека», 4 (слова) и 5; «Сборка частей и её проверка»; «Риски», 3

Кто: агент. Глубина review — `high` (сообщение уходит в Session с другой Machine, а сверка не должна молчать о потере). Номера строк — по main `71e350647`.
Образец — [прототип](../prototype/index.html), шаг Result.

## Что получает человек

Нажимает «Build this one» и видит живой экран D, рядом — источники с обведёнными частями. Под ними сказано, что совпало, что агент изменил, чтобы части
подошли друг к другу, и что пропало без объяснения.

## Что строить

### 1. Кнопка и сообщение

- «Build this one» справа в корзине. Неактивна, пока Part не выбраны или все от одного варианта; tooltip говорит почему.
- Отправка — готовой парой каналов `cardApi.askPrepare` и `cardApi.askFinish` (`src/shared/ipc/card-api.ts`): `askFinish` с `send: true` сразу после `askPrepare`. Окна
  подтверждения нет: нажал сам человек. Новый канал не нужен, на Linked machine сообщение получает Machine Project-а.
- Получатель — Session, последней менявшая Card, иначе Orchestrator (`src/main/cards/ask.ts:128`). Кнопка называет его в tooltip. Без человека у Session отказ уже есть.
- Текст составляет код (`src/shared/variants/message.ts`): «Use the skill worfy:variants, "Build the mix"», название набора, строка на каждую Part, основа, слова человека в
  кавычках. Предел — 10 000 знаков (`ASK_TEXT_LIMIT`). Без «/» в начале: так его поймёт и Codex.
- Пока D собирается: «Building D» и что делается. Кнопка занята, второе нажатие ничего не шлёт. Ответ связи потерян — «May have been sent: check the Session».
- `d.html` не появился, а ход Session кончился — «The Session ended without D» и «Try again». Кончился ли ход, читай из состояния Session, а не по времени.

### 2. Что пишет Session

`harness/skills/variants/mix.md` дополняется. Порядок: копия основы → чужие части по одной → стыки → запись.

- `d.html` — та же форма страницы, те же id Part. A, B и C не меняются.
- `mix.json`: `version: 1`; `picks`; `base`; `changed` — до 20 строк `{ part, text }` на английском, до 200 знаков; `gone` — до 50 точных текстов кнопок и строк, которые
  убраны нарочно, с Part. Пишется последним, после `d.html`: по нему окно узнаёт, что сборка закончена.
- Четыре обычных стыка перечислены в skill-е: две части делают одно и то же; части не хватает места; часть управляла соседом, которого нет; у частей разное состояние.
- Решение меняет смысл для пользователя — Session сначала спрашивает.
- `picks` в файле не равны выбору человека — окно говорит «D was built from other picks» и предлагает собрать снова.
- Схема — в `src/shared/variants/set.ts`, чтение — в `src/main/variants/set.ts`, с теми же пределами и проверкой ссылок, что у `variants.json`.

### 3. Экран результата

- D крупно, рядом источники поменьше, взятые части обведены. Ширина и тема общие. На узком Node источники встают под D.
- «Compared with the sources» — строка на Part. «Changed to fit» — строки `changed`; пусто — «Nothing had to change». «Your words» — слова человека.
- «Change the picks» возвращает к выбору; D остаётся в папке до следующей сборки, следующая его заменяет.
- Всё от одного варианта — сборки нет, результатом считается он: экран показывает его как D с подписью «All of B».

### 4. Сверка

- Чистая функция `src/shared/variants/compare.ts`. Вход — ответы `variant.parts` (Ticket 02) от D и источников: **первые после загрузки**, одной ширины, до щелчков человека. На экране
  результата рамки создаются заново, поэтому состояние у всех начальное.
- Для каждой Part сравниваются видимый текст по строкам и список кнопок и полей. Пробелы сжаты, порядок не важен, повторы считаются.
- Итог Part: «the same elements and words as in C»; «as in C, without its filter row», если пропажа есть в `gone`; «Not as in C: “Late”, “All” and 3 more» — до пяти текстов.
- Нового в D, чего нет в источнике, показывается так же: «New: …».
- Источник или D не ответили за 2 секунды — «Could not compare: List». Пустой ответ не считается совпадением.
- Это повод посмотреть, а не ошибка: «Use in the Project» он не запирает. Под списком строка «This does not check what the buttons do».

### 5. Слова, которых код не понял

- «Your words» не пусто и код не нашёл в них ни одной Part — рядом кнопка «Ask the Session to read it». Она шлёт слова тем же путём.
- Session пишет `read.json`: `{ words, picks, rest }`. Окно показывает «Read as: Header of A, List of C» и «Use these». Без нажатия выбор не меняется. `words` не равны нынешним —
  файл не показан.

### 6. Чужой текст

`mix.json` и `read.json` написал агент. На экране это простой текст, без Markdown и ссылок, скрытые знаки видны (`src/shared/visible.ts`). На Linked machine строки проходят
Masking Project-а, как прочие тексты агента (`textForLinked`, `src/main/agent/client-events.ts`). Сами страницы идут как файлы Card-а, как сейчас.

## Чего здесь нет

«Use in the Project» (05). Проверки поведения кнопок. D из нескольких наборов и истории прежних D.

## Где в коде

- Новые: `src/shared/variants/message.ts`, `src/shared/variants/compare.ts`, `src/renderer/variants/MixResult.tsx`
- `src/shared/variants/set.ts`, `src/main/variants/set.ts`, `src/shared/ipc/cards.ts`, `src/renderer/variants/VariantSet.tsx`, `PickBasket.tsx`
- `harness/skills/variants/mix.md`, `harness/evals/lib/coverage.json`, case `variants-mix` (новый)
- Read only: `src/main/cards/ask.ts`. Одновременно у Card-а может ждать один вопрос; отказ покажи словами.

## Готово, когда

Каждый test красный без своего изменения; в «Итог» — какой mutant это показал.

- [ ] Unit test `message`: точный текст для двух Part и слов; длиннее 10 000 знаков — отказ до отправки.
- [ ] Unit test `compare`: совпало; пропажа названа в `gone`; пропажа не названа; новое; повтор одной кнопки; пустой ответ — не совпадение.
- [ ] Contract test: нажатие отправляет одно сообщение Session-у, менявшей Card; она закрыта — Orchestrator-у; Autopilot-у — отказ и ничего не отправлено.
- [ ] Contract test с двумя Machine: сообщение получила Machine Project-а; Read only — кнопка неактивна, канал отказал; секрет в `changed` пришёл placeholder-ом.
- [ ] Contract test: `d.html` без `mix.json` — ещё Building; другие `picks` — предложение собрать снова; рамки A, B и C при записи `d.html` не перезагружены.
- [ ] Component test: «Read as» ничего не меняет без «Use these»; «Change the picks» возвращает прежний выбор.
- [ ] `pnpm eval:harness -- --changed origin/main`: case `variants-mix` прошёл — `d.html` и `mix.json` есть, A, B и C не изменились.
- [ ] Снимки в обеих темах, широкий и узкий Node посмотрены и сравнены с прототипом.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
