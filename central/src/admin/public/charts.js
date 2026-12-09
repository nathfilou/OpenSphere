const MAX = 120;

const store = {
  cpu: [],
  mem: [],
  tasks: [],
  disc: [],
};

export function pushPoint(key, value) {
  const arr = store[key];
  if (!arr) return;
  arr.push(value);
  if (arr.length > MAX) arr.shift();
}

export function getHistory(key) {
  return store[key] || [];
}

export function drawSpark(canvas, values, color) {
  if (!canvas) return;
  const dpr = window.devicePixelRatio || 1;
  const w = canvas.clientWidth;
  const h = canvas.clientHeight;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.clearRect(0, 0, w, h);

  // grid
  ctx.strokeStyle = 'rgba(255,255,255,0.03)';
  ctx.lineWidth = 1;
  for (let i = 0; i < 4; i++) {
    const y = (h / 4) * i;
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.lineTo(w, y);
    ctx.stroke();
  }

  if (values.length < 2) return;

  const max = Math.max(1, ...values);
  const step = w / (MAX - 1);
  const off = MAX - values.length;

  // fill
  ctx.beginPath();
  for (let i = 0; i < values.length; i++) {
    const x = (off + i) * step;
    const y = h - (values[i] / max) * (h - 4) - 2;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.lineTo(w, h);
  ctx.lineTo((off) * step, h);
  ctx.closePath();
  ctx.fillStyle = color + '18';
  ctx.fill();

  // line
  ctx.beginPath();
  for (let i = 0; i < values.length; i++) {
    const x = (off + i) * step;
    const y = h - (values[i] / max) * (h - 4) - 2;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.lineJoin = 'round';
  ctx.stroke();
}