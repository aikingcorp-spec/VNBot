# Recommended services

Three are enough. The plugin already lists their official MCP servers, so the user only signs in; the plan and credits are the user's own. Use the tools the server offers and read their descriptions, because names and models change. Say what a call will cost, or that you cannot tell, before the first paid one.

| Need                                             | First choice          | Why                                                                               |
| ------------------------------------------------ | --------------------- | --------------------------------------------------------------------------------- |
| A presenter who says an exact script             | **HeyGen**            | Stock avatars, the user's own avatar, many languages, returns one clip with voice |
| UGC style product ads, a person with the product | **Higgsfield**        | Marketing Studio, plus many video models behind one login                         |
| Cutaways and short scenes, cheap tries           | **Dreamina** (CapCut) | Seedance video and Seedream pictures                                              |

Do not use three when one is enough. Most reels need one presenter clip and two or three cutaways, and phone footage of the real shop or product beats a generated one.

## HeyGen presenter

- MCP: `create_video_from_avatar` with the exact script, a voice in the language of the script and `aspectRatio` `9:16`. The Video Agent makes a whole edited video instead; you only need the person here.
- CLI, when it is installed and signed in: `heygen voice list`, `heygen avatar looks list`, then `heygen video create -d '{"type":"avatar","avatar_id":"…","voice_id":"…","script":"…","aspect_ratio":"9:16","resolution":"1080p"}' --wait` and `heygen video download ID --output-path host.mp4`.
- Write the script as speech: short sentences, numbers as words, no headings. Listen for wrong names and prices.
- Ask for a plain background and no captions.

## Higgsfield

- MCP or the `higgsfield` CLI. `higgsfield model list` shows what exists today. `marketing_studio_video` makes UGC style clips: `higgsfield generate create marketing_studio_video --prompt "…" --image product.png --aspect_ratio 9:16 --duration 15 --generate_audio true --wait`.
- A generated person is an actor. Never present one as a real customer.

## Dreamina

- MCP, or the official CLI `dreamina-canvas`. Which models are open depends on the account and country, so check before you promise one.
- Good for cutaways: one subject, one movement, 4 to 5 seconds, no text in the picture.
- Several cutaways of the same place or person: make one careful wide still first and give it as the reference for every clip.

## Files

Download results into the working folder at once; links expire. Keep the prompt beside each file, so that a shot can be made again.
