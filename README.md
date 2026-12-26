# Sharp Ear

**Intonation practice. In the browser.**

[Open Sharp Ear](https://kajton.github.io/SharpEar-by-flyqlab/)

## Operation

1. Select a tolerance: Easy (±25 cents), Standard (±15 cents), or Pro (±8 cents).
2. Record a note, or upload a WAV file.
3. Read the in-tune score and pitch deviation chart.

Microphone access requires a secure connection and browser permission.

## Audio-to-Notation

Open **Zapis Nutowy** to record a performance with a tempo, meter, quantization grid, and optional metronome. Sharp Ear adds a one-bar count-in, segments detected pitches, quantizes notes and rests, and renders the result on a treble staff. Hover over or focus a note to inspect its pitch and median intonation deviation.

The notation view uses the existing YIN pitch detector and tolerance thresholds. VexFlow 4.2.2 is loaded from jsDelivr for score rendering.

## Wideo + Nuty

Open **Wideo + Nuty** to load a local video and a score image or PDF, crop score systems into a horizontal ribbon, add measure markers, and tap along with the video to synchronize them. The composition preview can be exported locally as a WebM recording with the original video audio.

PDF rendering uses PDF.js 3.11.174 from cdnjs. Export uses the browser's Web Audio API and MediaRecorder; recording happens in real time.

## System notes

- Runs as a static web app. No account or server-side audio processing is required.
- The app shell is cached for offline use after the first successful load.
- Audio input: microphone recording or WAV upload.
- Pitch analysis requires a browser with Web Audio API support.

## Deployment

GitHub Actions builds and deploys the app to GitHub Pages when changes are pushed to `main`.
Pull requests run the build checks without deploying.

## Local operation

Serve the repository root over HTTP, then open the local address in a browser. Use `localhost` for microphone access.
