# Cut, pattern and detail with the colour taken out: one DINOv2-small embedding per product photo and per render.
# For a render we keep only the pixels that changed between the person photo and the result (the new garment), on white.
# Every image is turned to grey and shifted to the same mean lightness, so neither colour nor "dark or light" can give the answer.
# Needs: pip install onnxruntime pillow numpy, and the model file (Apache-2.0):
#   curl -L -o dinov2-small.onnx https://huggingface.co/Xenova/dinov2-small/resolve/main/onnx/model.onnx
# Usage: python eval/shape_embed.py dinov2-small.onnx   -> eval/shape_embeddings.json (read by eval/shape_id.mjs, no model needed)
import json, os, sys
import numpy as np, onnxruntime as ort
from PIL import Image, ImageDraw, ImageFilter
R = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'); J = lambda p: json.load(open(os.path.join(R, p)))
items = J('src/data/catalog.json') + [i for c in J('src/data/closets.json').values() for i in c['items']] + J('eval/extra_items.json')
items = {i['id']: i for i in items}
so = ort.SessionOptions(); so.intra_op_num_threads = 2; S = ort.InferenceSession(sys.argv[1], so)
gfile = lambda i: os.path.join(R, i['img'].lstrip('/') if i['img'].startswith('/eval/') else 'public/' + i['img'].lstrip('/'))
pfile = lambda k: os.path.join(R, 'public/m', k[5:] + '.jpg') if k.startswith('demo-') else os.path.join(R, 'eval/renders', k[5:] + '.jpg')
def embed(rgb, mask):
    g = np.asarray(rgb.convert('L')).astype(np.float32); m = np.asarray(mask) > 127
    ys, xs = np.where(m); y0, y1 = np.percentile(ys, [1, 99]).astype(int); x0, x1 = np.percentile(xs, [1, 99]).astype(int)
    g = np.where(m, np.clip(g - g[m].mean() + 120, 0, 235), 255)[y0:y1 + 1, x0:x1 + 1]
    n = int(max(g.shape) * 1.08); c = np.full((n, n), 255, np.float32); oy, ox = (n - g.shape[0]) // 2, (n - g.shape[1]) // 2; c[oy:oy + g.shape[0], ox:ox + g.shape[1]] = g
    a = np.asarray(Image.fromarray(c.astype(np.uint8)).resize((224, 224), Image.BICUBIC)).astype(np.float32) / 255
    x = np.stack([(a - u) / s for u, s in zip((.485, .456, .406), (.229, .224, .225))])[None].astype(np.float32)
    h = S.run(None, {'pixel_values': x})[0][0]; v = np.concatenate([h[0], h[1:].mean(0)]); v = v / np.linalg.norm(v); return [round(float(z), 4) for z in v], a
def product(i):
    im = Image.open(gfile(i)).convert('RGB'); im.thumbnail((512, 512)); f = im.copy()                       # flood-fill the backdrop in from the edges
    w, h = im.size; key = (255, 0, 255)
    for p in [(x, y) for x in range(0, w, 16) for y in (0, h - 1)] + [(x, y) for y in range(0, h, 16) for x in (0, w - 1)]:
        if f.getpixel(p) != key: ImageDraw.floodfill(f, p, key, thresh=14)
    m = ~(np.asarray(f) == key).all(2); return im, Image.fromarray((m * 255).astype(np.uint8)).filter(ImageFilter.MedianFilter(5))
def render(r):
    B = Image.open(os.path.join(R, 'eval/renders', r['key'] + '.jpg')).convert('RGB'); B.thumbnail((640, 640)); A = Image.open(pfile(r['parent'])).convert('RGB').resize(B.size, Image.BICUBIC)
    d = np.abs(np.asarray(A).astype(int) - np.asarray(B).astype(int)).max(2).astype(np.uint8); m = Image.fromarray(d).filter(ImageFilter.GaussianBlur(3)).point(lambda v: 255 if v > 22 else 0)
    return B, m.filter(ImageFilter.MaxFilter(5)).filter(ImageFilter.MinFilter(5))
out = {'model': 'DINOv2-small (Xenova/dinov2-small, onnx fp32), class token + mean of patch tokens', 'products': {}, 'renders': {}}; sheet = []
for k, i in items.items(): out['products'][k], a = embed(*product(i)); sheet.append(a)
for r in J('eval/manifest.json'):
    if r.get('status', 'success') == 'success': out['renders'][r['key']], a = embed(*render(r)); sheet.append(a)
json.dump(out, open(os.path.join(R, 'eval/shape_embeddings.json'), 'w'))
if len(sys.argv) > 2:
    W = 11; o = Image.new('L', (W * 120, -(-len(sheet) // W) * 120), 255); [o.paste(Image.fromarray((a * 255).astype(np.uint8)).resize((118, 118)), ((n % W) * 120, n // W * 120)) for n, a in enumerate(sheet)]; o.save(sys.argv[2])
print(len(out['products']), 'products', len(out['renders']), 'renders')
