export function duration(seconds: number) {
  const whole = Math.round(seconds);
  if (whole < 60) return `${Number(seconds.toFixed(1))}s`;
  const hours = Math.floor(whole / 3600);
  const minutes = Math.floor(whole / 60) % 60;
  const rest = whole % 60;
  return [hours && `${hours}h`, minutes && `${minutes}m`, rest && `${rest}s`].filter(Boolean).join(" ");
}
