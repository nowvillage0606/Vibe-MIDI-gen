// ====== 基本ユーティリティ ======

const noteToSemitone = { C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 };

function pitchToMidi(pitch) {
  // "C4" みたいな文字列を MIDI ノート番号に変換
  const name = pitch[0];
  const octave = parseInt(pitch.slice(1), 10);
  return 12 * (octave + 1) + noteToSemitone[name];
}

function midiToFreq(midi) {
  // A4 = 440Hz 基準
  return 440 * Math.pow(2, (midi - 69) / 12);
}

// ====== テキスト → JSON(っぽい形)パース ======

function parseScoreText(text) {
  const lines = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean);

  const meta = {};
  const melody = { base_pitch: "C4", patterns: [] };

  let section = "meta";

  for (const line of lines) {
    if (line.startsWith("メロディ")) {
      section = "melody";
      continue;
    }

    if (section === "meta") {
      if (line.startsWith("title")) {
        meta.title = line.split("：")[1] ?? line.split(":")[1];
      } else if (line.startsWith("tempo_bpm")) {
        const v = line.split("：")[1] ?? line.split(":")[1];
        meta.tempo_bpm = parseFloat(v);
      } else if (line.startsWith("time_signature")) {
        const v = line.split("：")[1] ?? line.split(":")[1];
        const [num, den] = v.split("/").map((x) => parseInt(x, 10));
        meta.time_signature = [num, den];
      } else if (line.startsWith("steps_per_bar")) {
        const v = line.split("：")[1] ?? line.split(":")[1];
        meta.steps_per_bar = parseInt(v, 10);
      }
    } else if (section === "melody") {
      if (line.startsWith("base_pitch")) {
        const v = line.split("：")[1] ?? line.split(":")[1];
        melody.base_pitch = v.trim();
      } else if (line.startsWith("patterns")) {
        // 次行以降が "...." の列になるので何もしない
      } else if (line.startsWith('"')) {
        // "D-C-D-**..." みたいな行
        const pattern = line.replace(/(^"|",?$)/g, "").trim();
        if (pattern.length > 0) {
          melody.patterns.push(pattern);
        }
      }
    }
  }

  return { meta, melody };
}

// ====== v1パターン → ノートイベント（中間スキーマ） ======

function buildMelodyEvents(meta, melody) {
  const stepsPerBar = meta.steps_per_bar;
  const baseOctave = parseInt(melody.base_pitch.slice(1), 10);
  const events = [];

  melody.patterns.forEach((pattern, barIndex) => {
    if (pattern.length !== stepsPerBar) {
      console.warn("pattern length != steps_per_bar", pattern.length, stepsPerBar);
      return;
    }

    let currentPitch = null;
    let noteStartStep = null;

    for (let step = 0; step < stepsPerBar; step++) {
      const ch = pattern[step];
      if ("ABCDEFG".includes(ch)) {
        // 前のノートを閉じる
        if (currentPitch !== null) {
          const durationSteps = step - noteStartStep;
          if (durationSteps > 0) {
            events.push({
              bar: barIndex + 1,
              startStep: noteStartStep,
              durationSteps,
              pitch: currentPitch
            });
          }
        }
        currentPitch = ch + String(baseOctave);
        noteStartStep = step;
      } else if (ch === "-") {
        // サステイン：何もしない
      } else if (ch === "*") {
        // 休符：ノートがあれば閉じる
        if (currentPitch !== null) {
          const durationSteps = step - noteStartStep;
          if (durationSteps > 0) {
            events.push({
              bar: barIndex + 1,
              startStep: noteStartStep,
              durationSteps,
              pitch: currentPitch
            });
          }
          currentPitch = null;
          noteStartStep = null;
        }
      }
    }

    // 小節の終わりでノートが続いていたら閉じる
    if (currentPitch !== null) {
      const durationSteps = stepsPerBar - noteStartStep;
      if (durationSteps > 0) {
        events.push({
          bar: barIndex + 1,
          startStep: noteStartStep,
          durationSteps,
          pitch: currentPitch
        });
      }
    }
  });

  return events;
}

// ====== Web Audio で再生 ======

let audioCtx = null;

function playMelody(meta, melodyEvents) {
  if (!audioCtx) {
    audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  }

  const now = audioCtx.currentTime;
  const bpm = meta.tempo_bpm;
  const stepsPerBar = meta.steps_per_bar;

  const secondsPerBeat = 60 / bpm;
  const beatsPerBar = meta.time_signature[0];
  const stepsPerBeat = stepsPerBar / beatsPerBar;
  const secondsPerStep = secondsPerBeat / stepsPerBeat;

  melodyEvents.forEach((ev) => {
    const midi = pitchToMidi(ev.pitch);
    const freq = midiToFreq(midi);

    const absSteps = (ev.bar - 1) * stepsPerBar + ev.startStep;
    const startTime = now + absSteps * secondsPerStep;
    const duration = ev.durationSteps * secondsPerStep;

    const osc = audioCtx.createOscillator();
    osc.type = "sine"; // MVP：シンプルなサイン波
    osc.frequency.value = freq;

    const gain = audioCtx.createGain();
    gain.gain.setValueAtTime(0.0, startTime);
    gain.gain.linearRampToValueAtTime(0.3, startTime + 0.01);
    gain.gain.linearRampToValueAtTime(0.0, startTime + duration);

    osc.connect(gain).connect(audioCtx.destination);
    osc.start(startTime);
    osc.stop(startTime + duration + 0.05);
  });
}

// ====== イベント紐付け ======

document.getElementById("playBtn").addEventListener("click", () => {
  const text = document.getElementById("score").value;
  const { meta, melody } = parseScoreText(text);
  const events = buildMelodyEvents(meta, melody);
  console.log(meta, melody, events);
  playMelody(meta, events);
});