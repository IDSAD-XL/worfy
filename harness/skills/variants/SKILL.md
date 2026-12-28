---
name: variants
description: "Use on \"/worfy:variants\", \"show me variants\", or a request for a new screen whose layout the person has not described. Makes three working screens side by side; the person picks one or mixes their parts."
---

# Variants

Three working screens for one request, side by side on the Canvas, on the same invented data. The
person picks by eye, and may take the header of one and the list of another. The project's code
stays as it is: the set lives in the Cards' own folders, and the real screen is written after the
pick.

- **Variant**: one of the three screens, under the letter A, B or C.
- **Part**: a piece of the screen that has the same name in all three, such as Header, List,
  Details.
- **Mix**: screen D, put together from the Parts the person picked.

## 1. Offer variants, or build one screen

Offer them for a new screen, or a new layout of an old one, when the person has not said how it is
laid out. `/worfy:variants` and "show me variants" always count.

Build one screen, without the question of step 3, for a change of text, colour or spacing, for a
bug, for "like screen X", and for a layout the person has described.

Only a person can pick. A session told that it runs without a person, and a subagent, do not ask:
they build what the task says. A missing question tool alone does not mean that nobody is there.

A Product Session makes no Cards: there the request goes the way its own rules give for a prototype.

## 2. Write three directions

Read enough of the project to know its look and what the screen has to show. Then write three
directions, before any page. A direction is an answer on four axes:

1. **Layout**: a table, columns, one item at a time, a timeline, a map of areas.
2. **What comes first**: what the eye meets at the top left.
3. **Where details and actions open**: beside the list, above it, in a strip under it, in a panel
   over it.
4. **How much fits**: many short rows, or few with everything on them.

Any two directions differ in the layout and in at least one more axis; check A with B, A with C and
B with C. Colour and wording are no axis. One of the three is the screen you would have built if
nobody had asked for variants. Put it under any letter, not always A, and keep its letter to
yourself until the person has picked.

Name the Parts too: two to six, with one id and one name for all three, named by what they show.
Parts stand next to each other and never one inside another, so a direction that unfolds the details
inside the list has no Details to pick: give it another place for them.

## 3. Ask, and make nothing before the answer

Ask with AskUserQuestion. The question holds one line per direction:

```
A · <name>: <layout>; first <what>; details <where>; <how much fits>
B · <name>: …
C · <name>: …
```

The answers are `Make 3 variants` and `Build without variants`.

- `Make 3 variants`: step 4.
- `Build without variants`: build the one screen the usual way. The skill ends here.
- The person's own words: write new directions from them and ask again.

Until `Make 3 variants` you only read: no file, no Card, no subagent.

Two things may be missing, and the message says so in one sentence:

- **No AskUserQuestion**, in a session with a person: write the three lines and the two answers as
  your message, and end the turn.
- **No `create_card`** (the plugin runs outside worfy): say that there is no Canvas here to put
  three screens side by side. The lines and the answers stay the same. On `Make 3 variants` call the
  Skill tool with `worfy:prototype` and hand it the three directions; the steps below need the
  Canvas.

## 4. Make the three

Read `${CLAUDE_PLUGIN_ROOT}/skills/variants/page.md` first: the rules of a page and the brief of a subagent.

1. **Cards.** Call `create_card` three times, one after another, A first: focus mode shows them in
   this order. Each has `w` 480 and `h` 640 and a title `A · <name>`; its page carries the same
   `<title>`, which is what the header of the Card shows. Put B at the `x` of A plus 520 and the same
   `y`, C 520 further. A place that is taken comes back changed: go on from the numbers in the
   answer.
2. **`record.json`**, in the folder of Card A, before any page:

   ```json
   {"own": "B", "why": "<one sentence>", "startedAt": "<date -u +%Y-%m-%dT%H:%M:%SZ>"}
   ```

   `own` is the letter of the screen you would have built alone. Written down now, it cannot follow
   the pick.
3. **`data.js`**, once, by you; copy the same file into all three folders. A Card reads only its own
   folder.
4. **Three subagents in one message**, one per variant, each with the brief of page.md. Without
   subagents make the pages yourself, one after another, and tell the person that it takes longer. A
   page shows on its Card as soon as it is written.
5. **Check** each page against the list at the end of page.md. When two variants came out close, one
   of them is made again, once: the one that is not `own`. Still close: keep it, and say which two
   are.
6. Add `readyAt` to `record.json`. Each write there reloads Card A, so do it before you tell the
   person.

The ceiling of a set: three subagents, one variant made again, one Mix per request.

## 5. Let the person compare

Say that the three are ready, and how to see them side by side: drag over the three Cards from an
empty spot of the Canvas, press ⌘↩ (Ctrl+Enter on Windows), choose **Columns**. Name the Parts, and
say that the pick may be plain words: "header of A, list of C, and taller rows". Then end the turn.

## 6. Take the pick

- **Everything from one variant**: that variant is the result, and no Mix is made.
- **Parts of several**: read `${CLAUDE_PLUGIN_ROOT}/skills/variants/mix.md` and make Card D. A, B and C stay as they are.
- **None of them**: ask what is wrong with the three, and start again at step 2 only if the person
  wants a new set.

Then add to `record.json` `picks`, a letter for every Part, such as `{"header": "A", "list": "C"}`,
and `words`, what the person said, word for word.

## 7. Close

When the person is satisfied, and not before the pick, tell them which screen you would have built
alone and why, as `record.json` has it.

The picked page is a picture and a list of requirements. The real screen is a new piece of work in
the project's own components and with its tests; the code of the page does not go into it.
