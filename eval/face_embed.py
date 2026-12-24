# Is it still the same person? One face embedding per demo photo and per render, with two small public models from OpenCV's model zoo:
# YuNet finds the face and five landmarks (MIT), SFace turns the aligned 112x112 face into 128 numbers (Apache-2.0).
# Needs: pip install opencv-python-headless numpy, and the two model files:
#   curl -L -O https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/face_detection_yunet/face_detection_yunet_2023mar.onnx
#   curl -L -O https://media.githubusercontent.com/media/opencv/opencv_zoo/main/models/face_recognition_sface/face_recognition_sface_2021dec.onnx
# Usage: python eval/face_embed.py <folder with the two files> [sheet.png]  -> eval/face_embeddings.json (read by eval/face_report.mjs, no model needed)
import json, os, sys
import cv2, numpy as np
R = os.path.join(os.path.dirname(os.path.abspath(__file__)), '..'); M = sys.argv[1]
cv2.setNumThreads(2)
D = cv2.FaceDetectorYN.create(os.path.join(M, 'face_detection_yunet_2023mar.onnx'), '', (320, 320), 0.6)
F = cv2.FaceRecognizerSF.create(os.path.join(M, 'face_recognition_sface_2021dec.onnx'), '')
def face(path, edit=None):
    im = cv2.imread(path)
    if edit: im = edit(im)
    D.setInputSize((im.shape[1], im.shape[0])); f = D.detect(im)[1]
    if f is None: return None, None
    f = max(f, key=lambda r: r[2] * r[3]); crop = F.alignCrop(im, f); v = F.feature(crop)[0]; v = v / np.linalg.norm(v)
    x, y, w, h = [int(z) for z in f[:4]]
    return {'v': [round(float(z), 5) for z in v], 'box': [x, y, w, h], 'found': round(float(f[14]), 3)}, crop
def recode(im):  # the same photo, only saved again smaller and larger: what "nothing changed" scores
    s = cv2.resize(cv2.resize(im, None, fx=.75, fy=.75, interpolation=cv2.INTER_AREA), (im.shape[1], im.shape[0]), interpolation=cv2.INTER_CUBIC)
    return cv2.imdecode(cv2.imencode('.jpg', s, [cv2.IMWRITE_JPEG_QUALITY, 75])[1], 1)
out = {'models': 'YuNet 2023mar + SFace 2021dec (OpenCV model zoo)', 'photos': {}, 'resaved': {}, 'others': {}, 'renders': {}}; crops = []
for m in ('mira', 'dev'):
    p = os.path.join(R, 'public/m', m + '.jpg'); out['photos'][m], c = face(p); crops.append(c); out['resaved'][m], _ = face(p, recode)
box0 = {}
def small(im):  # a portrait is a close-up: shrink it until its face is about as large as in our full-length photos
    D.setInputSize((im.shape[1], im.shape[0])); f = max(D.detect(im)[1], key=lambda r: r[2] * r[3]); k = 90 / f[2]
    box0['v'] = [int(z) for z in f[:4]]
    return cv2.resize(im, None, fx=k, fy=k, interpolation=cv2.INTER_AREA)
for n in sorted(os.listdir(os.path.join(R, 'eval/other_faces'))):  # AI-made strangers, nearly the same description as our two demo models
    out['others'][n[:-4]], c = face(os.path.join(R, 'eval/other_faces', n), small); crops.append(c); out['others'][n[:-4]]['box0'] = box0['v']
for r in json.load(open(os.path.join(R, 'eval/manifest.json'))):
    if r.get('status', 'success') == 'success': out['renders'][r['key']], c = face(os.path.join(R, 'eval/renders', r['key'] + '.jpg')); crops.append(c)
json.dump(out, open(os.path.join(R, 'eval/face_embeddings.json'), 'w'))
if len(sys.argv) > 2:
    crops = [c if c is not None else np.zeros((112, 112, 3), np.uint8) for c in crops]; crops += [np.full((112, 112, 3), 255, np.uint8)] * (-len(crops) % 13)
    cv2.imwrite(sys.argv[2], np.vstack([np.hstack(crops[i:i + 13]) for i in range(0, len(crops), 13)]))
print(len(out['renders']), 'renders', sum(v is None for v in out['renders'].values()), 'without a face')
