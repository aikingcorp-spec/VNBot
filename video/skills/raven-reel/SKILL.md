---
name: raven-reel
description: Turn a talking-head clip or a voice into a finished vertical reel with word captions, a hook, zooms, cutaways, numbered points, music and effects, directed phrase by phrase around the speaker or in one of six looks. Also adds a voice from any text to speech tool. Use for reels, TikTok, Shorts, UGC style ads and AI presenter videos, with footage from the user or from HeyGen, Higgsfield or Dreamina.
---

# Make a talking-head reel

`film reel reel.json reel.mp4` does the edit: it cuts pauses, centres the face, changes the framing with the sentences, writes the captions word by word, puts pictures on the words that name them, and mixes music under the voice. You bring the clip, the words and the taste.

If `film` is missing, install it with the block at the end.

**First, in every chat:** run the install commands in this skill. They take a second when this version is already there, and replace an older version. An older program does not understand these instructions.

## Work in this order

1. Decide the one thing a viewer should remember. Write the hook as what the viewer gains or fears, at most 9 words. Do not repeat the first spoken sentence.
2. Get the clip. The user's own footage is best. For an AI presenter or cutaways read `references/providers.md`. Ask before anything costs money. Never clone a real person's face or voice without their consent, and never invent reviews or results.
3. Get the words with times. For Vietnamese run `film words clip.mp4 words.json`: it listens on this computer (94 MB are downloaded once), returns lower case words without punctuation. Correct names, numbers and sentences in `text.txt`, then `film words clip.mp4 final.json text.txt` puts your spelling on the times. Read the text against the clip; a wrong word in a caption is worse than none. Other sources: a transcript JSON (`[{ "word", "start", "end" }]`, Whisper, ElevenLabs), character times from a voice maker, or an SRT. An SRT and a plain script in `.txt` work too, but single words are then placed by estimate. If you have none of them and no tool for it, ask the user for the script.
4. `raven review clip.mp4 look` and look at the clip. Raven finds the face; set `face` (`[across, down]` from 0 to 1) only when it picks wrong.
5. Choose how it is told. When the clip explains, sells or tells something, direct it phrase by phrase: read `references/story.md` and use the template `story`. It takes the most thought and gives by far the best reel. For a quick edit take a look (below) or none. When the user has no wish, make the first 6 seconds in two looks that fit (`to` limits the clip) and let them pick.
6. Write `reel.json`, run it, then `raven review reel.mp4 check` and look at every sheet. Fix wrong words, covered faces and cutaways that do not show what is said.
7. Send the file. If it is too large to send, run it again with `--max-mb N`.

A 20 second reel takes about a minute on two CPUs, with a look 2 to 4 minutes. Start those in the background with `nohup … > reel.log 2>&1 &` and wait in steps.

## reel.json

```json
{
  "template": "host",
  "host": "clip.mp4",
  "words": "clip.srt",
  "face": [0.71, 0.4],
  "hook": "3 lỗi khiến quán mất khách",
  "accent": "#ffd60a",
  "broll": [
    {
      "src": "coffee.mp4",
      "in": 2,
      "at": "ly cà phê đầu tiên",
      "to": "mỗi sáng"
    }
  ],
  "end": { "text": "Lưu lại kẻo quên", "note": "@tenquan" }
}
```

| template | For                                                                                                               |
| -------- | ----------------------------------------------------------------------------------------------------------------- |
| `host`   | One person, full frame, cutaways cover them. Advice, stories, opinions.                                           |
| `split`  | Picture above, person below. Demos, reactions, before and after.                                                  |
| `list`   | Points fill up while the person counts. Add `points: [{ "text": "Giá", "at": "spoken phrase" }]`, 3 to 5 of them. |
| `story`  | Every phrase makes something happen around the speaker. Read `references/story.md`.                               |
| `voice`  | No person. Needs `voice` (any file with sound) and `broll` for the whole length.                                  |

## Looks

`"look": "poster"` with template `host` or `list`. Raven finds the speaker in every frame and rebuilds the picture around them. Accent, captions and cutaways follow the look; `accent` and `captions` still override it.

| look       | What it does                                                              | Suits                           |
| ---------- | ------------------------------------------------------------------------- | ------------------------------- |
| `poster`   | Huge words stand behind the head, the room falls into the dark            | Strong claims, sport, sales     |
| `paper`    | The speaker is a sticker with a white edge on coloured paper              | Tips, food, education, playful  |
| `magazine` | Cream page, serif title from `hook`, the head rises out of the photograph | Experts, health, books, luxury  |
| `cinema`   | The room melts into soft focus, quiet serif lines                         | Stories, founders, interviews   |
| `glow`     | Night colours, a ring of light, a bright edge around the speaker          | Technology, finance, music      |
| `studio`   | Clean studio in the brand colour with a disc behind the speaker           | Brands, product tips, tutorials |

- `big: [{ "at": "spoken phrase", "text": "Vệ tinh", "seconds": 2.4 }]` puts words behind the head when they are said: one to three words, the thing or the number, 2 to 4 times in a reel, not while a cutaway covers the speaker. The hook is shown there first; keep it to 4 words.
- `note` is the small line above the title of `magazine`.
- Best with one person, shot from the chest up, some space above the head. Check hands, hair and glasses on the sheets. If the edge is torn, use `cinema`, which hides it best, or no look.

## Fields

- `at` and `to` are words that are said, so they stay right after every cut. Seconds of the finished reel also work.
- `keep: [["first words", "last words"], …]` makes a short reel from a long talk: only these passages stay, in this order of the clip. Choose the hook, one idea and its proof. Never join passages so that someone says what they did not mean, and never drop a name to make praise for one product sound like praise for another without asking.
- `beside: true` on a cutaway keeps the speaker in the lower half and puts the picture on a card above. Best for explaining with screens and drawings (needs a look). Make the drawings with `film final` or `film draft` from your own HTML scene, 4:3 in the middle of the frame, large type, and time them to the `said` list that `film reel` prints.
- `stickers: [{ "src": "bee.png", "at": "phrase", "seconds": 2, "position": [0.8, 0.2], "size": 0.24 }]` lets a small picture pop up on a word: a mascot, a logo, a product.
- `from` and `to` cut a piece out of a longer clip, in its own seconds. `pauses` is the longest silence that stays (0.35); `false` keeps all.
- `captions`: `box`, `pop`, `clean`, `none`, or the ones of the looks: `tall`, `serif`, `ink`, `label`, `bright`, `card`. `clean` suits serious topics.
- `lines: [{ "at": "spoken phrase", "text": "bản dịch" }]` shows captions in another language.
- `music` is a file, or `false`. Without it Raven writes its own; `mood` is `bright`, `warm` or `deep`.
- `size` defaults to `[1080, 1920]`.

## A voice from text

Use the voice tool the user has: ElevenLabs, HeyGen, or any other with the language you need. Ask it for the whole script in one take and, if it can, for times.

- ElevenLabs `with-timestamps` returns `alignment` with a start for every character: save that JSON and give it as `words`. No times, but Vietnamese: `film words voice.mp3 words.json script.txt` finds them. Otherwise give the script itself as `words.txt`.
- Template `voice` puts the voice over `broll`, which can be the user's own footage or pictures.
- Never lay a new voice over a face that says something else. Cover the face with cutaways, or let a lip sync tool make that clip first (HeyGen `create_lipsync` or a translation).
- Clone a voice only with the clear consent of its owner.

## Judgment

- First frame: a face in motion or the result itself. No logo, no greeting.
- One cutaway every 4 to 7 seconds, 1.5 to 3 seconds long, only when it proves or shows what is said.
- 15 to 35 seconds. Cut every sentence that the viewer would not miss.
- One accent colour. The end asks for one thing.

## Install

Linux, about 200 MB, no root. If it fails, tell the user what it printed.

```sh
curl -fsSLo raven-install.sh https://github.com/tonynak04-source/Raven/releases/download/v0.4.0/install.sh &&
  echo "958d1367175e765559c31174e98c6ff1966e2497634db69578b35ba837c37cb5  raven-install.sh" | sha256sum -c - &&
  bash raven-install.sh film
```
