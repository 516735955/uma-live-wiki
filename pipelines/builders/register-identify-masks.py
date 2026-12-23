"""Register existing head outlines to school portraits. Offline tool, requires OpenCV."""
import json
from pathlib import Path
import cv2 as cv
import numpy as np

ROOT = Path(__file__).resolve().parents[2]
ART = ROOT / "media/characters"
MASK = ROOT / "pipelines/builders/identify-art"
cv.setNumThreads(1)


def surface(path):
    image = cv.imread(str(path), cv.IMREAD_UNCHANGED)
    alpha = image[:, :, 3].astype(np.float32) / 255
    gray = cv.cvtColor(image, cv.COLOR_BGRA2GRAY)
    return (gray*alpha + 245*(1-alpha)).astype(np.uint8)


def align(name):
    small, full = (surface(ART / folder / (name + '.png')) for folder in ('official','illustrations'))
    sift = cv.SIFT_create()
    a, u = sift.detectAndCompute(small, None)
    b, v = sift.detectAndCompute(full, None)
    pairs = [(a[m.queryIdx].pt, b[m.trainIdx].pt) for m,n in cv.BFMatcher().knnMatch(u,v,k=2)
             if m.distance < 0.74*n.distance]
    if len(pairs) < 6:
        return None
    x,y = (np.float32(z) for z in zip(*pairs))
    matrix, kept = cv.estimateAffinePartial2D(x,y,ransacReprojThreshold=2)
    if matrix is None or kept.sum()<6:
        return None
    # A common scale and two translations preserve the painted shape.
    x, y = x[kept.ravel()>0], y[kept.ravel()>0]
    s = np.sum((x-x.mean(0))*(y-y.mean(0)))/np.sum((x-x.mean(0))**2)
    dx,dy = np.median(y-x*s,axis=0)
    aligned = cv.warpAffine(full,np.float32([[s,0,dx],[0,s,dy]]),small.shape[::-1],
                            flags=cv.INTER_LINEAR | cv.WARP_INVERSE_MAP,borderValue=245)
    score = cv.matchTemplate(aligned,small,cv.TM_CCOEFF_NORMED)[0,0]
    if score<.9:
        print(name, len(pairs),float(score))
        return None
    return [round(float(z),6) for z in (s,dx,dy)]


if __name__ == '__main__':
    ids = json.loads((ROOT/'data/sources/battle/allowlists.json').read_text())['playableUma']
    mappings = {name:align(name) for name in sorted(ids)}
    print("Mapped",sum(bool(m) for m in mappings.values()),"of",len(ids))
    print("Unmatched", [k for k,v in mappings.items() if not v])
    (MASK/'registration.json').write_text(json.dumps(mappings, indent=2)+'\n')
