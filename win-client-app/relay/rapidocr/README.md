# RapidOCR runtime

The Windows x64 executable is from RapidOcrOnnx 1.2.2 (Apache-2.0). The PP-OCRv4 detection and recognition models and v2 orientation model are from rapidocr-onnxruntime 1.4.4; the character dictionary is from PaddleOCR 2.7. The models and dictionary are distributed under Apache-2.0. These files are packaged locally for offline Skill Scanner OCR.

`worker.cpp` implements a persistent worker against the same RapidOcrOnnx engine. The relay starts it while preparing the scanner. `npm run pack` builds it using Visual Studio x64 build tools and pinned upstream sources and portable CMake. Temporarily locked build files are reported and removed by a later build when possible. The relay falls back to the command above if the worker is unavailable or fails. Worker requests are serialized and cancelled by stopping the process. Inference uses two intra-operation threads. The worker caches recognition for identical text-image pixels with a bounded cache; text detection runs on every image.

On Windows ARM64, the native detector uses the same detection model through a reusable bounded helper process for images of at least one million detector pixels and falls back to the existing detector on error. The helper exits with its worker. Set `ENTROPIA_EXPERIMENTAL_ARM_DETECTOR=0` to disable it. The package includes the native ONNX Runtime 1.22.0 DLL and an ARM64 helper.

- https://github.com/RapidAI/RapidOcrOnnx/releases/tag/1.2.2
- https://pypi.org/project/rapidocr-onnxruntime/1.4.4/
- https://github.com/PaddlePaddle/PaddleOCR/tree/release/2.7

The macOS development build prepares a local Python environment using rapidocr-onnxruntime 1.4.4 and copies the models beside the relay. `mac_worker.py` maintains a persistent local worker for Mining calibration and readings. Python 3.9–3.12 and network access are needed for initial setup; recognition runs offline.
