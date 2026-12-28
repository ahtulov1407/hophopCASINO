export const pitchSize = Object.freeze({ width: 105, height: 68, margin: 4 });
const bufferWidth = 113;
const bufferHeight = 76;

function circle(ctx, x, y, radius) {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, Math.PI * 2);
}

function field(ctx) {
  ctx.fillStyle = '#0c211e';
  ctx.fillRect(-4, -4, bufferWidth, bufferHeight);
  for (let x = 0; x < 10; x++) {
    ctx.fillStyle = x % 2 ? '#237e57' : '#27865d';
    ctx.fillRect(x * 10.5, 0, 10.5, 68);
  }
  ctx.strokeStyle = '#def3e2';
  ctx.fillStyle = '#def3e2';
  ctx.lineWidth = 0.20;
  ctx.strokeRect(0, 0, 105, 68);
  ctx.beginPath();
  ctx.moveTo(52.5, 0);
  ctx.lineTo(52.5, 68);
  ctx.stroke();
  circle(ctx, 52.5, 34, 9.15);
  ctx.stroke();
  circle(ctx, 52.5, 34, 0.33);
  ctx.fill();
  for (const side of [0, 1]) {
    ctx.save();
    if (side) { ctx.translate(105, 0); ctx.scale(-1, 1); }
    ctx.strokeRect(0, 13.84, 16.5, 40.32);
    ctx.strokeRect(0, 24.84, 5.5, 18.32);
    ctx.strokeRect(-2, 30.34, 2, 7.32);
    circle(ctx, 11, 34, 0.33);
    ctx.fill();
    const arc = Math.acos(5.5 / 9.15);
    ctx.beginPath();
    ctx.arc(11, 34, 9.15, -arc, arc);
    ctx.stroke();
    for (const y of [0, 68]) {
      ctx.beginPath();
      ctx.arc(0, y, 1, y === 0 ? 0 : -Math.PI / 2, y === 0 ? Math.PI / 2 : 0);
      ctx.stroke();
    }
    ctx.restore();
  }
}

export function drawPitch(canvas, kits) {
  const ctx = canvas.getContext('2d', { alpha: false });
  const background = canvas.ownerDocument.createElement('canvas');
  const cached = background.getContext('2d', { alpha: false });
  if (!ctx || !cached) throw new Error('Canvas 2D недоступен');
  let size = 0;
  let scale = 1;
  function resize() {
    const width = Math.max(1, Math.round(canvas.clientWidth * Math.min(globalThis.devicePixelRatio || 1, 1.75)));
    if (size === width) return;
    size = width;
    scale = width / bufferWidth;
    canvas.width = background.width = width;
    canvas.height = background.height = Math.round(bufferHeight * scale);
    cached.setTransform(scale, 0, 0, scale, 4 * scale, 4 * scale);
    field(cached);
  }
  return ({ players, ball }) => {
    resize();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(background, 0, 0);
    ctx.setTransform(scale, 0, 0, scale, 4 * scale, 4 * scale);
    for (const [i, [x, y]] of players.entries()) {
      const keeper = i % 11 === 0;
      const kit = kits[Math.floor(i / 11)];
      circle(ctx, x, y, keeper ? 1.42 : 1.29);
      ctx.fillStyle = keeper ? kit.keeper : kit.shirt;
      ctx.fill();
      ctx.lineWidth = 0.37;
      ctx.strokeStyle = keeper ? '#ffffff' : '#10202e';
      ctx.stroke();
    }
    circle(ctx, ball[0], ball[1], 0.72);
    ctx.fillStyle = '#fffefa';
    ctx.fill();
    ctx.lineWidth = 0.24;
    ctx.strokeStyle = '#101a25';
    ctx.stroke();
  };
}
