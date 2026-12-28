# variants: the page of one variant

Read at step 4 of [SKILL.md](SKILL.md): what `data.js` holds, the rules every page keeps, the brief
of the subagent that writes it, and the check afterwards.

## The data

`data.js` sets one global, `window.VARIANT_DATA`, and all three pages show it: whoever compares two
screens must see the layout differ, not the data. It is invented, without names of people and
without real values, and it holds what breaks a layout:

- a title too long for its line;
- an empty field;
- an error;
- enough rows to scroll at the height of the Card, 640.

Texts are in the language of the project's interface. What every page has to say in the same words
(labels of states, the text of the error) is in the data too.

## The look

One look for all three, or the person picks a colour instead of a layout. Take the colours, the font
and the corner radius from the project's theme, write them once as a CSS block, light and dark, and
paste the same block into every brief. A project without a theme gets the system font and one accent
colour.

## The rules of a page

- One file, `index.html`, with its CSS and its script inside. The data comes by
  `<script src="data.js"></script>`; `fetch` reaches only https.
- `<title>` is the letter and the name of the variant, `A · <name>`: the header of the Card shows it,
  and by it the person tells A from B.
- Every Part is one element with `data-variant-part="<id>"`. Each id stands once on the page, and no
  Part lies inside another.
- **On load every Part is visible**, details included: open them on one item. A Part behind a click
  cannot be compared or picked.
- The page works like the screen: rows open, filters filter, buttons change the state. The state
  lives in memory and is gone after a reload. No `localStorage`, `worfy.data` or `worfy.ask`.
- Fields and `<button type="button">` stand without a `<form>`: a Card does not send forms.
- No address on the network: no fonts, images or scripts from outside.
- Both themes by `prefers-color-scheme`, with `color-scheme: light dark` on the root.
- **The direction holds from 380 pixels of width up**, without a sideways scroll of the page. The
  Card is 480 by 640, and three pages side by side in focus mode get about 380 each. What stands
  side by side gets narrower there; it does not stack, or two variants turn into the same column.
  Every Part starts within the first 640 pixels: a long one scrolls inside itself.

## The brief of a subagent

Fill in every `<…>`. The subagent gets its own direction whole and, of the two others, only what is
taken.

```
Write one page: <folder>/index.html. It is variant <letter> of a screen: <the request, in the person's words>.
Its title, word for word: <title><letter> · <name></title>
Read <folder>/data.js; the page shows window.VARIANT_DATA. Open no other file and no other folder.

Direction: <layout>; first <what>; details <where>; <how much fits>.
Taken by the other two, so not here: <their layouts and where their details open>.

Parts, each one element with data-variant-part="<id>", none inside another, all visible on load:
<id>: <name>, <what it shows>
…

Colours and font, paste as they are:
<the CSS block>

Rules:
<the section "The rules of a page", copied whole>

With a browser at hand look at the page once, 380 by 640 and 800 wide, repair what you see, and stop.
Answer in at most 8 lines: for each Part, where it stands and what share of the page it takes at 380 and at 800, then what you left out.
```

## The check

Read each page, not the answer about it:

- its `<title>` is the title of its Card: `A · <name>`, B, C, and `D · …` for the Mix;
- every id stands once as `data-variant-part`;
- none of `<form`, `localStorage`, `fetch(`, `http://`, `https://`, `worfy.` is in it (the
  namespace of an SVG aside);
- `prefers-color-scheme` is in it.

A page that fails is repaired in place, by you. With a browser at hand open each page at 380 by 640
and at 800 in both themes and look at it: at 380 the three must still be three layouts.

Then compare the places of the Parts at 380 by 640, pair by pair: the person sees them that narrow,
and two pages that differ at 800 may be one column there. Two variants are **close** when most Parts
stand in the same place and take about the same share of the page. The one made again gets the same
brief with one more line that names the layout to stay away from.
