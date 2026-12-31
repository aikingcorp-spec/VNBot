---
name: raven-video
description: Edit video files into a finished MP4 with the raven command line tool. Use for cutting clips, promos, interviews with captions, montages set to music, vertical versions, titles, logos and transitions.
---

# Edit video with raven

`raven` turns one JSON job into an MP4. It keeps finished segments, so after a small change only the touched seconds are encoded again. Run `raven doctor` first. If the command is missing, install it (Linux, 8 MB, no root). If that fails, tell the user what it printed.

```sh
curl -fsSLo raven-install.sh https://github.com/tonynak04-source/Raven/releases/download/v0.4.0/install.sh &&
  echo "958d1367175e765559c31174e98c6ff1966e2497634db69578b35ba837c37cb5  raven-install.sh" | sha256sum -c - &&
  bash raven-install.sh
```

**First, in every chat:** run the install commands in this skill. They take a second when this version is already there, and replace an older version. An older program does not understand these instructions.

## Work in this order

1. `raven probe FILE` for every source. Note its length and shape. To see what a source contains, run `raven review FILE NEW_DIR` and look at the sheets.
2. Write `job.json`. Run `raven check job.json` and fix errors. Read each entry in `warnings` and fix it unless you meant it.
3. `raven render job.json draft.mp4 --preview --force`
4. `raven review draft.mp4 NEW_DIR` and look at every sheet. The number on each picture is its frame. Divide by fps for seconds. Check that text is readable, inside the frame and off faces, that cuts land where you meant, and that no shot is empty or repeated by accident.
5. Fix the job and repeat 3 and 4. Then `raven render job.json final.mp4`. If sending the file fails because it is too large, render again with `--max-bytes` a little under the stated limit, such as `48M`.

Renders longer than about a minute of video can outlast the time limit of one command. Run them in the background and wait in steps:

```sh
nohup raven render job.json final.mp4 </dev/null >render.log 2>&1 &
echo $! >render.pid
```

```sh
timeout 200 tail --pid="$(cat render.pid)" -n 3 -f render.log   # repeat until it ends by itself
```

stdout is one JSON result. Exit 2 means the job is wrong and the message names the field. Exit 3 is a missing program, 4 a memory, disk or size limit, 5 a failed render.

## Job

```json
{
  "version": 1,
  "size": [1920, 1080],
  "fps": 30,
  "shots": [
    {
      "src": "talk.mp4",
      "in": 12.5,
      "duration": 4,
      "zoom": [1, 1.08],
      "focus": [0.6, 0.4]
    },
    {
      "src": "city.mp4",
      "in": 3,
      "duration": 2.5,
      "speed": [2.5, 1],
      "look": "warm",
      "transition": { "type": "whip-left", "duration": 0.3 }
    },
    {
      "color": "#101418",
      "duration": 2,
      "transition": { "type": "fade", "duration": 0.4 }
    }
  ],
  "layers": [
    {
      "text": "Lan Anh\nFounder",
      "style": "lower-third",
      "at": 0.6,
      "duration": 3
    },
    {
      "text": "One city, one day",
      "style": "title",
      "at": 4.3,
      "duration": 1.9
    },
    { "image": "logo.svg", "at": 6.7, "duration": 1.8, "size": 0.35 }
  ],
  "audio": [
    { "src": "talk.mp4", "in": 12.5, "duration": 6.5 },
    { "src": "music.mp3", "gain_db": -18, "fade_in": 0.5, "fade_out": 1.5 }
  ]
}
```

Paths are relative to the job file. Times are seconds. Sizes are pixels and must be even: `[1080, 1920]` for vertical, `[1080, 1080]` for square. Only the fields below exist.

**shots** play one after another. The video is as long as all `duration` values together.

- `src` (video or picture) or `color`. `in` is where to start in the source. `duration` is time on screen.
- `speed` 0.1 to 16. A shot uses `duration × speed` seconds of source. `[2, 0.5]` slows down during the shot.
- `zoom` 1 to 4. `[1, 1.1]` is a slow push in. `focus` `[x, y]` from 0 to 1 is the point kept in frame when cropping or zooming.
- `reverse`, `flip`: true or false. Keep reversed shots under 5 seconds.
- `look`: `none` `warm` `cool` `mono` `punch` `film`. `hit`: `none` `flash` `glitch` `slam`, an accent on the first frames.
- `transition` blends from the previous shot during the first `duration` seconds of this one: `fade` `fade-black` `fade-white` `whip-left` `whip-right` `push-up` `wipe-left` `wipe-right` `circle` `zoom`. Leave it out for a hard cut.

**layers** are drawn over the shots. `at` is time in the finished video.

- `text` with `style`: `title` `caption` `lower-third` (first line name, second line role) `kicker` (small tag). Long text wraps. `\n` breaks a line.
- or `image`: an SVG or PNG.
- Optional: `position` `[x, y]` of the center from 0 to 1 (for `lower-third`, x is the left edge), `size` as a fraction of the short side (text height, or image width), `color`, `accent`, `enter` and `exit`: `none` `fade` `rise` `slide`. A layer that lasts to the end of the video stays on the final frame.
- The built-in font covers Vietnamese and Latin. For other scripts list font files in `fonts` and name the family in the layer's `font`.

**audio** tracks are mixed. Shots are silent, so add the source again here to hear it, with `in`, `at`, `duration`, `gain_db`, `fade_in`, `fade_out`.

## Editing judgment

- Open on the strongest picture. State the point in the first two seconds.
- Speech leads the cut. Keep one unbroken voice track and place cutaways over it. Time each caption to the words, at most two lines, at least one second on screen.
- With music, find the beat length (60 / BPM) and make shot lengths multiples of it.
- Hard cuts by default. Use a transition for a change of place or time, and one or two types in a video. Save `hit` for strong beats.
- Splitting one continuous take is not a cut. Skip ahead, change the framing clearly or use another source. Trim away blocked, blurred or empty moments. Use different moments of a source, not the same second twice. Vary framing between neighbouring shots of the same subject.
- For vertical video from wide footage, set `focus` on the subject and check the sheet.
- One message on screen at a time. Hold a title long enough to read it twice. End with a clear last frame of 1.5 seconds or more, with what the viewer needs to act on.
