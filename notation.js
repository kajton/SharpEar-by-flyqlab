/* Isolated Audio-to-Notation recording, quantization, and score rendering. */
(() => {
  'use strict';

  const pitchEngine = window.SharpEarPitch;
  const $ = (selector) => document.querySelector(selector);
  const tunerPanel = $('#tunerPanel');
  const notationPanel = $('#notationPanel');
  const recordButton = $('#notationRecord');
  const recordLabel = $('#notationRecordLabel');
  const clearButton = $('#notationClear');
  const countIn = $('#notationCountIn');
  const status = $('#notationStatus');
  const score = $('#notationScore');
  const tooltip = $('#notationTooltip');
  const bpmInput = $('#notationBpm');
  const meterInput = $('#notationMeter');
  const gridInput = $('#notationGrid');
  const metronomeInput = $('#notationMetronome');
  const SAMPLE_INTERVAL = 0.02;
  const MIN_SEGMENT_SECONDS = 0.07;
  const ONSET_RMS_THRESHOLD = 0.035;
  const LOOKAHEAD_SECONDS = 0.1;
  const SCHEDULER_INTERVAL_MS = 25;
  let session = null;
  let renderedNotes = [];
  let renderedMeter = 4;

  document.querySelectorAll('.mode-tab').forEach((button) => {
    button.addEventListener('click', () => {
      const notationSelected = button.dataset.panel === 'notationPanel';
      tunerPanel.hidden = notationSelected;
      notationPanel.hidden = !notationSelected;
      document.querySelectorAll('.mode-tab').forEach((tab) => {
        const selected = tab === button;
        tab.classList.toggle('selected', selected);
        tab.setAttribute('aria-pressed', String(selected));
      });
      if (notationSelected && renderedNotes.length) renderScore(renderedNotes);
    });
  });

  recordButton.addEventListener('click', () => {
    if (session) stopRecording();
    else startRecording();
  });

  clearButton.addEventListener('click', () => {
    if (session) stopRecording(true);
    score.replaceChildren();
    renderedNotes = [];
    tooltip.hidden = true;
    countIn.textContent = '';
    setStatus('Zapis wyczyszczony. Możesz rozpocząć nowe nagranie.');
  });

  async function startRecording() {
    if (!pitchEngine || !pitchEngine.detectFrame) {
      setStatus('Silnik detekcji pitchu nie jest dostępny.');
      return;
    }
    const bpm = Number(bpmInput.value);
    if (!Number.isInteger(bpm) || bpm < 40 || bpm > 200) {
      setStatus('Tempo musi mieścić się w zakresie 40–200 BPM.');
      bpmInput.focus();
      return;
    }
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      setStatus('Nagrywanie wymaga dostępu do mikrofonu przez HTTPS lub localhost.');
      return;
    }

    recordButton.disabled = true;
    setStatus('Oczekiwanie na dostęp do mikrofonu…');
    let stream = null;
    let audioContext = null;
    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: { channelCount: 1, echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      });
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (!AudioContextClass) throw new Error('Ta przeglądarka nie obsługuje Web Audio API.');
      audioContext = new AudioContextClass();
      await audioContext.resume();
      const analyser = audioContext.createAnalyser();
      analyser.fftSize = 4096;
      analyser.smoothingTimeConstant = 0;
      audioContext.createMediaStreamSource(stream).connect(analyser);

      const [beatsPerBar] = meterInput.value.split('/').map(Number);
      const beatDuration = 60 / bpm;
      const firstBeatTime = audioContext.currentTime + 0.15;
      session = {
        audioContext,
        analyser,
        stream,
        sampleBuffer: new Float32Array(analyser.fftSize),
        frames: [],
        bpm,
        beatsPerBar,
        gridTicks: Number(gridInput.value),
        beatDuration,
        mode: metronomeInput.value,
        firstBeatTime,
        captureStartTime: firstBeatTime + beatsPerBar * beatDuration,
        nextBeatTime: firstBeatTime,
        beatIndex: 0,
        lastSampleTime: -Infinity,
        schedulerId: null,
        animationId: null,
      };
      recordButton.disabled = false;
      recordButton.classList.add('recording');
      recordLabel.textContent = 'STOP NAGRYWANIA';
      setStatus('Nabicie — przygotuj się do gry.');
      session.schedulerId = window.setInterval(scheduleMetronome, SCHEDULER_INTERVAL_MS);
      session.animationId = requestAnimationFrame(sampleAudio);
    } catch (error) {
      if (stream) stream.getTracks().forEach((track) => track.stop());
      if (audioContext && audioContext.state !== 'closed') await audioContext.close();
      recordButton.disabled = false;
      setStatus(error && error.message ? error.message : 'Nie udało się rozpocząć nagrywania.');
    }
  }

  function scheduleMetronome() {
    if (!session) return;
    const now = session.audioContext.currentTime;
    while (session.nextBeatTime < now + LOOKAHEAD_SECONDS) {
      if (session.mode === 'sound') playClick(session, session.nextBeatTime, session.beatIndex % session.beatsPerBar === 0);
      session.nextBeatTime += session.beatDuration;
      session.beatIndex++;
    }
  }

  function playClick(activeSession, time, accented) {
    const context = activeSession.audioContext;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = 'sine';
    oscillator.frequency.value = accented ? 1320 : 880;
    gain.gain.setValueAtTime(0.0001, time);
    gain.gain.exponentialRampToValueAtTime(accented ? 0.22 : 0.13, time + 0.004);
    gain.gain.exponentialRampToValueAtTime(0.0001, time + 0.045);
    oscillator.connect(gain);
    gain.connect(context.destination);
    oscillator.start(time);
    oscillator.stop(time + 0.05);
  }

  function sampleAudio() {
    if (!session) return;
    const activeSession = session;
    const now = activeSession.audioContext.currentTime;
    updateCountIn(activeSession, now);
    if (now >= activeSession.captureStartTime && now - activeSession.lastSampleTime >= SAMPLE_INTERVAL) {
      activeSession.analyser.getFloatTimeDomainData(activeSession.sampleBuffer);
      const detected = pitchEngine.detectFrame(activeSession.sampleBuffer, activeSession.audioContext.sampleRate);
      activeSession.frames.push({
        time: now,
        midi: detected && detected.midi !== null ? Math.round(detected.midi) : null,
        pitch: detected ? detected.midi : null,
        rms: detected ? detected.rms : 0,
      });
      activeSession.lastSampleTime = now;
    }
    activeSession.animationId = requestAnimationFrame(sampleAudio);
  }

  function updateCountIn(activeSession, now) {
    const elapsed = now - activeSession.firstBeatTime;
    if (elapsed < 0) {
      countIn.textContent = '';
      return;
    }
    const beat = Math.floor(elapsed / activeSession.beatDuration);
    if (now < activeSession.captureStartTime) {
      countIn.textContent = String(Math.min(activeSession.beatsPerBar, beat + 1));
      setStatus('Nabicie — przygotuj się do gry.');
      return;
    }
    if (activeSession.mode === 'visual') {
      countIn.textContent = String((Math.floor((now - activeSession.captureStartTime) / activeSession.beatDuration) % activeSession.beatsPerBar) + 1);
    } else if (activeSession.mode === 'sound') {
      countIn.textContent = '●';
    } else {
      countIn.textContent = '';
    }
    setStatus('Nagrywanie… naciśnij STOP, gdy skończysz.');
  }

  async function stopRecording(discard = false) {
    if (!session) return;
    const finished = session;
    session = null;
    window.clearInterval(finished.schedulerId);
    cancelAnimationFrame(finished.animationId);
    recordButton.disabled = true;
    recordButton.classList.remove('recording');
    recordLabel.textContent = 'START NAGRYWANIA';
    countIn.textContent = '';
    setStatus('Segmentuję i zapisuję nuty…');
    finished.stream.getTracks().forEach((track) => track.stop());
    try {
      if (finished.audioContext.state !== 'closed') await finished.audioContext.close();
      if (discard) {
        setStatus('Nagranie odrzucone, zapis wyczyszczony.');
        return;
      }
      const notes = segmentFrames(finished.frames, finished.captureStartTime, finished.bpm);
      if (!notes.length) throw new Error('Nie wykryto nut. Spróbuj zagrać głośniej i przytrzymać dźwięki dłużej.');
      renderedNotes = quantizeNotes(notes, finished.bpm, finished.beatsPerBar, finished.gridTicks);
      renderedMeter = finished.beatsPerBar;
      renderScore(renderedNotes);
      setStatus(`Gotowe · ${notes.length} ${notes.length === 1 ? 'nuta' : 'nuty'} · ${finished.bpm} BPM.`);
    } catch (error) {
      setStatus(error && error.message ? error.message : 'Wystąpił błąd podczas tworzenia zapisu.');
    } finally {
      recordButton.disabled = false;
    }
  }

  function segmentFrames(frames, captureStartTime, bpm) {
    const active = frames.filter((frame) => frame.time >= captureStartTime);
    if (!active.length) return [];
    const runs = [];
    let current = makeRun(active[0]);
    for (let i = 1; i < active.length; i++) {
      const frame = active[i];
      const previous = active[i - 1];
      const onset = frame.midi !== null && previous.midi !== null &&
        frame.midi === previous.midi && frame.rms - previous.rms > ONSET_RMS_THRESHOLD;
      if (frame.midi !== current.midi || onset) {
        runs.push(current);
        current = makeRun(frame);
      } else {
        current.frames.push(frame);
        current.end = frame.time;
      }
    }
    runs.push(current);

    for (let i = 0; i < runs.length;) {
      const run = runs[i];
      const duration = Math.max(0, run.end - run.start) + SAMPLE_INTERVAL;
      if (duration >= MIN_SEGMENT_SECONDS) {
        i++;
        continue;
      }
      if (i > 0) {
        runs[i - 1].end = run.end;
        if (runs[i - 1].midi === run.midi) runs[i - 1].frames.push(...run.frames);
        runs.splice(i, 1);
        if (i < runs.length && runs[i - 1].midi === runs[i].midi) {
          runs[i - 1].end = runs[i].end;
          runs[i - 1].frames.push(...runs[i].frames);
          runs.splice(i, 1);
        }
      } else if (runs.length > 1) {
        const next = runs[1];
        next.start = run.start;
        if (next.midi === run.midi) next.frames.unshift(...run.frames);
        runs.shift();
      } else {
        return [];
      }
    }

    const beatSeconds = 60 / bpm;
    const notes = [];
    runs.forEach((run, index) => {
      if (run.midi === null) return;
      const end = index + 1 < runs.length ? runs[index + 1].start : run.end + SAMPLE_INTERVAL;
      const stableFrames = run.frames.filter((frame) =>
        frame.time >= run.start + 0.025 && frame.midi === run.midi && Number.isFinite(frame.pitch));
      if (!stableFrames.length) return;
      const cents = median(stableFrames.map((frame) => (frame.pitch - run.midi) * 100));
      notes.push({
        start: Math.max(0, run.start - captureStartTime),
        end: Math.max(0, end - captureStartTime),
        midi: run.midi,
        cents,
        quality: qualityFor(cents),
      });
    });
    return notes;
  }

  function makeRun(frame) {
    return { midi: frame.midi, frames: [frame], start: frame.time, end: frame.time };
  }

  function median(values) {
    const sorted = values.slice().sort((a, b) => a - b);
    const middle = Math.floor(sorted.length / 2);
    return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
  }

  function qualityFor(cents) {
    const absolute = Math.abs(cents);
    return pitchEngine.levels.find((level) => absolute <= level.cents) || {
      name: 'Poza zakresem',
      cents: null,
      color: pitchEngine.outsideColor,
    };
  }

  function quantizeNotes(notes, bpm, beatsPerBar, gridTicks) {
    const beatSeconds = 60 / bpm;
    const barTicks = beatsPerBar * 4;
    const snap = (seconds) => Math.max(0, Math.round((seconds / beatSeconds * 4) / gridTicks) * gridTicks);
    const events = [];
    let cursor = 0;
    let eventId = 0;
    notes.slice().sort((a, b) => a.start - b.start).forEach((note) => {
      const start = Math.max(cursor, snap(note.start));
      const end = Math.max(start + gridTicks, snap(note.end));
      if (start > cursor) events.push({ start: cursor, end: start, rest: true });
      events.push({ start, end, note, rest: false, eventId: eventId++ });
      cursor = end;
    });
    if (!cursor) return [];
    const fullLength = Math.ceil(cursor / barTicks) * barTicks;
    if (fullLength > cursor) events.push({ start: cursor, end: fullLength, rest: true });

    const bars = [];
    for (let barStart = 0; barStart < fullLength; barStart += barTicks) {
      const barEvents = [];
      events.forEach((event) => {
        const start = Math.max(event.start, barStart);
        const end = Math.min(event.end, barStart + barTicks);
        if (end > start) barEvents.push({ ...event, start: start - barStart, end: end - barStart });
      });
      bars.push(decomposeBar(barEvents));
    }
    return bars;
  }

  function decomposeBar(events) {
    const durations = [
      { ticks: 16, code: 'w' },
      { ticks: 12, code: 'hd' },
      { ticks: 8, code: 'h' },
      { ticks: 6, code: 'qd' },
      { ticks: 4, code: 'q' },
      { ticks: 3, code: '8d' },
      { ticks: 2, code: '8' },
      { ticks: 1, code: '16' },
    ];
    const tickables = [];
    events.forEach((event) => {
      let remaining = event.end - event.start;
      while (remaining > 0) {
        const duration = durations.find((item) => item.ticks <= remaining);
        if (!duration) throw new Error('Nie udało się zapisać rytmu w wybranym metrum.');
        tickables.push({
          duration: duration.code,
          rest: event.rest,
          note: event.note,
          eventId: event.eventId,
        });
        remaining -= duration.ticks;
      }
    });
    return tickables;
  }

  function renderScore(bars) {
    const VF = window.Vex && (window.Vex.Flow || window.Vex);
    if (!VF || !VF.Renderer) {
      score.replaceChildren();
      throw new Error('Nie udało się załadować VexFlow. Sprawdź połączenie z internetem i odśwież stronę.');
    }
    score.replaceChildren();
    tooltip.hidden = true;
    const width = Math.max(280, score.clientWidth || 800);
    const barsPerRow = Math.max(1, Math.min(4, Math.floor((width - 24) / 180)));
    const rowCount = Math.ceil(bars.length / barsPerRow);
    const rowHeight = 134;
    const height = rowCount * rowHeight + 12;
    const renderer = new VF.Renderer(score, VF.Renderer.Backends.SVG);
    renderer.resize(width, height);
    const context = renderer.getContext();
    const beatsPerBar = renderedMeter;
    const notationNotes = [];
    const noteByEvent = new Map();
    const ties = [];

    bars.forEach((bar, index) => {
      const row = Math.floor(index / barsPerRow);
      const column = index % barsPerRow;
      const barWidth = width / barsPerRow;
      const stave = new VF.Stave(column * barWidth + 8, row * rowHeight + 20, barWidth - 16);
      if (column === 0) stave.addClef('treble').addTimeSignature(`${beatsPerBar}/4`);
      stave.setContext(context).draw();
      const tickables = bar.map((item) => {
        const spec = item.rest ? null : pitchName(item.note.midi);
        const staveNote = new VF.StaveNote({
          keys: [item.rest ? 'b/4' : spec.key],
          duration: item.rest ? `${item.duration}r` : item.duration,
          clef: 'treble',
        });
        if (spec && spec.accidental) staveNote.addModifier(new VF.Accidental(spec.accidental), 0);
        if (spec) {
          staveNote.setStyle({ fillStyle: item.note.quality.color, strokeStyle: item.note.quality.color });
          notationNotes.push({ staveNote, note: item.note, spec });
          const previousNote = noteByEvent.get(item.eventId);
          if (previousNote) ties.push([previousNote, staveNote]);
          noteByEvent.set(item.eventId, staveNote);
        }
        return staveNote;
      });
      const voice = new VF.Voice({ num_beats: beatsPerBar, beat_value: 4 });
      voice.addTickables(tickables);
      new VF.Formatter().joinVoices([voice]).format([voice], stave.getNoteEndX() - stave.getNoteStartX());
      voice.draw(context, stave);
    });
    ties.forEach(([firstNote, lastNote]) => {
      new VF.StaveTie({
        first_note: firstNote,
        last_note: lastNote,
        first_indices: [0],
        last_indices: [0],
      }).setContext(context).draw();
    });
    attachNoteInteractions(notationNotes);
  }

  function pitchName(midi) {
    const pitchClasses = [
      { name: 'C', key: 'c', accidental: '' },
      { name: 'Db', key: 'd', accidental: 'b' },
      { name: 'D', key: 'd', accidental: '' },
      { name: 'Eb', key: 'e', accidental: 'b' },
      { name: 'E', key: 'e', accidental: '' },
      { name: 'F', key: 'f', accidental: '' },
      { name: 'F#', key: 'f', accidental: '#' },
      { name: 'G', key: 'g', accidental: '' },
      { name: 'Ab', key: 'a', accidental: 'b' },
      { name: 'A', key: 'a', accidental: '' },
      { name: 'Bb', key: 'b', accidental: 'b' },
      { name: 'B', key: 'b', accidental: '' },
    ];
    const pitch = pitchClasses[((midi % 12) + 12) % 12];
    const octave = Math.floor(midi / 12) - 1;
    return {
      label: `${pitch.name}${octave}`,
      key: `${pitch.key}/${octave}`,
      accidental: pitch.accidental,
    };
  }

  function attachNoteInteractions(items) {
    items.forEach(({ staveNote, note, spec }) => {
      const element = staveNote.getSVGElement && staveNote.getSVGElement();
      if (!element) return;
      const deviation = `${note.cents >= 0 ? '+' : ''}${note.cents.toFixed(1)}¢`;
      const description = `${spec.label} · ${deviation} · ${note.quality.name}`;
      element.classList.add('notation-note');
      element.setAttribute('tabindex', '0');
      element.setAttribute('role', 'button');
      element.setAttribute('aria-label', description);
      element.addEventListener('pointerenter', (event) => showTooltip(description, event.clientX, event.clientY));
      element.addEventListener('pointermove', (event) => showTooltip(description, event.clientX, event.clientY));
      element.addEventListener('pointerleave', () => { tooltip.hidden = true; });
      element.addEventListener('focus', () => {
        const bounds = element.getBoundingClientRect();
        showTooltip(description, bounds.left + bounds.width / 2, bounds.top);
      });
      element.addEventListener('blur', () => { tooltip.hidden = true; });
      element.addEventListener('click', (event) => showTooltip(description, event.clientX, event.clientY));
    });
  }

  function showTooltip(text, x, y) {
    tooltip.textContent = text;
    tooltip.hidden = false;
    tooltip.style.left = `${Math.max(8, Math.min(window.innerWidth - 190, x + 12))}px`;
    tooltip.style.top = `${Math.max(8, y - 36)}px`;
  }

  function setStatus(message) {
    status.textContent = message;
  }

  window.addEventListener('resize', () => {
    if (!notationPanel.hidden && renderedNotes.length) renderScore(renderedNotes);
  });
})();
