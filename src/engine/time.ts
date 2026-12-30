export function snapToFrame(time: number, fps: number): number {
  return Math.round(time * fps) / fps;
}

/** Formats as mm:ss:ff (minutes, seconds, frame). */
export function formatTime(time: number, fps: number): string {
  const totalFrames = Math.round(time * fps);
  const frames = totalFrames % fps;
  const totalSeconds = Math.floor(totalFrames / fps);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(Math.floor(totalSeconds / 60))}:${pad(totalSeconds % 60)}:${pad(frames)}`;
}
