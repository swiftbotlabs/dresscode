#!/usr/bin/env python3
"""Raw generated images -> public assets. Garments: trim to the garment, square, white margin, 1000 px JPEG; measure the
dominant colour (median of non-background pixels) into catalog.json/closets.json. Models: JPEG, long side 1152."""
import glob, json, os
from PIL import Image, ImageChops
import numpy as np
RAW = os.environ.get("RAW_DIR", "../assets/raw")  # raw generated images, one <id>.webp each
def bg_mask(a):  # True where background: close to the median corner colour (studio backdrops are light grey, not pure white)
    h, w, _ = a.shape; k = max(8, min(h, w) // 25)
    corners = np.concatenate([a[:k, :k].reshape(-1, 3), a[:k, -k:].reshape(-1, 3), a[-k:, :k].reshape(-1, 3), a[-k:, -k:].reshape(-1, 3)])
    bg = np.median(corners, axis=0)
    return np.abs(a.astype(int) - bg).max(axis=2) < 22
def process_garment(k):
    im = Image.open(f"{RAW}/{k}.webp").convert("RGB"); a = np.asarray(im)
    fg = ~bg_mask(a)
    ys, xs = np.where(fg)
    if len(xs) < 100: return None
    x0, x1, y0, y1 = xs.min(), xs.max(), ys.min(), ys.max()
    out = im  # raw renders are square and already framed with margin; trimming/padding leaves seams on graded backdrops
    out = out.resize((1000, 1000), Image.LANCZOS); out.save(f"public/g/{k}.jpg", quality=90, optimize=True)
    px = a[fg]; med = np.median(px, axis=0).astype(int)
    return "#%02x%02x%02x" % tuple(med)
cat = json.load(open("src/data/catalog.json")); cl = json.load(open("src/data/closets.json"))
items = cat + [i for c in cl.values() for i in c["items"]]
done = 0
for i in items:
    if os.path.exists(f"{RAW}/{i['id']}.webp"):
        c = process_garment(i["id"])
        if c: i["color"] = c; i["real"] = True; done += 1
    if os.path.exists(f"public/g/{i['id']}.jpg"):  # content version: cache keys change when an image is replaced
        i["v"] = __import__("hashlib").sha256(open(f"public/g/{i['id']}.jpg", "rb").read()).hexdigest()[:10]
for m in ("mira", "dev"):
    if os.path.exists(f"{RAW}/m-{m}.webp"):
        im = Image.open(f"{RAW}/m-{m}.webp").convert("RGB"); im.thumbnail((1152, 1152)); im.save(f"public/m/{m}.jpg", quality=92); done += 1
json.dump(cat, open("src/data/catalog.json", "w"), indent=1); json.dump(cl, open("src/data/closets.json", "w"), indent=1)
print("processed", done, "missing", [i["id"] for i in items if not i.get("real")])
