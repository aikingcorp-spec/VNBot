---
name: raven-film
description: Make a finished product film (motion graphics, 3D phone, chat close-ups, transitions, music and sound effects) from a short script with the film command. Use for launch videos, feature explainers, ads and social clips without footage or with a few clips.
---

# Make a product film

You write words and choose scenes. `film` handles camera, light, type, transitions, motion blur, music and sound effects, all on the beat.

**First, in every chat:** run the install commands in this skill. They take a second when this version is already there, and replace an older version. An older program does not understand these instructions.

## Set up once

Run `film blocks`. If the command is missing, install it (Linux, about 200 MB, no root). Tell the user the first film takes a few minutes longer. If it fails, tell the user what it printed.

```sh
curl -fsSLo raven-install.sh https://github.com/tonynak04-source/Raven/releases/download/v0.4.0/install.sh &&
  echo "958d1367175e765559c31174e98c6ff1966e2497634db69578b35ba837c37cb5  raven-install.sh" | sha256sum -c - &&
  bash raven-install.sh film
```

## Work in this order

1. Read the brief. Write one sentence: who is this for, what hurts, what changes. Collect facts, the logo, the brand colour and any characters. Never invent product claims, prices or customers. Example names in a story are fine.
2. `film blocks` lists the scenes and their fields.
3. Write `script.json`, then `film build script.json scene-1`. Fix every error. Fix each warning unless you have a reason.
4. `film still scene-1/index.html sheet.png --cols 4 T...` with two or three times per scene from the list that `build` printed. Look at the sheet. Fix wording that is cut, tiny, untrue or dull.
5. Repeat 3 and 4 at least twice with a new folder each time. Then make the film (see below).
6. `film study film.mp4 report` and explain or fix long still or dark stretches.
7. Send the film to the user as a file. Only if it is too large to send: `film fit film.mp4 small.mp4 --max-mb N`. This takes a minute and does not draw the film again.

## Making the film takes minutes

30 seconds of film take 4 to 10 minutes on a small computer, longer than one command may run. Tell the user the wait first. Start it in the background, then wait in steps in the same turn:

```sh
nohup film make script.json film.mp4 </dev/null >film.log 2>&1 &
echo $! >film.pid
```

```sh
timeout 200 tail --pid="$(cat film.pid)" -n 2 -f film.log   # repeat until it ends by itself
```

The log shows the time left. `film.mp4` appears only when it is complete. Make one film at a time.

## Script

The installer prints the path of a complete example.

```json
{
  "bpm": 90,
  "mood": "warm",
  "brand": {
    "name": "…",
    "accent": "#d9822b",
    "logo": "logo.svg",
    "recolor": "#1a1a1a",
    "mark": "mark.svg",
    "characters": { "bee": "bee.svg" }
  },
  "scenes": [
    { "type": "rush", "items": ["…"] },
    { "type": "end", "line": "…", "url": "…" }
  ]
}
```

- `accent` sets every colour of the film. `mark` is the small symbol; its outline also opens the last scene. `recolor` is the dark colour in the logo that must turn light on dark scenes.
- `mood`: `warm`, `bright` or `deep` music. `bpm` 80 to 100 suits most films.
- Characters are SVG files. A group whose id ends in `eyes` blinks.
- Every scene may set `beats` (length), `look` (`brand` `cool` `warm` `bright` `paper`) and `via`, how it arrives: `cut`, `iris` (a circle opens from the last action), `shape` (the mark opens), `whip`, `match` (into `route`). Leave them out at first: the defaults are chosen to work.

## What makes it good

- 20 to 35 seconds, 6 to 9 scenes: hook, answer, proof, turn, relief, close. Cut a scene before you squeeze one.
- Tell one story with one person and one task from start to finish. The same order, name or number returns in later scenes, and the arithmetic is right.
- Hook with the viewer's own problem in their own words, not with the product name.
- One idea a line. Titles up to 6 words, rows up to 5, results up to 6. Say it the way a person would say it aloud, in the viewer's language with correct accents.
- Close with `end` (phone over a horizon) or `cast` (the characters, large). Pick the one that fits the story.
- In `decision`, give `message`: people trust an approval when they can read what goes out.
- `tour` shows several helpers handing work on. `decision` is the moment of tension: use it once, late, for something that matters.
- Change `look` between neighbours. Dark after bright after paper keeps the eye awake.
- The last line promises one thing. The address stands alone.

## Beyond the ready-made scenes

`film build` writes ordinary HTML. Edit `index.html`, or draw a whole film yourself with the scene contract in the film README, then use `film still`, `check`, `draft` and `final` on it.
