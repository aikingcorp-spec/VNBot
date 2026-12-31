# Direct a reel phrase by phrase

`"template": "story"` makes something happen on every phrase: the key words stand huge behind the head as they are spoken, things come in around the speaker, and the picture changes shape when the subject does. Use it for ideas, explanations, product stories and founders. It needs a person in the clip and `words` with real times.

## Think first, then write beats

1. Read the transcript aloud and cut it into phrases of 1 to 3 seconds. Each phrase is a beat.
2. For every phrase ask: **what would the viewer have to see to understand this with the sound off?** That is its picture. A phrase about too many tabs shows tabs crowding in; "work gets passed on" shows work travelling. A picture that is only decoration goes.
3. Choose one world of things and keep it. The same figure that is introduced in second 5 does the work in second 15 and stands in the end picture.
4. The end answers the beginning: nine tabs first, one tab last.
5. Only show what the speaker says or what is true. Never invent numbers, names of customers or results.

## Work in steps

```sh
film reel story.json beats.jpg    # one picture of every beat, in half a minute
film reel story.json reel.mp4     # the reel, 3 to 5 minutes for 45 seconds on two CPUs
```

Look at `beats.jpg` before every render. Fix covered faces, words nobody can read in time and beats that say the same thing twice. Then act on each line in `warnings`: they name stretches where nothing new happens, text that is gone too fast and words the font cannot draw.

## The file

```json
{
  "template": "story",
  "host": "clip.mp4",
  "words": "words.json",
  "accent": "#c6da5c",
  "mood": "warm",
  "cast": { "linh": { "src": "linh.png", "name": "Mỹ Linh" } },
  "beats": [
    {
      "say": "vẫn mở *một đống* **tab**",
      "show": {
        "kind": "crowd",
        "items": ["Viết bài", "Dịch", "Ý tưởng"],
        "dead": "phí",
        "to": "phí đấy"
      }
    },
    { "at": "hơi bị phí", "say": "hơi bị ***phí***", "mood": "hold" }
  ],
  "end": {
    "say": "**Một tab** *là đủ.*",
    "title": "Tab 1: cả team",
    "text": "vnbot",
    "note": "vnbot.run",
    "who": ["linh"]
  }
}
```

`keep`, `from`, `to`, `pauses`, `face`, `music`, `mood`, `accent` and `size` work as in every reel. `cast` holds the figures and products: PNG with a clear background, SVG or JPG.

A beat:

- `at` is the spoken phrase that starts it; the first beat needs none. It lasts until the next one, or `to`.
- `say` is what stands on screen: plain words small, `*slanted*`, `**huge**`, `***huge in the accent colour***`, `~crossed out~` around any of them. Each part appears when it is spoken. Shorten what is said to 2 to 6 words, one part huge.
- `show` is one block or a list. It may have its own `at` and `to`, so it can stay through several beats while the words change.
- `mood` steers the music from here: `calm`, `hold` (it holds its breath), `groove`, `resolve`. Put `hold` on the turn of the story.

## Blocks

Around the speaker:

| kind      | For                                           | Fields                                                                                                                 |
| --------- | --------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `crowd`   | Too much of something, or a team that gathers | `items`: texts (windows) or `{ "who" }`, up to 9; `text` in the windows; `dead`: phrase at which they go grey and fall |
| `figure`  | Someone or something is introduced            | `who`, `side`: `left` or `right`                                                                                       |
| `cards`   | Two to four people, steps or things           | `items`: `{ "who" or "text", "name", "note", "at" }`                                                                   |
| `chore`   | The same step by hand, again and again        | `count` 2 to 5, `stamp`, `press`: phrase of the first click                                                            |
| `keys`    | A shortcut, a habit that goes                 | `keys`, `press`                                                                                                        |
| `approve` | A decision that stays with the viewer         | `title`, `note`, `yes`, `no`, `done`, `press`                                                                          |
| `count`   | One number that matters                       | `count`, `from`, `unit`, `note`                                                                                        |

With the speaker as a card below:

| kind      | For                                  | Fields                                                                                                       |
| --------- | ------------------------------------ | ------------------------------------------------------------------------------------------------------------ |
| `chat`    | One message sets work going          | `who`, `note`, `hello`, `text`, `typed`: phrase; `team`: `{ "who", "job", "at" }`, `assign`, `done`: phrases |
| `flow`    | Work goes from one to the next       | `item`: `{ "title", "text" }`; `stops`: `{ "who", "at", "adds", "text" }`                                    |
| `picture` | A screen recording, photo or cutaway | `src`, `in`, `focus`, `note`                                                                                 |
| `versus`  | Before against after                 | `left`, `right`: `{ "title", "items" }`; `right.at`                                                          |
| `points`  | A list that gets its ticks           | `title`, `items`: `{ "text", "at" }`, up to 5                                                                |

## Judgment

- Something is on the move in the first frame. The first block starts at once when its beat has no `at`.
- Change the layout when the subject changes, two to four times in a reel, not in every beat.
- Never use the same block three times in a row, and never more than one huge part in a beat.
- Prefer real screens (`picture`) over drawings when the viewer should believe it.
- Watch the render once without sound. If the story is not clear, the pictures are wrong, not the speed.
