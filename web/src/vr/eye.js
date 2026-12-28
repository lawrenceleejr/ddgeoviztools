// The camera of the flat page. Its projection goes from perspective (flat = 0) to
// parallel (flat = 1), in which nothing gets smaller with distance: a view along the
// beam is then a true projection on x and y, and a track in the field a true circle.
import { PerspectiveCamera } from 'three';

const BEFORE = 12; // m in front of the camera's place that a parallel view still shows

export class Eye extends PerspectiveCamera {
  flat = 0;
  reach = 18; // m, the distance at which both projections show things equally large

  updateProjectionMatrix() {
    super.updateProjectionMatrix();
    const s = this.flat;
    if (!s) return;
    // Both are linear in the depth d, so a mixture of them is a projection as well.
    const m = this.projectionMatrix.elements;
    const [near, far, w] = [-BEFORE, this.far, s * this.reach];
    m[12] = -m[8] * w; // what an open sheet moves aside
    m[13] = -m[9] * w;
    m[8] *= 1 - s;
    m[9] *= 1 - s;
    m[10] = (1 - s) * m[10] - (w * 2) / (far - near);
    m[14] = (1 - s) * m[14] - (w * (far + near)) / (far - near);
    m[11] = s - 1;
    m[15] = w;
    this.projectionMatrixInverse.copy(this.projectionMatrix).invert();
  }
}
