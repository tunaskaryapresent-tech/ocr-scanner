import { useState } from 'react';
import { getLastStill } from '../engine/cameraStream';

/** Stands in for the picture until the camera gives its first frame */
export function CameraStarting() {
  const [still] = useState(getLastStill);
  return (
    <div className="kd-cam-starting">
      {still && <img src={still} alt="" className="kd-cam-still" />}
      <span className="kd-cam-slow" role="img" aria-label="Kamera sedang dibuka" />
    </div>
  );
}
