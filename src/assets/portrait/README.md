# ID photo models

- `portrait-cutout.onnx` tells a person apart from the background, hair included
  ([MODNet](https://github.com/ZHKKKe/MODNet) by Zhanghan Ke et al.).
- `face-points.onnx` finds the eyes, nose and mouth (BlazeFace short range, from
  [MediaPipe](https://github.com/google-ai-edge/mediapipe) by Google).

Both are under the [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0).

Changes made for KlikDo: both have a fixed input size (512 x 672 and 128 x 128) and weights stored as 8 bit numbers,
and BlazeFace was converted from TensorFlow Lite to ONNX, with its two answers joined into one.
