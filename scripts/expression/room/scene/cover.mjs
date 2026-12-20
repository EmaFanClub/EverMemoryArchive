// Original miniature sleeve art, shared between the rack and listening controls.
export function drawSleeve(canvas, index) {
  canvas.width = canvas.height = 384;
  const g = canvas.getContext("2d");
  const palettes = [
    ["#142647", "#7398b3", "#ffc78b"],
    ["#492947", "#ec857b", "#ffdb94"],
    ["#153739", "#6da59a", "#d2efcc"],
  ];
  const [night, sky, moon] = palettes[index];
  const bg = g.createLinearGradient(0, 0, 0, 340);
  bg.addColorStop(0, night);
  bg.addColorStop(0.75, sky);
  bg.addColorStop(1, moon);
  g.fillStyle = bg;
  g.fillRect(0, 0, 384, 384);
  const dot = (x, y, r, col) => {
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fillStyle = col;
    g.fill();
  };
  let seed = 33 + index;
  const rand = () => (seed = (Math.imul(1664525, seed) + 1013904223) >>> 0) / 4294967296;
  for (let n = 0; n < 48; n++) dot(8 + rand() * 370, 6 + rand() * 156, rand() * 1.9, "#fffeecc0");
  dot([258, 181, 228][index], [123, 164, 105][index], [41, 83, 56][index], moon);
  if (index === 0) dot(244, 112, 36, "#456180");
  for (let j = 0; j < 3; j++) {
    g.fillStyle = night + ["53", "8b", "eb"][j];
    g.beginPath();
    g.moveTo(0, 380);
    for (let x = 0; x <= 386; x += 2) {
      const y =
        203 + 32 * j + Math.sin(x * 0.017 + j) * 30 + Math.sin(x * 0.04 + j) * 10 + rand() * 4;
      g.lineTo(x, index === 1 && j === 2 ? 250 : y);
    }
    g.lineTo(384, 384);
    g.fill();
  }
  if (index === 1)
    for (let i = 0; i < 48; i++) {
      g.fillStyle = moon + "90";
      g.fillRect(180 + rand() * 96 - 48, 254 + rand() * 95, rand() * 27, 2);
    }
  if (index === 0) {
    for (let i = 0; i < 55; i++) {
      g.fillStyle = moon + "ac";
      g.fillRect(11 + rand() * 360, 250 + rand() * 80, rand() * 5, 3);
    }
    g.fillStyle = night;
    g.fillRect(85, 0, 9, 384);
    g.fillRect(0, 325, 384, 12);
  }
  if (index === 2)
    for (let i = 0; i < 8; i++) {
      g.strokeStyle = moon + "a0";
      g.lineWidth = 2;
      g.beginPath();
      g.arc(182, 214, 32 + 12 * i, 0, Math.PI * 2);
      g.stroke();
    }
  g.strokeStyle = "#fff8e379";
  g.lineWidth = 2;
  g.strokeRect(13, 13, 358, 358);
  g.fillStyle = "#fff9eb";
  g.font = "600 19px Georgia";
  g.fillText("HD0   /   0" + (index + 1), 27, 48);
  return canvas;
}
