# Text reading models

- `text-lines.onnx` finds the lines of text on a page (PP-OCRv6 tiny detection).
- `text-reader.onnx` reads one line of text (PP-OCRv6 small recognition).

Both come from [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR), Copyright PaddlePaddle Authors,
under the [Apache License 2.0](https://www.apache.org/licenses/LICENSE-2.0).

Changes made for KlikDo: the weights are stored as 8 bit numbers, and the reader's output keeps only the
351 Latin characters listed in `src/engine/textReader/textReader.worker.ts` instead of all 18,709.
