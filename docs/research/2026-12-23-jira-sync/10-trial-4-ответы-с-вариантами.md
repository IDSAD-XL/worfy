# Trial 4: у вопросов есть варианты, у вариантов — действия

Дата: 2026-12-27. Пробный шаг перед кодом: держится ли на настоящих ответах модели экран, где ответ человека сразу переставляет story и меняет объём.

Два из восьми epic-ов [trial 3](09-trial-3-reader-отдельно.md), RATIS-2389 и KUDU-3725, Sonnet, по одному запуску. На входе только факты Reader-а из trial 3, код того
дня и таблица прошлых изменений. Новое в схеме: у вопроса два-три варианта, ровно один помечен `proposed`; у варианта — последствие словами и действия из
закрытого списка.

## Что вышло

- **Цена:** 108–112 тысяч token-ов и 2–2,5 минуты на epic. Схема соблюдена, у каждого вопроса ровно один `proposed`.
- **14 вопросов, 31 вариант, у 12 вариантов есть действие.** Действий 13, потому что у одного варианта их два:

  | Действие | Что значит | Сколько |
  |---|---|---|
  | `set_size` | другой класс story | 5 |
  | `add_story` | story, которой в Jira нет | 4 |
  | `wait_for` | story ждёт внешнего события | 1 |
  | `shift_epic` | сдвиг диапазона epic-а в строках | 3 |

- **Смена класса, новая story и ожидание держатся:** они опираются на место в коде или на прошлое изменение. Сверены 11 ссылок на строки кода, все верны.
- **Сдвиг в строках не держится.** Два из трёх были оценкой на глаз и значили «эту story не делаем», а такого действия в списке не было. Третий опирался на
  одно изменение, которое потом откатили.
- **KUDU-3725:** первый же вопрос — настоящий дефект законченной первой story: предел на server не держится внутри одной пачки. Проект потом исправлял
  его дважды.
- **RATIS-2389:** то, что проект ниже по цепочке откажется от новой зависимости, разбор не предвидел. О пути зависимости он спросил по другой причине.

## Что поменяли

`shift_epic` убран, вместо него `leave_out` — вывести story из epic-а. Чисел в строках модель у вариантов больше не называет: диапазон двигает код, на
разницу классов. Действий осталось четыре: `set_size`, `add_story`, `leave_out`, `wait_for`.

Ответ по RATIS-2389 стоит в [прототипе экрана](prototype.html). Два варианта вопроса 5 там уже переведены на новый список: у «Leave it out of this epic»
сдвиг заменён на `leave_out`, у «Linked to the client traces» сдвиг убран и осталась смена класса.

**Чего этот шаг не показывает:** насколько точен класс после ответа. Один запуск на epic ничего не говорит и о случайности.

## Что добавлено в задачу исследователя

Остальное — как в [09](09-trial-3-reader-отдельно.md#задача-исследователя). Дословно, со старым списком действий; `scoping.json` пишется по этой схеме:

````text
{ "triage": {"class": "L", "advice": "Research"},
  "recommendation": "Plan it now|Ask the team|Not now|Split",
  "outcome": "one sentence: what a user of the project can do afterwards",
  "epic": {"tickets_low": 8, "tickets_high": 14, "src_low": 2000, "src_high": 6000},
  "stories": [{"id": "APP-101", "name": "its name in plain words, up to 8", "size": "S|M|L|XL", "fitness": "Ready for an agent|Needs an answer|Needs a person",
               "after": ["APP-100"], "where": "path:line", "note": "one sentence a person must know before it starts"}],
  "questions": [{"id": "q1", "short": "2-3 words", "ask": "the question", "why": "why it changes the work, one or two sentences", "where": "path:line, or the story",
                 "stories": ["APP-101"],
                 "options": [{"text": "the answer in a few words", "consequence": "one line in plain words", "proposed": true, "basis": "what in the code, the facts or history.tsv the effects rest on",
                              "effects": [ … ]}]}],
  "contradictions": [{"title": "…", "text": "…"}], "risks": [{"title": "…", "text": "…"}],
  "assumptions": ["…"], "similar": [{"key": "…", "src_lines": 204, "why": "…"}] }

**Questions.** All of them, best first; the first five are on the first screen. Each has two or three options, exactly one `proposed`. `stories` names the
stories that cannot start without the answer; a question that holds no story has an empty list.

**Effects.** What the option changes against the stories and the range as you wrote them. They are written for the state in which every question has its
`proposed` option, so a proposed option mostly has an empty list. Only these four, and an empty list is a good answer:
- `{"do": "shift_epic", "src_low": -100, "src_high": 300}`: moves the range of the whole epic, in source lines;
- `{"do": "set_size", "story": "APP-101", "size": "L"}`: another class for a story;
- `{"do": "add_story", "id": "new-1", "name": "…", "size": "S", "after": ["APP-101"]}`: a story Jira does not have. If the proposed option adds one, it is written there and not under `stories`;
- `{"do": "wait_for", "story": "APP-101", "what": "a release of …"}`: a story that waits for something outside the epic.
Do not invent a number: a shift without a basis in the code or in `history.tsv` is left out, and `basis` says "no basis for a size". A consequence in words is
still written.
````
