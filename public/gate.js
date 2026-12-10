// Photo pre-flight, run in the browser before a single credit is spent.
// Checks the things Clothsy rejects or renders badly: not exactly one person, cropped body, side-on pose, blur, darkness.
// Then normalises the photo (EXIF rotation, <=1600 px, JPEG) so it always fits the 4 MB limit.

const TV = "https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@0.10.14";
const MODEL = "https://storage.googleapis.com/mediapipe-models/pose_landmarker/pose_landmarker_lite/float16/1/pose_landmarker_lite.task";
let landmarkerP = null;

async function landmarker() {
  if (!landmarkerP) landmarkerP = (async () => {
    const vision = await import(`${TV}/vision_bundle.mjs`);
    const fileset = await vision.FilesetResolver.forVisionTasks(`${TV}/wasm`);
    return vision.PoseLandmarker.createFromOptions(fileset, { baseOptions: { modelAssetPath: MODEL }, runningMode: "IMAGE", numPoses: 3 });
  })();
  return landmarkerP;
}

export function warmUp() { landmarker().catch(() => {}); }

/** Normalise any user image to an upright JPEG, long side <= maxSide. */
export async function normalise(file, maxSide = 1600) {
  const bmp = await createImageBitmap(file, { imageOrientation: "from-image" });
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const c = document.createElement("canvas");
  c.width = Math.round(bmp.width * k); c.height = Math.round(bmp.height * k);
  c.getContext("2d").drawImage(bmp, 0, 0, c.width, c.height);
  let q = 0.9, blob;
  do { blob = await new Promise((r) => c.toBlob(r, "image/jpeg", q)); q -= 0.1; } while (blob.size > 3.8 * 1024 * 1024 && q > 0.4);
  return { blob, canvas: c };
}

function sharpness(canvas) {
  // variance of a Laplacian on a 256-px greyscale copy
  const w = 256, h = Math.round(canvas.height * (256 / canvas.width));
  const c = document.createElement("canvas"); c.width = w; c.height = h;
  const g = c.getContext("2d"); g.drawImage(canvas, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const grey = new Float32Array(w * h);
  let sum = 0;
  for (let i = 0; i < w * h; i++) { grey[i] = 0.299 * d[i * 4] + 0.587 * d[i * 4 + 1] + 0.114 * d[i * 4 + 2]; sum += grey[i]; }
  let m = 0, m2 = 0, n = 0;
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    const v = 4 * grey[i] - grey[i - 1] - grey[i + 1] - grey[i - w] - grey[i + w];
    m += v; m2 += v * v; n++;
  }
  m /= n;
  return { lapVar: m2 / n - m * m, brightness: sum / (w * h) };
}

/**
 * Returns { ok, checks: [{id, label, pass, tip}], blob, pose } — the UI shows each check.
 * Fails open (ok with a note) if the pose model can't load, so a slow network never blocks a user.
 */
export async function checkPhoto(file) {
  const { blob, canvas } = await normalise(file);
  const checks = [];
  const add = (id, label, pass, tip) => checks.push({ id, label, pass, tip });
  const { lapVar, brightness } = sharpness(canvas);
  add("light", "Good light", brightness > 60 && brightness < 235, brightness <= 60 ? "Too dark: face a window or turn on a light." : "Too bright: avoid direct sun behind you.");
  add("sharp", "Sharp photo", lapVar > 40, "Looks blurry: hold the phone steady or use a timer.");
  let pose = null;
  try {
    const lm = await landmarker();
    const res = lm.detect(canvas);
    const people = res.landmarks || [];
    add("one", "Just you in the photo", people.length === 1, people.length === 0 ? "We couldn't find a person. Stand in the middle of the frame." : "We see more than one person. Crop others out.");
    if (people.length >= 1) {
      const p = people[0];
      pose = p;
      const vis = (i) => (p[i].visibility ?? 1) > 0.5 && p[i].y > 0 && p[i].y < 1 && p[i].x > 0 && p[i].x < 1;
      const head = vis(0), feet = vis(27) && vis(28), hips = vis(23) && vis(24);
      add("full", "Head to feet", head && feet, !head ? "Your head is cut off. Step back a little." : "Your feet are cut off. Step back so your whole body fits.");
      const shoulderW = Math.abs(p[11].x - p[12].x), hipW = Math.abs(p[23].x - p[24].x);
      add("front", "Facing the camera", shoulderW > 0.08 && hips && hipW > 0.04, "Turn to face the camera with arms relaxed.");
      const armsOut = Math.abs(p[15].x - p[11].x) < 0.25 && Math.abs(p[16].x - p[12].x) < 0.25;
      add("arms", "Arms relaxed", armsOut, "Relax your arms by your sides so clothes drape naturally.");
    }
  } catch (e) {
    add("model", "Pose check", true, "Pose check unavailable on this connection; we'll still try.");
  }
  const hard = ["one", "full"];
  const ok = checks.filter((c) => hard.includes(c.id)).every((c) => c.pass) && checks.filter((c) => !c.pass).length <= 1;
  return { ok, checks, blob, canvas, pose };
}
