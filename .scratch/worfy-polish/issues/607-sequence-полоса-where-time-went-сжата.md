# 607: Sequence: полоса «Where time went» сжата в колонку времени

Type: task
Status: open
Blocked by: None — can start immediately
Source: проба копии worfy 0.4.0+61b251e с выдуманными данными, 30 декабря 2026 (Orchestrator)

Кто: агент. Глубина review — `medium`.

## Что случилось

1. `src/renderer/agent-turn/sequence.css:82` и `:272`: один класс `.w-seq__time` у двух разных элементов — у полосы «Where time went» над схемой и у времени в строке схемы. Второе правило даёт полосе `position: absolute`, ширину 40 px и центр по высоте: заголовок стоит в три строки в колонке времени, поверх схемы, а не над ней во всю ширину. Обратно, время каждой строки получает от полосы `border-bottom` и отступы: черта под каждым временем.
2. `src/renderer/assistant/assistant.css:476` и `:924`: то же с `.w-asst-note` — заметка на карточке речи (`parts.tsx:297`) и заметка worfy в чате (`AssistantPanel.tsx:555`).
3. `src/renderer/guide/topics/sessions/en.json:9` и `ru.json:9`: Guide пишет, что в шапке Session стоят Model, Effort и Permissions. Их там больше нет: они под полем ввода.

## Что делаем

- Развести имена: у каждого элемента свой класс. После правки посмотреть обе пары на картинках: числа полосы, длинный ход, узкое окно, окно Subagent-а.
- Test по всем файлам стилей: одно и то же имя класса не описано на верхнем уровне одного файла дважды с общими свойствами. Повтор без общих свойств (сейчас их пять: `.w-pr-inbox`, `.w-library__story`, `.w-composer__error`, `.w-browser-frame__header`, `.w-browser-frame__title`) объединить или разрешить с причиной.
- Guide: текст по нынешней шапке, обе страницы.

## Готово, когда

- [ ] Test красный на нынешних стилях и называет оба имени.
- [ ] Картинки в обеих темах: полоса над схемой во всю ширину, время строк без черты под ним, обе заметки Assistant-а.
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` — exit 0; `ci-ok` зелёный на head PR.
