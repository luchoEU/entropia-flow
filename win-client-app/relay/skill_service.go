package main

import (
	"context"
	"encoding/json"
	"fmt"
	"image"
	"image/color"
	"strings"
	"sync"
	"time"

	"github.com/kbinani/screenshot"
)

type skillProgressKey struct{}

func skillProgress(ctx context.Context, stage string) {
	if report, ok := ctx.Value(skillProgressKey{}).(func(string)); ok {
		report(stage)
	}
}

type skillRPC struct {
	RequestID      string                 `json:"requestId"`
	Action         string                 `json:"action"`
	ScanID         string                 `json:"scanId"`
	DelayMs        int                    `json:"delayMs"`
	OverlayID      string                 `json:"overlayId"`
	ExpectedWindow *skillWindow           `json:"expectedWindow"`
	Calibration    skillVisionCalibration `json:"calibration"`
}

type skillRun struct {
	owner      *directPeer
	overlayID  string
	ctx        context.Context
	cancel     context.CancelFunc
	state      string
	stage      string
	page       int
	rows       []skillScanResult
	err        string
	diagnostic string
	heartbeat  time.Time
	resume     chan struct{}
}

type skillService struct {
	mu                 sync.Mutex
	captures           map[*directPeer]skillWindow
	captureOverlays    map[*directPeer]string
	runs               map[string]*skillRun
	active             *skillRun
	newMouse           func() (skillMouse, error)
	readPixel          func(skillPoint) (skillColor, error)
	autoCapture        func(skillRect) (image.Image, error)
	autoEnvironment    func(context.Context, string) skillCaptureEnvironment
	autoDetect         func(context.Context, image.Image, skillWindow, skillMouse) (skillVisionCalibration, skillCalibrationPreview, error)
	saveDiagnostic     func(image.Image, skillDiagnostic) string
	saveScanDiagnostic func(skillScanDiagnostic) string
}

func newSkillService() *skillService {
	return &skillService{captures: map[*directPeer]skillWindow{}, captureOverlays: map[*directPeer]string{}, runs: map[string]*skillRun{}, newMouse: newPlatformSkillMouse, autoEnvironment: func(context.Context, string) skillCaptureEnvironment { return newSkillCaptureEnvironment() }, autoDetect: detectAutomaticSkillCalibration, saveDiagnostic: persistSkillDiagnostic, saveScanDiagnostic: persistSkillScanDiagnostic, autoCapture: func(r skillRect) (image.Image, error) {
		return screenshot.CaptureRect(image.Rect(r.Left, r.Top, r.Right, r.Bottom))
	}, readPixel: func(p skillPoint) (skillColor, error) {
		img, err := screenshot.CaptureRect(image.Rect(p.X, p.Y, p.X+1, p.Y+1))
		if err != nil {
			return skillColor{}, err
		}
		c := color.RGBAModel.Convert(img.At(img.Bounds().Min.X, img.Bounds().Min.Y)).(color.RGBA)
		return skillColor{R: c.R, G: c.G, B: c.B}, nil
	}}
}

func (s *skillService) closeOwner(owner *directPeer) {
	s.mu.Lock()
	defer s.mu.Unlock()
	delete(s.captures, owner)
	delete(s.captureOverlays, owner)
	for id, run := range s.runs {
		if run.owner == owner {
			run.cancel()
			delete(s.runs, id)
		}
	}
}

func skillRespond(owner *directPeer, id string, result interface{}, err error) {
	payload := map[string]interface{}{"requestId": id}
	if err != nil {
		payload["error"] = err.Error()
	} else {
		payload["result"] = result
	}
	data, marshalErr := json.Marshal(directMessage{MessageType: "skill_scan_response", From: "relay", Payload: payload})
	if marshalErr == nil {
		owner.enqueue(data)
	}
}

func isSkillGameWindow(window skillWindow) bool {
	title := strings.ToLower(window.Title)
	return window.ID != 0 && window.Bounds.valid() && strings.Contains(title, "entropia") && !strings.Contains(title, "entropia flow")
}

func (s *skillService) handle(owner *directPeer, request skillRPC) {
	if !directTimingID.MatchString(request.RequestID) {
		return
	}
	switch request.Action {
	case "auto-calibrate":
		if request.DelayMs < 1000 || request.DelayMs > 10000 || !directIdentity.MatchString(request.OverlayID) {
			skillRespond(owner, request.RequestID, nil, fmt.Errorf("invalid capture delay"))
			return
		}
		s.mu.Lock()
		delete(s.captures, owner)
		delete(s.captureOverlays, owner)
		s.mu.Unlock()
		go func() {
			ctx, cancel := context.WithTimeout(context.Background(), 80*time.Second)
			defer cancel()
			report := &skillDiagnostic{}
			ctx = context.WithValue(ctx, skillDiagnosticKey{}, report)
			ctx = context.WithValue(ctx, skillProgressKey{}, func(stage string) {
				data, err := json.Marshal(directMessage{MessageType: "skill_scan_progress", From: "relay", Payload: map[string]string{"requestId": request.RequestID, "stage": stage}})
				if err == nil {
					owner.enqueue(data)
				}
			})
			var diagnosticImage image.Image
			failure := func(err error) {
				report.Outcome = err.Error()
				err = fmt.Errorf("%s. %s", err, s.saveDiagnostic(diagnosticImage, *report))
				skillRespond(owner, request.RequestID, nil, err)
			}
			go func() {
				select {
				case <-owner.done:
					cancel()
				case <-ctx.Done():
				}
			}()
			mouse, err := s.newMouse()
			if err != nil {
				failure(err)
				return
			}
			env := s.autoEnvironment(ctx, request.OverlayID)
			window, finish, err := beginSkillVisibility(ctx, env, nil)
			report.Window = window
			if err != nil {
				failure(err)
				return
			}
			var cal skillVisionCalibration
			var preview skillCalibrationPreview
			err = func() error {
				width, height := window.Bounds.Right-window.Bounds.Left, window.Bounds.Bottom-window.Bounds.Top
				if width <= 0 || height <= 0 || int64(width)*int64(height) > 20_000_000 {
					return fmt.Errorf("unsupported game window dimensions")
				}
				if err := skillWait(ctx, 300*time.Millisecond); err != nil {
					return err
				}
				skillProgress(ctx, "Capturing game screen")
				err := guardedSkillOperation(ctx, env, window, window.Bounds, func() error {
					var captureErr error
					diagnosticImage, captureErr = s.autoCapture(window.Bounds)
					return captureErr
				})
				if err != nil {
					return err
				}
				cal, preview, err = s.autoDetect(ctx, diagnosticImage, window, mouse)
				if err != nil {
					return err
				}
				if err := ctx.Err(); err != nil {
					return err
				}
				if current, inspectErr := env.inspect(window); inspectErr != nil || current != window {
					return fmt.Errorf("game window or overlays changed during detection")
				}
				if _, err = newSkillVision(mouse, cal); err != nil || cal.Input.Window != window {
					return fmt.Errorf("detected calibration failed validation")
				}
				return nil
			}()
			if restoreErr := finish(); restoreErr != nil {
				if err != nil {
					err = fmt.Errorf("%v; could not restore overlays: %w", err, restoreErr)
				} else {
					err = fmt.Errorf("could not restore overlays: %w", restoreErr)
				}
			}
			if err != nil {
				if ctx.Err() == context.DeadlineExceeded {
					failure(fmt.Errorf("automatic detection timed out; try again"))
				} else {
					failure(err)
				}
				return
			}
			s.mu.Lock()
			select {
			case <-owner.done:
				s.mu.Unlock()
				failure(fmt.Errorf("automatic detection cancelled"))
				return
			default:
			}
			s.captures[owner] = window
			s.captureOverlays[owner] = request.OverlayID
			s.mu.Unlock()
			response := map[string]interface{}{"calibration": cal, "preview": preview}
			report.Outcome = "Detection succeeded"
			report.Preview = &preview
			skillProgress(ctx, "Saving diagnostics")
			response["diagnostic"] = s.saveDiagnostic(diagnosticImage, *report)
			skillRespond(owner, request.RequestID, response, nil)
		}()
	case "capture":
		if request.DelayMs < 1000 || request.DelayMs > 10000 {
			skillRespond(owner, request.RequestID, nil, fmt.Errorf("invalid capture delay"))
			return
		}
		go func() {
			t := time.NewTimer(time.Duration(request.DelayMs) * time.Millisecond)
			defer t.Stop()
			select {
			case <-owner.done:
				return
			case <-t.C:
			}
			mouse, err := s.newMouse()
			if err != nil {
				skillRespond(owner, request.RequestID, nil, err)
				return
			}
			window, err := mouse.foreground()
			if err != nil {
				skillRespond(owner, request.RequestID, nil, err)
				return
			}
			if !isSkillGameWindow(window) || (request.ExpectedWindow != nil && window != *request.ExpectedWindow) {
				skillRespond(owner, request.RequestID, nil, fmt.Errorf("focus the same Entropia game window"))
				return
			}
			position, err := mouse.position()
			if err != nil || !window.Bounds.contains(position) {
				skillRespond(owner, request.RequestID, nil, fmt.Errorf("pointer is outside the game window"))
				return
			}
			pixel, err := s.readPixel(position)
			if err != nil {
				skillRespond(owner, request.RequestID, nil, err)
				return
			}
			after, err := mouse.foreground()
			if err != nil || after != window {
				skillRespond(owner, request.RequestID, nil, fmt.Errorf("game focus changed during capture"))
				return
			}
			afterPosition, err := mouse.position()
			if err != nil || afterPosition != position {
				skillRespond(owner, request.RequestID, nil, fmt.Errorf("pointer moved during capture"))
				return
			}
			select {
			case <-owner.done:
				return
			default:
			}
			s.mu.Lock()
			s.captures[owner] = window
			s.mu.Unlock()
			skillRespond(owner, request.RequestID, map[string]interface{}{"window": window, "position": position, "color": pixel}, nil)
		}()
	case "start":
		if !directTimingID.MatchString(request.ScanID) || request.DelayMs < 0 || request.DelayMs > 10000 {
			skillRespond(owner, request.RequestID, nil, fmt.Errorf("invalid scan ID or start delay"))
			return
		}
		mouse, err := s.newMouse()
		if err != nil {
			skillRespond(owner, request.RequestID, nil, err)
			return
		}
		vision, err := newSkillVision(mouse, request.Calibration)
		if err != nil {
			skillRespond(owner, request.RequestID, nil, err)
			return
		}
		s.mu.Lock()
		window, ok := s.captures[owner]
		overlayID := s.captureOverlays[owner]
		if !ok {
			window = request.Calibration.Input.Window
			overlayID = request.OverlayID
			if !directIdentity.MatchString(overlayID) || validateSkillVerificationGeometry(request.Calibration) != nil {
				s.mu.Unlock()
				skillRespond(owner, request.RequestID, nil, fmt.Errorf("saved detection is unavailable; detect again"))
				return
			}
		}
		if overlayID == "" || window != request.Calibration.Input.Window || !isSkillGameWindow(window) || s.active != nil || s.runs[request.ScanID] != nil {
			s.mu.Unlock()
			skillRespond(owner, request.RequestID, nil, fmt.Errorf("calibration is unavailable or a scan is already active"))
			return
		}
		ctx, cancel := context.WithCancel(context.Background())
		run := &skillRun{owner: owner, overlayID: overlayID, ctx: ctx, cancel: cancel, state: "running", rows: []skillScanResult{}, heartbeat: time.Now(), resume: make(chan struct{}, 1)}
		s.runs[request.ScanID] = run
		s.active = run
		s.mu.Unlock()
		skillRespond(owner, request.RequestID, map[string]interface{}{"scanId": request.ScanID}, nil)
		go s.execute(run, vision, time.Duration(request.DelayMs)*time.Millisecond)
	case "status":
		s.mu.Lock()
		run := s.runs[request.ScanID]
		if run == nil || run.owner != owner {
			s.mu.Unlock()
			skillRespond(owner, request.RequestID, nil, fmt.Errorf("unknown scan"))
			return
		}
		run.heartbeat = time.Now()
		result := map[string]interface{}{"state": run.state, "stage": run.stage, "page": run.page, "rows": append([]skillScanResult{}, run.rows...), "error": run.err, "diagnostic": run.diagnostic}
		s.mu.Unlock()
		skillRespond(owner, request.RequestID, result, nil)
	case "continue":
		s.mu.Lock()
		run := s.runs[request.ScanID]
		if run == nil || run.owner != owner || run.state != "paused" || run.ctx.Err() != nil {
			s.mu.Unlock()
			skillRespond(owner, request.RequestID, nil, fmt.Errorf("scan is not paused or is unavailable"))
			return
		}
		run.state = "resuming"
		run.resume <- struct{}{}
		s.mu.Unlock()
		skillRespond(owner, request.RequestID, map[string]interface{}{"scanId": request.ScanID}, nil)
	case "cancel":
		s.mu.Lock()
		run := s.runs[request.ScanID]
		if run == nil || run.owner != owner {
			s.mu.Unlock()
			skillRespond(owner, request.RequestID, nil, fmt.Errorf("unknown scan"))
			return
		}
		run.cancel()
		s.mu.Unlock()
		skillRespond(owner, request.RequestID, map[string]interface{}{"scanId": request.ScanID}, nil)
	default:
		skillRespond(owner, request.RequestID, nil, fmt.Errorf("unknown skill scan action"))
	}
}

func (s *skillService) execute(run *skillRun, vision *skillVision, delay time.Duration) {
	done := make(chan struct{})
	go func() {
		ticker := time.NewTicker(time.Second)
		defer ticker.Stop()
		for {
			select {
			case <-done:
				return
			case <-run.ctx.Done():
				return
			case <-ticker.C:
				s.mu.Lock()
				stale := time.Since(run.heartbeat) > 5*time.Second
				s.mu.Unlock()
				if stale {
					run.cancel()
					return
				}
			}
		}
	}()
	report := &skillScanDiagnostic{Stage: "starting"}
	vision.diagnostic = report
	vision.input.diagnostic = report
	ctx := context.WithValue(run.ctx, skillProgressKey{}, func(stage string) { s.mu.Lock(); run.stage = stage; s.mu.Unlock() })
	visibilityCtx := context.WithValue(ctx, skillProgressKey{}, func(string) {})
	env := s.autoEnvironment(visibilityCtx, run.overlayID)
	window, finish, err := beginSkillVisibility(ctx, env, nil)
	if err == nil {
		width, height := window.Bounds.Right-window.Bounds.Left, window.Bounds.Bottom-window.Bounds.Top
		if window.Title != vision.cal.Input.Window.Title || window.Bounds != vision.cal.Input.Window.Bounds || width <= 0 || height <= 0 || int64(width)*int64(height) > 20_000_000 {
			err = fmt.Errorf("saved detection verification failed: game window moved or changed; detect again")
		}
	}
	if err == nil {
		vision.input.withHidden = func(operationCtx context.Context, region skillRect, action func() error) error {
			return guardedSkillOperation(operationCtx, env, window, region, action)
		}
		err = skillWait(ctx, delay)
	}
	if err == nil {
		skillProgress(ctx, "Verifying saved detection")
		report.Stage = "detection verification"
		err = verifySkillBeforeScan(ctx, env, window, vision.cal, report, s.autoCapture, func(ctx context.Context, pageImg image.Image) (int, error) {
			return readSkillPageWithFallback(ctx, pageImg, func(ctx context.Context, input image.Image) (string, error) {
				return recognizeSkillImageRapid(ctx, input, true)
			}, tesseractSkillText)
		})
		if err != nil && ctx.Err() == nil {
			err = fmt.Errorf("saved detection verification failed: %w; detect again", err)
		}
		if err == nil {
			vision.cal.Input.Window = window
			vision.input.cal.Window = window
		}
	}
	if err == nil {
		screen := &resumableSkillScreen{screen: vision, rearm: vision.input.rearm,
			pause: func(ctx context.Context) error {
				s.mu.Lock()
				run.state = "paused"
				run.err = "Pointer moved. Continue when ready."
				s.mu.Unlock()
				select {
				case <-ctx.Done():
					return ctx.Err()
				case <-run.resume:
					return ctx.Err()
				}
			},
			resumed: func() { s.mu.Lock(); run.state = "running"; run.err = ""; s.mu.Unlock() },
		}
		err = traverseSkills(ctx, screen, func(row skillScanResult) { s.mu.Lock(); run.rows = append(run.rows, row); s.mu.Unlock() }, func(page int) { report.Page = page; s.mu.Lock(); run.page = page; s.mu.Unlock() })
	}
	if err == nil && finish != nil {
		if current, inspectErr := env.inspect(window); inspectErr != nil || current != window {
			err = fmt.Errorf("game window or overlays changed during scanning")
		}
	}
	if finish != nil {
		if restoreErr := finish(); restoreErr != nil {
			if err != nil {
				err = fmt.Errorf("%v; could not restore overlays: %w", err, restoreErr)
			} else {
				err = fmt.Errorf("could not restore overlays: %w", restoreErr)
			}
		}
	}
	close(done)
	if err != nil {
		report.Outcome = err.Error()
	} else {
		report.Outcome = "Scan completed"
		report.Stage = "completed"
		report.image = nil
		report.processed = nil
		report.afterRow = nil
		report.afterExtract = nil
		report.afterExtractions = nil
		report.OCR = ""
	}
	diagnostic := persistSkillScanDiagnostic
	if s.saveScanDiagnostic != nil {
		diagnostic = s.saveScanDiagnostic
	}
	saved := diagnostic(*report)
	s.mu.Lock()
	defer s.mu.Unlock()
	run.diagnostic = saved
	if err != nil {
		run.state = "stopped"
		run.err = err.Error()
	} else {
		run.state = "completed"
	}
	if s.active == run {
		s.active = nil
	}
}
