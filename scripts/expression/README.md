# Studio expression / V4

`@prism-shadow/EverMemoryArchive/expression` exposes the [browser-safe implementation](../../packages/ema-expression/src/index.ts)
through EMA. No new service, client dependency, speaker data or avatar asset. It measures **when**,
not **what** someone feels. No inference on QQ, text, chat history or another person's voice.

- Studio can attach a typed delivery to a fresh Actor action. Only the saved companion
  bubble can select speech prosody; the voice request still takes ids, never free-form text.
  Without a cue, use the original voice and lip sync. Playback remains opt-in.
- After decoding, for an explicit joy cue and a mounted stage, call
  `planSmileTiming(pcm, sampleRate)` once on mono float PCM, then
  `smilePhase(elapsedMs / durationMs, plan.shiftMs, durationMs)` from the audio clock.
  Shift the four expressive targets only, not the independent jaw. Keep the 31–61% hold.
  No silent reply starts a synthesis. On interruption or end clear the pose.
- A 10 ms power series normalised to the clip peak supplies 11 local dB features
  out to ±80 ms. A frozen 11→8 tanh→1 sigmoid MLP (105 scalars, including biases)
  estimates frame activity. Its first moment gives a centre, not a phoneme boundary.
  Guardrails reject quiet/flat input, short transients, separated phrases and durations
  outside 0.4–2.5 seconds. Shift is limited to 18% or 220 ms, whichever is smaller.
  Rejection keeps fixed timing **within that beat**, not a cutoff for the reply.
- In Studio, replies over 2.5 s use a phrase track: detect voiced runs, place local
  accents near energy troughs and reuse the frozen short-phrase estimator per beat.
  One full smile; a lighter expression carries through subsequent accents. Relax in real
  pauses and return the gaze at a final question. These are staging heuristics, not
  word timestamps or a new emotion classifier. The jaw still follows the entire clip.
  Without speech, use a bounded reading window. Not a streaming or denoising model.

## Reproduce without a TTS account

```sh
pnpm --filter @prism-shadow/EverMemoryArchive... run build
node scripts/expression/train.mjs
node scripts/expression/evaluate.mjs /path/to/free-spoken-digit-dataset/recordings
```

The trainer only generates 1,400 synthetic power contours (not recorded waveforms),
and verifies all coefficients by retraining. It uses a separate 240-sequence gate
calibration and 480-sequence synthetic test split. Frame labels are the synthetic pulse
support. Synthetic centre error is not a perceptual score.

External check: [Free Spoken Digit Dataset](https://github.com/Jakobovski/free-spoken-digit-dataset/tree/26eb9aaf76e81b692f806f9140c2d2777410d7a1)
by Zohar Jackson et al. (CC BY-SA 4.0). Not included. Evaluate all 3,000 human English
digit clips, 8 kHz, with the frozen weights. Place a recording into two equal-length
windows 123 ms apart; compare the difference of predicted shifts against 123 ms.
Add a fixed 2 ms click or a shared uniform noise bed at 10 dB SNR for stress testing.
Count every abstention as its actual fixed output, not as a missing row.

| mean absolute tracking error (ms) | fixed | −20 dB gate | V4 incl. fallback | V4 accepted pairs |
| --- | ---: | ---: | ---: | ---: |
| clean | 123 | 5.86 | 10.67 | 2841/3000 |
| click | 123 | 8.91 | 12.03 | 2797/3000 |
| 10 dB | 123 | 117.60 | 85.79 | 1247/3000 |

The gate beats the deployed planner on clean isolated digits. It has no confidence
filter. Both degrade in noise. This tests relative translation, **not** absolute
syllable alignment, Mandarin conversation, whether the Actor should smile, or whether
the animation is preferred. Do not tune against this benchmark and call it a fresh test.

## Local two-person room

[Room development and tests](../../plugins/ema-world-room/runtime/README.md) live in the Room plugin.
The renderer is an opt-in workspace tool, not a runtime dependency of the EMA package.
