export function playAlertTone(severity: 'KRİTİK' | 'YÜKSEK' | 'ORTA') {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;

    const ctx = new AudioCtx();
    const now = ctx.currentTime;

    const frequencies =
      severity === 'KRİTİK'
        ? [880, 660, 880]
        : severity === 'YÜKSEK'
          ? [740, 587]
          : [523, 659];

    frequencies.forEach((freq, index) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, now + index * 0.16);

      gain.gain.setValueAtTime(0.001, now + index * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.11, now + index * 0.16 + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, now + index * 0.16 + 0.14);

      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start(now + index * 0.16);
      osc.stop(now + index * 0.16 + 0.15);
    });
  } catch {
    // Ignore audio context restrictions prior to user gesture
  }
}
