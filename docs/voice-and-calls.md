# Voice and calls

Talk to your bots instead of typing, have them read replies aloud, or call them.

## Set up a voice provider

Your server may supply a default voice connection. To use your own, open **Settings → Voice**,
pick a **Provider** and add its **API key**:

- **ElevenLabs**, **OpenAI**, **Fish Audio** and **xAI** can speak and transcribe. If xAI is
  connected in **Models**, with a SuperGrok or X Premium sign-in or a key, leave the **API key**
  empty to use that connection.
- **OpenRouter** speaks and transcribes with models from many providers. If OpenRouter is
  connected in **Models**, leave the **API key** empty to use that connection. **Speech model**
  suggests the models OpenRouter lists, and each model has its own voices. A model that returns
  only raw audio is converted to WAV, so it still plays. Speech is billed on your OpenRouter
  account; VNBot does not track that spend.
- **Cartesia** speaks only.
- **Self-hosted** uses your own OpenAI-compatible speech server, such as Kokoro or Whisper. Enter its
  **Server URL**. If the server only speaks, turn off **Transcribe audio**, then connect or
  reconnect to apply the change. If another server transcribes, enter its **Transcription server URL** and
  **Transcription API key** if it needs one.
- **macOS** uses the voices installed on the Mac running your server, with no key. It appears only
  when the server runs on a Mac.

Then choose a **Voice**, and use **Hear a sample** to check it. **Speech model** and
**Transcription model** let you pick the provider's models.

With an **OpenAI** API key, **Call model** picks the model that talks during live calls:

- **GPT Realtime** is the default.
- **GPT Live 1.2** keeps the conversation going while your bot works. It answers small talk, simple
  facts and today's date itself, and hands everything else to the bot, which uses its own model
  and tools. Your OpenAI account needs access to GPT Live. It has more voices than the other
  OpenAI models; replies read aloud use **Marin** when you pick one that only GPT Live has.
- **GPT Live 1.1** is the previous version, with fewer voices.
- **GPT Live (ChatGPT)** is GPT Live on your ChatGPT plan instead of your OpenAI key. First choose
  **Sign in with ChatGPT** under **OpenAI Codex** in **Settings → Models**. OpenAI does not
  document this route for apps like VNBot, so it is unofficial and can stop working at any time.
  It has its own voices. A call never moves to your key: when the sign-in has expired, or your
  plan has no voice time left, the call ends and says why. Dictation, replies read aloud, voice
  samples and phone calls still use the key. Your server must be able to send UDP traffic out.

Voice settings apply to every [space](./spaces.md). A space can customize them in its settings.

## Talk instead of typing

On web and desktop, hold the microphone in the composer and speak; release to send. Slide up to
lock recording so you don't have to keep holding.

On mobile, tap the microphone to dictate into the message box. Tap **Stop dictating** to finish,
then review or send the text.

## Hear replies

- To hear one reply, choose **Speak this reply** on the message.
- To hear every reply from a bot, open its settings, expand **Advanced**, and turn on
  **Read replies aloud**. The **Voice** next to it overrides your default voice for that bot.

## Call a bot

On web and desktop, choose **Call** at the top of the chat. On mobile, open a one-to-one bot chat
and tap the waveform **Call** button beside the empty message box. **Send** appears there instead
when there's something to send. During a call you can
**Mute**, open the **Transcript**, minimize the call and keep using the app, or **Hang up**. The
transcript stays in the chat afterwards.

Bots can call you too: ask "call me at 5 to go over the day", or a bot may call when you've missed
the same reminder several times. You'll see that the bot is calling you; answer or **Decline**. A
missed call shows **Call back** in the chat.

## On mobile

To use the phone’s built-in voice instead, choose **This device** in **Settings → Voice**.
System voice quality varies. Choose **Device voice** in a bot’s settings to change its voice.
You can choose any voice installed on the phone, including one in another language.
Automatic call language still uses the configured provider to transcribe your microphone audio.

During calls, the microphone stays closed while the bot speaks and reopens after a short pause to
avoid picking up the reply from the speaker. When the app is in English, on-device speech
recognition follows the phone's preferred language. To use Portuguese recognition on a phone
set to English, choose **Português (Brasil)** in **Settings → General → Language**.

On Android, a call keeps going with the screen off.

On Apple Watch, you can speak to a bot from any chat, or assign the **Talk to Bot** shortcut to
the Action button on Apple Watch Ultra to open a chosen bot and start listening. With a live voice
provider connected, both start a live call instead, and so does a bot on the watch face. See
[Apple Watch](./mobile-app.md#apple-watch).

## Join a meeting

Open **Meetings** in a bot chat to send the bot to Zoom, Google Meet, or a Microsoft Teams work meeting and get a speaker-labeled transcript. See [Meetings](./meetings.md) to join a call, find the transcript, and ask about it.
