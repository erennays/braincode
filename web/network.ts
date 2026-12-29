type Point = { x: number; y: number };
type Dot = Point & { homeX: number; homeY: number; size: number };

const height = 52, span = 1200, reach = 40, gap = 10, pull = 80, glow = 70;

// A fixed seed keeps the pattern the same on every start. The layout is wider than
// the sidebar, so resizing reveals more of it instead of moving the dots.
function layout() {
  let seed = 20;
  const random = () => (seed = seed * 16807 % 2147483647) / 2147483647;
  const dots: Dot[] = [];
  for (let tries = 0; tries < 6000 && dots.length < span / 7; tries++) {
    const x = random() * span, y = 2 + random() * (height - 8);
    if (dots.some(dot => Math.hypot(dot.x - x, dot.y - y) < gap)) continue;
    const kind = random();
    dots.push({ x, y, homeX: x, homeY: y, size: kind < .14 ? 2.9 : kind < .4 ? 1.9 : 1.2 });
  }
  const lines = new Map<string, [Dot, Dot]>();
  dots.forEach((from, i) => dots
    .map((to, j) => ({ to, j, far: Math.hypot(from.x - to.x, from.y - to.y) }))
    .filter(near => near.j !== i && near.far < reach)
    .sort((a, b) => a.far - b.far).slice(0, 4)
    .forEach(near => lines.set(Math.min(i, near.j) + ":" + Math.max(i, near.j), [from, near.to])));
  return { dots, lines: [...lines.values()] };
}

/** Draws the dot network behind the title strip. It animates only until it settles around the mouse. */
export function network(canvas: HTMLCanvasElement) {
  const strip = canvas.parentElement, pen = canvas.getContext("2d");
  if (!strip || !pen) return;
  const { dots, lines } = layout();
  const still = matchMedia("(prefers-reduced-motion: reduce)");
  let mouse: Point | undefined, light: Point = { x: 0, y: 0 }, power = 0, frame = 0, width = 0;

  const near = (dot: Dot) => power * Math.max(0, 1 - Math.hypot(dot.x - light.x, dot.y - light.y) / glow);
  const line = (from: Point, to: Point, alpha: number) => {
    pen.strokeStyle = `rgb(255 255 255 / ${alpha})`;
    pen.beginPath(); pen.moveTo(from.x, from.y); pen.lineTo(to.x, to.y); pen.stroke();
  };

  function paint() {
    if (!pen) return;
    pen.clearRect(0, 0, width, height);
    pen.lineWidth = .8;
    for (const [from, to] of lines) {
      if (Math.min(from.x, to.x) < width) line(from, to, .13 + .25 * (near(from) + near(to)));
    }
    for (const dot of dots) {
      if (dot.x > width + 3) continue;
      const bright = near(dot);
      if (bright > .25) line(light, dot, bright * .55);
      pen.fillStyle = `rgb(255 255 255 / ${Math.min(1, .4 + .6 * bright)})`;
      pen.beginPath(); pen.arc(dot.x, dot.y, dot.size, 0, 7); pen.fill();
    }
  }

  function step() {
    const goal = mouse ? 1 : 0;
    let moving = Math.abs(goal - power) > .01;
    power = moving ? power + (goal - power) * .14 : goal;
    if (mouse) {
      light = { x: light.x + (mouse.x - light.x) * .3, y: light.y + (mouse.y - light.y) * .3 };
      moving ||= Math.hypot(mouse.x - light.x, mouse.y - light.y) > .2;
    }
    for (const dot of dots) {
      const x = light.x - dot.homeX, y = light.y - dot.homeY, far = Math.hypot(x, y);
      const force = mouse && far < pull ? (1 - far / pull) * .38 : 0;
      const dx = dot.homeX + x * force - dot.x, dy = dot.homeY + y * force - dot.y;
      dot.x += dx * .14; dot.y += dy * .14;
      moving ||= Math.hypot(dx, dy) > .08;
    }
    paint();
    frame = moving ? requestAnimationFrame(step) : 0;
  }
  const wake = () => { frame ||= requestAnimationFrame(step); };

  const move = (event: PointerEvent) => {
    if (event.pointerType !== "mouse" || still.matches) return;
    const box = canvas.getBoundingClientRect();
    const next = { x: event.clientX - box.left, y: event.clientY - box.top };
    if (!mouse && power < .05) light = next;
    mouse = next;
    wake();
  };
  const leave = () => { if (mouse) { mouse = undefined; wake(); } };
  const resize = new ResizeObserver(() => {
    const scale = Math.max(2, devicePixelRatio);
    width = canvas.clientWidth;
    canvas.width = width * scale; canvas.height = height * scale;
    pen.scale(scale, scale);
    paint();
  });

  resize.observe(canvas);
  strip.addEventListener("pointermove", move);
  strip.addEventListener("pointerleave", leave);
  return () => {
    cancelAnimationFrame(frame);
    resize.disconnect();
    strip.removeEventListener("pointermove", move);
    strip.removeEventListener("pointerleave", leave);
  };
}
