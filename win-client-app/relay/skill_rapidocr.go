package main

import (
	"bufio"
	"context"
	"fmt"
	"image"
	"image/color"
	"image/png"
	"io"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"runtime"
	"sort"
	"strconv"
	"strings"
	"sync"
	"time"

	"golang.org/x/image/draw"
)

// rapidWorker serializes requests to one isolated model process. A cancelled,
// stalled or malformed request discards the process before another can use it.
type rapidWorker struct {
	executable, models string
	gate               chan struct{}
	cmd                *exec.Cmd
	in                 io.WriteCloser
	out                *bufio.Scanner
	idle               *time.Timer
}

func newRapidWorker(executable, models string) *rapidWorker {
	w := &rapidWorker{executable: executable, models: models, gate: make(chan struct{}, 1)}
	w.gate <- struct{}{}
	return w
}

func (w *rapidWorker) stop() {
	if w.cmd == nil {
		return
	}
	_ = w.in.Close()
	_ = w.cmd.Process.Kill()
	_ = w.cmd.Wait()
	w.cmd, w.in, w.out = nil, nil, nil
}

func (w *rapidWorker) close() {
	<-w.gate
	defer func() { w.gate <- struct{}{} }()
	if w.idle != nil {
		w.idle.Stop()
		w.idle = nil
	}
	w.stop()
}

func (w *rapidWorker) start() error {
	cmd := exec.Command(w.executable, "--models", w.models)
	configureRapidProcess(cmd)
	in, err := cmd.StdinPipe()
	if err != nil {
		return err
	}
	out, err := cmd.StdoutPipe()
	if err != nil {
		_ = in.Close()
		return err
	}
	cmd.Stderr = io.Discard
	if err := cmd.Start(); err != nil {
		_ = in.Close()
		return err
	}
	scanner := bufio.NewScanner(out)
	scanner.Buffer(make([]byte, 4096), 4*1024*1024)
	w.cmd, w.in, w.out = cmd, in, scanner
	return nil
}

// Start loading models while the scanner prepares its window. A failed warmup
// leaves the normal worker and command fallback paths unchanged.
func (w *rapidWorker) prewarm(ctx context.Context) error {
	select {
	case <-ctx.Done():
		return ctx.Err()
	case <-w.gate:
	}
	defer func() {
		if w.cmd != nil {
			if w.idle != nil {
				w.idle.Stop()
			}
			w.idle = time.AfterFunc(30*time.Second, w.close)
		}
		w.gate <- struct{}{}
	}()
	if err := ctx.Err(); err != nil {
		return err
	}
	if w.cmd == nil {
		return w.start()
	}
	return nil
}

func (w *rapidWorker) read(ctx context.Context, imagePath string) (string, error) {
	if strings.ContainsAny(imagePath, "\r\n") {
		return "", fmt.Errorf("invalid OCR image path")
	}
	select {
	case <-ctx.Done():
		return "", ctx.Err()
	case <-w.gate:
	}
	if w.idle != nil {
		w.idle.Stop()
		w.idle = nil
	}
	defer func() {
		if w.cmd != nil {
			w.idle = time.AfterFunc(30*time.Second, w.close)
		}
		w.gate <- struct{}{}
	}()
	if err := ctx.Err(); err != nil {
		return "", err
	}
	if w.cmd == nil {
		if err := w.start(); err != nil {
			return "", err
		}
	}
	if _, err := io.WriteString(w.in, imagePath+"\n"); err != nil {
		w.stop()
		return "", err
	}
	type result struct {
		output string
		err    error
	}
	done := make(chan result, 1)
	scanner := w.out
	go func() {
		var out strings.Builder
		begun := false
		preambleBytes := 0
		for scanner.Scan() {
			line := scanner.Text()
			if !begun {
				if line == "@@EFBEGIN" {
					begun = true
				} else {
					preambleBytes += len(line) + 1
					if preambleBytes > 1024*1024 {
						done <- result{err: fmt.Errorf("OCR worker preamble too large")}
						return
					}
				}
				continue
			}
			if line == "@@EFEND" {
				done <- result{output: out.String()}
				return
			}
			if out.Len()+len(line) > 8*1024*1024 {
				done <- result{err: fmt.Errorf("OCR worker output too large")}
				return
			}
			out.WriteString(line)
			out.WriteByte('\n')
		}
		err := scanner.Err()
		if err == nil {
			err = io.ErrUnexpectedEOF
		}
		done <- result{err: err}
	}()
	timeout := time.NewTimer(60 * time.Second)
	defer timeout.Stop()
	select {
	case <-ctx.Done():
		w.stop()
		return "", ctx.Err()
	case <-timeout.C:
		w.stop()
		return "", fmt.Errorf("OCR worker timed out")
	case r := <-done:
		if r.err != nil {
			w.stop()
			return "", r.err
		}
		if _, err := parseRapidSkillOutput(r.output); err != nil {
			w.stop()
			return "", err
		}
		return r.output, nil
	}
}

var rapidWorkers = struct {
	sync.Mutex
	items map[string]*rapidWorker
}{items: make(map[string]*rapidWorker)}

type rapidWorkerLaneKey struct{}

func sharedRapidWorker(executable, models string) *rapidWorker {
	return sharedRapidWorkerLane(executable, models, "")
}

func sharedRapidWorkerLane(executable, models, lane string) *rapidWorker {
	key := executable + "\x00" + models + "\x00" + lane
	rapidWorkers.Lock()
	defer rapidWorkers.Unlock()
	if rapidWorkers.items[key] == nil {
		rapidWorkers.items[key] = newRapidWorker(executable, models)
	}
	return rapidWorkers.items[key]
}

var rapidBoxPattern = regexp.MustCompile(`^TextBox\[(\d+)\].*\[x: (-?\d+), y: (-?\d+)\], \[x: (-?\d+), y: (-?\d+)\], \[x: (-?\d+), y: (-?\d+)\], \[x: (-?\d+), y: (-?\d+)\]`)
var rapidTextPattern = regexp.MustCompile(`^textLine\[(\d+)\]\((.*)\)$`)
var rapidScoresPattern = regexp.MustCompile(`(?m)^textScores\[(\d+)\]\{([^}]*)\}`)
var rapidRecognitionTimingPattern = regexp.MustCompile(`FullDetectTime\(([0-9]+(?:\.[0-9]+)?)ms\)`)
var rapidModelLoadTimingPattern = regexp.MustCompile(`ModelLoadTime\(([0-9]+(?:\.[0-9]+)?)ms\)`)
var rapidDetectionTimingPattern = regexp.MustCompile(`DetectionTime\(([0-9]+(?:\.[0-9]+)?)ms\)`)
var rapidTextTimingPattern = regexp.MustCompile(`TextRecognitionTime\(([0-9]+(?:\.[0-9]+)?)ms\)`)
var rapidNativeDetectorTimingPattern = regexp.MustCompile(`NativeDetectorTime\(([0-9]+(?:\.[0-9]+)?)ms\)`)
var rapidNativeDetectorInputTimingPattern = regexp.MustCompile(`NativeDetectorInputTime\(([0-9]+(?:\.[0-9]+)?)ms\)`)

func rapidSkillStageTimings(output string) (*float64, *float64) {
	parse := func(pattern *regexp.Regexp) *float64 {
		match := pattern.FindStringSubmatch(output)
		if len(match) != 2 {
			return nil
		}
		value, err := strconv.ParseFloat(match[1], 64)
		if err != nil {
			return nil
		}
		return &value
	}
	return parse(rapidDetectionTimingPattern), parse(rapidTextTimingPattern)
}

func rapidNativeDetectorTimings(output string) (*float64, *float64) {
	parse := func(pattern *regexp.Regexp) *float64 {
		match := pattern.FindStringSubmatch(output)
		if len(match) != 2 {
			return nil
		}
		value, err := strconv.ParseFloat(match[1], 64)
		if err != nil {
			return nil
		}
		return &value
	}
	return parse(rapidNativeDetectorTimingPattern), parse(rapidNativeDetectorInputTimingPattern)
}

func encodeSkillImage(output io.Writer, img image.Image) error {
	encoder := png.Encoder{CompressionLevel: png.BestSpeed}
	return encoder.Encode(output, img)
}

func rapidSkillModelLoadTime(output string) *float64 {
	match := rapidModelLoadTimingPattern.FindStringSubmatch(output)
	if len(match) != 2 {
		return nil
	}
	value, err := strconv.ParseFloat(match[1], 64)
	if err != nil {
		return nil
	}
	return &value
}

func rapidSkillRecognitionTime(output string) *float64 {
	match := rapidRecognitionTimingPattern.FindStringSubmatch(output)
	if len(match) != 2 {
		return nil
	}
	value, err := strconv.ParseFloat(match[1], 64)
	if err != nil {
		return nil
	}
	return &value
}

func rapidSkillNumericConfidence(output string) bool {
	matches := rapidScoresPattern.FindAllStringSubmatch(output, -1)
	if len(matches) == 0 {
		return false
	}
	texts := map[string][]rune{}
	for _, line := range strings.Split(output, "\n") {
		if m := rapidTextPattern.FindStringSubmatch(strings.TrimSpace(line)); m != nil {
			texts[m[1]] = []rune(m[2])
		}
	}
	for _, match := range matches {
		chars, ok := texts[match[1]]
		if !ok {
			return false
		}
		scores := strings.Split(match[2], ",")
		if len(scores) != len(chars) {
			return false
		}
		for i, raw := range scores {
			if chars[i] == ' ' || chars[i] == '\t' {
				continue
			}
			v, err := strconv.ParseFloat(strings.TrimSpace(raw), 64)
			if err != nil || v < 0.75 || v > 1 {
				return false
			}
		}
	}
	return true
}

func parseRapidSkillOutput(output string) ([]skillOCRLine, error) {
	boxes := map[int]skillRect{}
	texts := map[int]string{}
	complete := false
	for _, line := range strings.Split(output, "\n") {
		line = strings.TrimSpace(line)
		if line == "=====End detect=====" {
			complete = true
		}
		if m := rapidBoxPattern.FindStringSubmatch(line); m != nil {
			id, _ := strconv.Atoi(m[1])
			var values [8]int
			for i := range values {
				values[i], _ = strconv.Atoi(m[i+2])
			}
			r := skillRect{values[0], values[1], values[0], values[1]}
			for i := 2; i < 8; i += 2 {
				r.Left = min(r.Left, values[i])
				r.Top = min(r.Top, values[i+1])
				r.Right = max(r.Right, values[i])
				r.Bottom = max(r.Bottom, values[i+1])
			}
			if r.Right <= r.Left || r.Bottom <= r.Top {
				return nil, fmt.Errorf("invalid RapidOCR bounds")
			}
			if _, ok := boxes[id]; ok {
				return nil, fmt.Errorf("duplicate RapidOCR box")
			}
			boxes[id] = r
		}
		if m := rapidTextPattern.FindStringSubmatch(line); m != nil {
			id, _ := strconv.Atoi(m[1])
			if _, ok := texts[id]; ok {
				return nil, fmt.Errorf("duplicate RapidOCR text")
			}
			texts[id] = strings.TrimSpace(m[2])
		}
	}
	if !complete || len(boxes) != len(texts) {
		return nil, fmt.Errorf("incomplete RapidOCR output")
	}
	ids := make([]int, 0, len(boxes))
	for id := range boxes {
		if _, ok := texts[id]; !ok {
			return nil, fmt.Errorf("unmatched RapidOCR text")
		}
		ids = append(ids, id)
	}
	sort.Ints(ids)
	result := make([]skillOCRLine, 0, len(ids))
	for _, id := range ids {
		if texts[id] != "" {
			result = append(result, skillOCRLine{texts[id], boxes[id]})
		}
	}
	return result, nil
}

func rapidSkillPaths() (string, string, error) {
	if exe, models := os.Getenv("ENTROPIA_RAPIDOCR_EXECUTABLE"), os.Getenv("ENTROPIA_RAPIDOCR_MODELS"); exe != "" && models != "" {
		return exe, models, nil
	}
	exe, err := os.Executable()
	if err != nil {
		return "", "", err
	}
	root := filepath.Join(filepath.Dir(exe), "rapidocr")
	if runtime.GOOS == "darwin" {
		return filepath.Join(root, "RapidOcrWorker"), filepath.Join(root, "models"), nil
	}
	return filepath.Join(root, "RapidOcrOnnx.exe"), filepath.Join(root, "models"), nil
}

func prewarmRapidSkillOCR(ctx context.Context) {
	exe, models, err := rapidSkillPaths()
	if err != nil {
		return
	}
	worker := os.Getenv("ENTROPIA_RAPIDOCR_WORKER")
	if worker == "" {
		if runtime.GOOS == "darwin" && os.Getenv("ENTROPIA_RAPIDOCR_EXECUTABLE") == "" {
			worker = exe
		} else {
			worker = filepath.Join(filepath.Dir(exe), "RapidOcrWorker.exe")
		}
	}
	if info, err := os.Stat(worker); err != nil || !info.Mode().IsRegular() {
		return
	}
	_ = sharedRapidWorker(worker, models).prewarm(ctx)
}

func runRapidSkillOCR(ctx context.Context, img image.Image) ([]skillOCRLine, string, error) {
	timing := skillOCRProcessTiming{Engine: "rapidocr"}
	if report := skillDiagnosticFromContext(ctx); report != nil && report.OCRTiming != nil {
		defer func() { report.OCRTiming.Processes = append(report.OCRTiming.Processes, timing) }()
	}
	exe, models, err := rapidSkillPaths()
	if err != nil {
		return nil, "", fmt.Errorf("RapidOCR unavailable: %w", err)
	}
	for _, p := range []string{exe, filepath.Join(models, "ch_PP-OCRv4_det_infer.onnx"), filepath.Join(models, "ch_ppocr_mobile_v2.0_cls_infer.onnx"), filepath.Join(models, "ch_PP-OCRv4_rec_infer.onnx"), filepath.Join(models, "ppocr_keys_v1.txt")} {
		if info, e := os.Stat(p); e != nil || info.IsDir() {
			return nil, "", fmt.Errorf("RapidOCR runtime or model is missing: %s", filepath.Base(p))
		}
	}
	dir, err := os.MkdirTemp("", "entropia-rapidocr-")
	if err != nil {
		return nil, "", err
	}
	defer os.RemoveAll(dir)
	path := filepath.Join(dir, "capture.png")
	f, err := os.Create(path)
	if err != nil {
		return nil, "", err
	}
	started := time.Now()
	err = encodeSkillImage(f, img)
	timing.EncodeMs = float64(time.Since(started).Microseconds()) / 1000
	closeErr := f.Close()
	if err != nil {
		return nil, "", err
	}
	if closeErr != nil {
		return nil, "", closeErr
	}
	worker := os.Getenv("ENTROPIA_RAPIDOCR_WORKER")
	if worker == "" {
		if runtime.GOOS == "darwin" && os.Getenv("ENTROPIA_RAPIDOCR_EXECUTABLE") == "" {
			worker = exe
		} else {
			worker = filepath.Join(filepath.Dir(exe), "RapidOcrWorker.exe")
		}
	}
	started = time.Now()
	if info, workerErr := os.Stat(worker); workerErr == nil && info.Mode().IsRegular() {
		lane, _ := ctx.Value(rapidWorkerLaneKey{}).(string)
		output, workerErr := sharedRapidWorkerLane(worker, models, lane).read(ctx, path)
		if workerErr == nil {
			timing.Engine = "rapidocr-worker"
			timing.ProcessMs = float64(time.Since(started).Microseconds()) / 1000
			timing.ModelLoadMs = rapidSkillModelLoadTime(output)
			timing.RecognitionMs = rapidSkillRecognitionTime(output)
			timing.DetectionMs, timing.TextRecognitionMs = rapidSkillStageTimings(output)
			timing.NativeDetector = strings.Contains(output, "\nNativeDetectorUsed(1)\n") || strings.HasPrefix(output, "NativeDetectorUsed(1)\n")
			timing.NativeDetectorMs, timing.NativeDetectorInputMs = rapidNativeDetectorTimings(output)
			lines, err := parseRapidSkillOutput(output)
			return lines, output, err
		}
		if ctx.Err() != nil {
			return nil, "", ctx.Err()
		}
		timing.Engine = "rapidocr-command-after-worker"
		if runtime.GOOS == "darwin" && worker == exe {
			return nil, "", fmt.Errorf("RapidOCR worker failed: %w", workerErr)
		}
	}
	cmd := exec.CommandContext(ctx, exe, "--models", models, "--det", "ch_PP-OCRv4_det_infer.onnx", "--cls", "ch_ppocr_mobile_v2.0_cls_infer.onnx", "--rec", "ch_PP-OCRv4_rec_infer.onnx", "--keys", "ppocr_keys_v1.txt", "--image", path, "--numThread", "2", "--padding", "0", "--maxSideLen", "4096", "--boxScoreThresh", "0.5", "--boxThresh", "0.3", "--unClipRatio", "1.6", "--doAngle", "0", "--mostAngle", "0", "--GPU", "-1")
	configureRapidProcess(cmd)
	output, err := cmd.Output()
	timing.ProcessMs = float64(time.Since(started).Microseconds()) / 1000
	timing.RecognitionMs = rapidSkillRecognitionTime(string(output))
	if err != nil {
		return nil, "", fmt.Errorf("RapidOCR failed: %w", err)
	}
	lines, err := parseRapidSkillOutput(string(output))
	return lines, string(output), err
}

func prepareRapidSkillCrop(img image.Image) image.Image {
	b := img.Bounds()
	const scale, padding = 4, 16
	dst := image.NewRGBA(image.Rect(0, 0, b.Dx()*scale+2*padding, b.Dy()*scale+2*padding))
	draw.Draw(dst, dst.Bounds(), image.NewUniform(color.Black), image.Point{}, draw.Src)
	draw.CatmullRom.Scale(dst, image.Rect(padding, padding, padding+b.Dx()*scale, padding+b.Dy()*scale), img, b, draw.Over, nil)
	return dst
}
