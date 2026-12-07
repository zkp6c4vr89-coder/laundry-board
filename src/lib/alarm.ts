// Alarm: a looping beep played through an <audio> element, vibration, a
// system notification when allowed, and a flashing tab title.
//
// Why an <audio> element and not Web Audio: iPhones mute Web Audio when the
// silent switch is on, but play <audio> as media. Browsers also block sound
// until the person taps the page, so unlock() "primes" the element (plays it
// muted for an instant) on the first tap; after that ring() is allowed to play.

let audio: HTMLAudioElement | null = null;
let primed = false;
let stopTimer: ReturnType<typeof setTimeout> | null = null;
let titleLoop: ReturnType<typeof setInterval> | null = null;
let savedTitle = "";

/** One 1.5 s loop: three rising beeps, then a pause. Built as a WAV in memory. */
function alarmWavUrl(): string {
  const rate = 22050;
  const beeps = [880, 1100, 1320];
  const beepLen = Math.floor(rate * 0.18);
  const gapLen = Math.floor(rate * 0.05);
  const total = Math.floor(rate * 1.5);
  const samples = new Int16Array(total);
  beeps.forEach((freq, i) => {
    const start = i * (beepLen + gapLen);
    for (let n = 0; n < beepLen; n++) {
      const t = n / rate;
      const env = Math.min(1, n / 200, (beepLen - n) / 200); // no clicks
      const square = Math.sin(2 * Math.PI * freq * t) >= 0 ? 1 : -1;
      samples[start + n] = Math.round(square * env * 0.6 * 32767);
    }
  });
  const buf = new ArrayBuffer(44 + samples.length * 2);
  const v = new DataView(buf);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, "RIFF"); v.setUint32(4, 36 + samples.length * 2, true); str(8, "WAVE");
  str(12, "fmt "); v.setUint32(16, 16, true); v.setUint16(20, 1, true); v.setUint16(22, 1, true);
  v.setUint32(24, rate, true); v.setUint32(28, rate * 2, true); v.setUint16(32, 2, true); v.setUint16(34, 16, true);
  str(36, "data"); v.setUint32(40, samples.length * 2, true);
  samples.forEach((s, i) => v.setInt16(44 + i * 2, s, true));
  return URL.createObjectURL(new Blob([buf], { type: "audio/wav" }));
}

function el(): HTMLAudioElement {
  if (!audio) {
    audio = new Audio(alarmWavUrl());
    audio.loop = true;
    audio.preload = "auto";
  }
  return audio;
}

/** Call from a tap/click. Makes later ring() calls able to play sound. */
export function unlock() {
  if (primed) return;
  const a = el();
  a.muted = true;
  a.play()
    .then(() => {
      a.pause();
      a.currentTime = 0;
      a.muted = false;
      primed = true;
    })
    .catch(() => {
      a.muted = false;
    });
}

export function isUnlocked() {
  return primed;
}

/**
 * Ring until stop() or `seconds` pass. Resolves false if the browser blocked
 * the sound (the page hasn't been tapped since it loaded).
 */
export async function ring(title: string, body: string, seconds = 60): Promise<boolean> {
  if (stopTimer) clearTimeout(stopTimer);
  stopTimer = setTimeout(stop, seconds * 1000);

  navigator.vibrate?.([400, 150, 400, 150, 400, 150, 400]);

  if (!titleLoop) {
    savedTitle = document.title;
    let on = false;
    titleLoop = setInterval(() => {
      document.title = (on = !on) ? `🔔 ${title}` : savedTitle;
    }, 1000);
  }

  if (typeof Notification !== "undefined" && Notification.permission === "granted" && document.hidden) {
    try {
      new Notification(title, { body, tag: "laundry-local" });
    } catch {
      // mobile browsers only allow notifications from the service worker
    }
  }

  const a = el();
  a.muted = false;
  a.volume = 1;
  try {
    if (a.paused) {
      a.currentTime = 0;
      await a.play();
    }
    primed = true;
    return true;
  } catch {
    return false;
  }
}

export function stop() {
  if (stopTimer) clearTimeout(stopTimer);
  stopTimer = null;
  audio?.pause();
  if (audio) audio.currentTime = 0;
  if (titleLoop) clearInterval(titleLoop);
  titleLoop = null;
  if (savedTitle) document.title = savedTitle;
  navigator.vibrate?.(0);
}
