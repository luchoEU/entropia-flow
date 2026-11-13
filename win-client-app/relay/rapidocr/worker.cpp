#include "OcrLite.h"
#ifdef _WIN32
#include "native_detector_bridge.h"
#endif
#include <chrono>
#include <iomanip>
#include <iostream>
#include <stdexcept>
#include <string>

// The relay owns this process and sends one UTF-8 image path per line. Keep the
// model loaded until stdin closes; emit the same boxes, text and scores as the
// packaged RapidOCR command, between unambiguous response markers.
int main(int argc, char **argv) {
    if (argc != 3 || std::string(argv[1]) != "--models") return 1;
    const std::string models = argv[2];
    OcrLite engine;
    engine.setNumThread(2);
    const auto modelStart = std::chrono::steady_clock::now();
    if (!engine.initModels(models + "/ch_PP-OCRv4_det_infer.onnx",
                           models + "/ch_ppocr_mobile_v2.0_cls_infer.onnx",
                           models + "/ch_PP-OCRv4_rec_infer.onnx",
                           models + "/ppocr_keys_v1.txt")) return 2;

    const double modelMs = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - modelStart).count();
    bool first = true;

    std::string image;
    while (std::getline(std::cin, image)) {
        try {
            const auto slash = image.find_last_of("/\\");
            if (slash == std::string::npos) throw std::runtime_error("invalid image path");
            const std::string dir = image.substr(0, slash + 1);
            const std::string name = image.substr(slash + 1);
            const auto start = std::chrono::steady_clock::now();
            const auto result = engine.detect(dir.c_str(), name.c_str(), 0, 4096, 0.5f, 0.3f, 1.6f, false, false);
            const double ms = std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - start).count();
            double textMs = 0;
            for (const auto &block : result.textBlocks) textMs += block.crnnTime;
            std::cout << "@@EFBEGIN\n" << std::setprecision(9);
            if (first) { std::cout << "ModelLoadTime(" << modelMs << "ms)\n"; first = false; }
#ifdef _WIN32
            if (ef_native_detector::used()) std::cout << "NativeDetectorUsed(1)\nNativeDetectorStarts(" << ef_native_detector::starts() << ")\nNativeDetectorTime(" << ef_native_detector::durationMs() << "ms)\nNativeDetectorInputTime(" << ef_native_detector::inputMs() << "ms)\n";
#endif
            std::cout << "DetectionTime(" << result.dbNetTime << "ms)\nTextRecognitionTime(" << textMs << "ms)\n";
            for (size_t i = 0; i < result.textBlocks.size(); ++i) {
                const auto &block = result.textBlocks[i];
                if (block.boxPoint.size() != 4) throw std::runtime_error("invalid text box");
                std::cout << "TextBox[" << i << "](+padding)[score(" << block.boxScore << "),";
                for (size_t j = 0; j < 4; ++j) {
                    if (j) std::cout << ", ";
                    std::cout << "[x: " << block.boxPoint[j].x << ", y: " << block.boxPoint[j].y << "]";
                }
                std::cout << "]\ntextLine[" << i << "](";
                for (char c : block.text) std::cout << ((c == '\n' || c == '\r') ? ' ' : c);
                std::cout << ")\ntextScores[" << i << "]{";
                for (size_t j = 0; j < block.charScores.size(); ++j) {
                    if (j) std::cout << ',';
                    std::cout << block.charScores[j];
                }
                std::cout << "}\n";
            }
            std::cout << "=====End detect=====\nFullDetectTime(" << ms << "ms)\n@@EFEND\n" << std::flush;
        } catch (...) {
            // Incomplete output makes the relay discard this worker and retry
            // using the existing command. Never reuse a failed OCR engine.
            std::cout << "@@EFBEGIN\nerror\n@@EFEND\n" << std::flush;
            return 3;
        }
    }
    return 0;
}
