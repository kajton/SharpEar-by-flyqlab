# Sharp Ear

SharpEar helps you practise pitch, turn a performance into notation, or line up a video with a score.

[Open Sharp Ear](https://kajton.github.io/SharpEar-by-flyqlab/) · To run locally, serve the repo root over HTTP. Microphone access needs browser permission.

## How it works

### Pitch / intonation checker

1. Record with your microphone or upload a WAV.
2. The app resamples the audio and uses YIN to estimate pitch.
3. It smooths nearby readings, filters quiet/noisy frames and sudden pitch jumps, then compares steady notes with the selected tolerance.
4. Easy accepts ±25 cents, Standard ±15 cents, and Pro ±8 cents. Short pitch wiggles are smoothed; vibrato is not separately detected.

### Audio-to-Notation

1. Set the tempo, meter, note grid and metronome, then record through the microphone.
2. Pitch changes and loudness attacks split the recording into notes; very short segments are ignored.
3. The app scores each note from the median tuning offset after its initial attack, then snaps notes and rests to the selected rhythm grid.
4. VexFlow draws colored notes on a staff, arranged into complete bars.

### Video + score

1. Load a video and a score image or PDF.
2. Crop score snippets and add them to a ribbon.
3. Set sync points to match the score ribbon to the video timeline.
4. Preview the combined layout on a canvas and export it as WebM.

## Architecture

| File | What it does |
| --- | --- |
| `index.html` | App shell, mode panels and library links |
| `styles.css` | Shared layout and visual styling |
| `app.js` | Microphone/WAV pitch checking and tolerance levels |
| `notation.js` | Recording, note segmentation and VexFlow display |
| `video-score.js` | Score cropping, video sync and WebM export |
| `comparator.py` | Python YIN and audio comparison logic |
| `app.py` | Separate Streamlit interface for audio comparison |
| `audio_waveform.py` | Standalone waveform analysis and plotting |
| `sw.js` | Offline caching for the browser app |
| `manifest.json` | Progressive web app name and launch settings |
| `.github/workflows/pages.yml` | GitHub Actions workflow for Pages publishing |

```mermaid
flowchart LR
    Mic[Microphone or WAV] --> Pitch[Browser pitch analysis]
    Pitch --> Tuner[Tuner and intonation view]
    Pitch --> Notes[Note segmentation and rhythm grid]
    Notes --> Staff[VexFlow staff]
    Video[Video file] --> Sync[Score and video sync]
    Score[Score image or PDF] --> Sync
    Sync --> Canvas[Canvas preview]
    Canvas --> Export[WebM export]
    Audio[Audio comparison input] --> Python[Python YIN and comparison]
    Python --> Streamlit[Streamlit results]
```

## Screenshots

### Pitch / intonation checker

![Tuner view](screenshots/tuner.png)

The tuner view with the three selectable intonation tolerances.

### Audio-to-Notation

![Audio-to-Notation view](screenshots/audio-to-notation.png)

Recording controls and the notation workspace.

### Video + score

![Video + score view](screenshots/video-score.png)

The video-and-score editor.

GitHub Actions publishes the app to GitHub Pages from `main`.
