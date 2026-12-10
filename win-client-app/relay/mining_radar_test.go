package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"image"
	"image/color"
	"image/draw"
	"image/png"
	"net/http"
	"net/http/httptest"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/gorilla/websocket"
	xdraw "golang.org/x/image/draw"
	"golang.org/x/image/font"
	"golang.org/x/image/font/basicfont"
	"golang.org/x/image/math/fixed"
)

func TestFindMiningRadarReference(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	result, err := findMiningRadar(img)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	if !image.Pt(350, 70).In(result.Location) || !image.Pt(180, 640).In(result.Longitude) || !image.Pt(490, 640).In(result.Latitude) {
		t.Fatalf("incorrect text regions: %+v", result)
	}
}

func TestFindCurrentMiningRadarReference(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-current-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	result, err := findMiningRadar(img)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	if !image.Pt(204, 50).In(result.Location) || !image.Pt(118, 326).In(result.Longitude) || !image.Pt(292, 326).In(result.Latitude) {
		t.Fatalf("incorrect text regions: %+v", result)
	}
}

func TestMiningCoordinatesIgnoreAdjacentSpeedReading(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	crops := []image.Image{image.NewRGBA(image.Rect(0, 0, 400, 36)), image.NewRGBA(image.Rect(0, 0, 150, 56)), image.NewRGBA(image.Rect(0, 0, 151, 56))}
	ocr := func(context.Context, image.Image) ([]skillOCRLine, string, error) {
		return []skillOCRLine{
			{text: "ARIS", bounds: skillRect{401, 66, 464, 93}},
			{text: "LON35276", bounds: skillRect{81, 147, 219, 176}},
			{text: "57", bounds: skillRect{279, 151, 320, 181}},
			{text: "MS", bounds: skillRect{27, 286, 68, 316}},
			{text: "LAT20263", bounds: skillRect{136, 283, 267, 312}},
		}, "", nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	values, err := recognizeMiningRegions(context.Background(), crops, 204, 30, ocr)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || !reflect.DeepEqual(values, []string{"ARIS", "LON 35276", "LAT 20263"}) {
		t.Fatalf("values=%v err=%v", values, err)
	}
}

func TestCurrentRadarCoordinateDigitRegions(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-current-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	regions, err := miningRegionsForRadar(img.Bounds(), image.Rect(84, 71, 325, 312))
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	lon, lonErr := miningCoordinateDigits(img, regions.Longitude, "LON 38912")
	lat, latErr := miningCoordinateDigits(img, regions.Latitude, "LAT 22880")
	// ============================================================================
	// ASSERT
	// ============================================================================
	if lonErr != nil || latErr != nil {
		t.Fatalf("digit regions: %v, %v", lonErr, latErr)
	}
	if !image.Pt(135, 323).In(lon) || !image.Pt(305, 323).In(lat) || image.Pt(216, 323).In(lat) {
		t.Fatalf("digit crops include wrong text: %v, %v", lon, lat)
	}
}

func TestMiningRadarReferenceOCR(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if _, err := exec.LookPath(tesseractPath()); err != nil {
		t.Skipf("local OCR unavailable: %v", err)
	}
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	regions, err := findMiningRadar(img)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	var values []string
	for i, region := range []image.Rectangle{regions.Location, regions.Longitude, regions.Latitude} {
		crop := img.(interface {
			SubImage(image.Rectangle) image.Image
		}).SubImage(region)
		text, err := recognizeMiningText(context.Background(), crop, i, (regions.Radar.Min.X+regions.Radar.Max.X)/2-regions.Location.Min.X, regions.Radar.Dx()/8)
		if err != nil {
			t.Fatalf("OCR failed for region %d: %v", i, err)
		}
		values = append(values, text)
	}
	// ============================================================================
	// ASSERT
	// ============================================================================
	if values[0] != "Calypso" || values[1] != "LON 72021" || values[2] != "LAT 71120" {
		t.Fatalf("unexpected readings: %q", values)
	}
}

func TestMiningRadarRejectsMissingAndAmbiguousCandidates(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	b := img.Bounds()
	blank := image.NewRGBA(b)
	duplicate := image.NewRGBA(image.Rect(0, 0, b.Dx()*2, b.Dy()))
	draw.Draw(duplicate, image.Rect(0, 0, b.Dx(), b.Dy()), img, b.Min, draw.Src)
	draw.Draw(duplicate, image.Rect(b.Dx(), 0, b.Dx()*2, b.Dy()), img, b.Min, draw.Src)
	// ============================================================================
	// ACT
	// ============================================================================
	_, missingErr := findMiningRadar(blank)
	_, ambiguousErr := findMiningRadar(duplicate)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if missingErr == nil || ambiguousErr == nil {
		t.Fatal("missing or ambiguous radar must be rejected")
	}
}

func TestFindMiningRadarAfterMovementAndScaling(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	scaled := image.NewRGBA(image.Rect(0, 0, img.Bounds().Dx()*3/4, img.Bounds().Dy()*3/4))
	xdraw.NearestNeighbor.Scale(scaled, scaled.Bounds(), img, img.Bounds(), draw.Src, nil)
	canvas := image.NewRGBA(image.Rect(0, 0, 1100, 900))
	draw.Draw(canvas, scaled.Bounds().Add(image.Pt(220, 120)), scaled, image.Point{}, draw.Src)
	// ============================================================================
	// ACT
	// ============================================================================
	regions, err := findMiningRadar(canvas)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	for _, sample := range []struct {
		point  image.Point
		region image.Rectangle
	}{
		{image.Pt(220+350*3/4, 120+70*3/4), regions.Location},
		{image.Pt(220+180*3/4, 120+640*3/4), regions.Longitude},
		{image.Pt(220+490*3/4, 120+640*3/4), regions.Latitude},
	} {
		if !sample.point.In(sample.region) {
			t.Fatalf("missing expected text: %+v", regions)
		}
	}
}

func TestMiningGeometryRejectsMovedRadarDespiteGreenCoverage(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	regions, err := findMiningRadar(img)
	if err != nil {
		t.Fatal(err)
	}
	margin := regions.Radar.Dx() / 8
	check := regions.Radar.Inset(-margin).Intersect(img.Bounds())
	capture := func(offset image.Point) *image.RGBA {
		moved := image.NewRGBA(img.Bounds())
		draw.Draw(moved, img.Bounds().Add(offset), img, img.Bounds().Min, draw.Src)
		crop := image.NewRGBA(image.Rect(0, 0, check.Dx(), check.Dy()))
		draw.Draw(crop, crop.Bounds(), moved, check.Min, draw.Src)
		return crop
	}
	still := capture(image.Point{})
	moved := capture(image.Pt(80, 0))
	green, total := 0, 0
	for y := margin; y < moved.Bounds().Dy()-margin; y += 8 {
		for x := margin; x < moved.Bounds().Dx()-margin; x += 8 {
			r, g, b, _ := moved.At(x, y).RGBA()
			total++
			if g >= 7000 && g >= r*12/10 && g >= b*11/10 {
				green++
			}
		}
	}
	// ============================================================================
	// ACT
	// ============================================================================
	stillErr := verifyMiningRadarGeometry(still, check.Min, regions.Radar)
	movedErr := verifyMiningRadarGeometry(moved, check.Min, regions.Radar)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if green*100/total < 20 {
		t.Fatal("fixture must reproduce the previous green-coverage acceptance")
	}
	if stillErr != nil {
		t.Fatalf("unchanged radar rejected: %v", stillErr)
	}
	if movedErr == nil {
		t.Fatal("moved radar must invalidate calibration")
	}
}

func TestMiningRadarRejectsSolidGreenPanel(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	img := image.NewRGBA(image.Rect(0, 0, 800, 800))
	draw.Draw(img, image.Rect(150, 150, 600, 600), &image.Uniform{C: color.RGBA{R: 10, G: 100, B: 20, A: 255}}, image.Point{}, draw.Src)
	// ============================================================================
	// ACT
	// ============================================================================
	_, err := findMiningRadar(img)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil {
		t.Fatal("a solid green panel must not be detected as radar")
	}
}

func TestMiningReaderUsesOnlyCalibratedRegionsAndStopsOnMovement(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	regions, err := findMiningRadar(img)
	if err != nil {
		t.Fatal(err)
	}
	calibration := miningCalibration{Display: 0, Regions: regions}
	var captures []image.Rectangle
	var ocrCount int
	var displacement image.Point
	capture := func(region image.Rectangle) (image.Image, error) {
		captures = append(captures, region)
		canvas := image.NewRGBA(img.Bounds())
		draw.Draw(canvas, img.Bounds().Add(displacement), img, img.Bounds().Min, draw.Src)
		result := image.NewRGBA(image.Rect(0, 0, region.Dx(), region.Dy()))
		draw.Draw(result, result.Bounds(), canvas, region.Min, draw.Src)
		return result, nil
	}
	ocr := func(_ context.Context, crop image.Image, index, _, _ int) (string, error) {
		want := []image.Rectangle{regions.Location, regions.Longitude, regions.Latitude}[index]
		if crop.Bounds().Dx() != want.Dx() || crop.Bounds().Dy() != want.Dy() {
			t.Errorf("OCR received incorrect crop: %v, expected %v", crop.Bounds(), want)
		}
		ocrCount++
		return []string{"Calypso", "LON 72021", "LAT 71120"}[index], nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	reading, readErr := readMiningFromCapture(context.Background(), calibration, img.Bounds(), capture, ocr)
	firstCaptures := append([]image.Rectangle(nil), captures...)
	captures = nil
	displacement = image.Pt(80, 0)
	_, movedErr := readMiningFromCapture(context.Background(), calibration, img.Bounds(), capture, ocr)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if readErr != nil || reading["location"] != "Calypso" || reading["longitude"] != "LON 72021" || reading["latitude"] != "LAT 71120" {
		t.Fatalf("reading %v, error %v", reading, readErr)
	}
	check := regions.Radar.Inset(-regions.Radar.Dx() / 8).Intersect(img.Bounds())
	frame := check.Union(regions.Location).Union(regions.Longitude).Union(regions.Latitude)
	if len(firstCaptures) != 2 || firstCaptures[0] != frame || firstCaptures[1] != check {
		t.Fatalf("unbounded or incorrect captures: %v", firstCaptures)
	}
	if movedErr == nil || ocrCount != 3 || len(captures) != 1 {
		t.Fatalf("moved radar was read: error %v, OCR %d, captures %v", movedErr, ocrCount, captures)
	}
}

func TestMiningRadarDetectionHonorsCancellation(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	img := image.NewRGBA(image.Rect(0, 0, 1200, 1200))
	// ============================================================================
	// ACT
	// ============================================================================
	_, err := findMiningRadarContext(ctx, img)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !errors.Is(err, context.Canceled) {
		t.Fatalf("expected cancellation, got %v", err)
	}
}

func TestMiningRadarOCRAtReducedScale(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if _, err := exec.LookPath(tesseractPath()); err != nil {
		t.Skipf("local OCR unavailable: %v", err)
	}
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	for _, scale := range []struct {
		name                   string
		numerator, denominator int
	}{{"half", 1, 2}, {"three quarters", 3, 4}, {"original", 1, 1}} {
		t.Run(scale.name, func(t *testing.T) {
			scaled := image.NewRGBA(image.Rect(0, 0, img.Bounds().Dx()*scale.numerator/scale.denominator, img.Bounds().Dy()*scale.numerator/scale.denominator))
			xdraw.CatmullRom.Scale(scaled, scaled.Bounds(), img, img.Bounds(), draw.Src, nil)
			regions, err := findMiningRadar(scaled)
			if err != nil {
				t.Fatal(err)
			}
			// ============================================================================
			// ACT
			// ============================================================================
			var values []string
			for i, region := range []image.Rectangle{regions.Location, regions.Longitude, regions.Latitude} {
				text, err := recognizeMiningText(context.Background(), scaled.SubImage(region), i, (regions.Radar.Min.X+regions.Radar.Max.X)/2-regions.Location.Min.X, regions.Radar.Dx()/8)
				if err != nil {
					t.Fatalf("OCR failed: %v", err)
				}
				values = append(values, text)
			}
			// ============================================================================
			// ASSERT
			// ============================================================================
			if values[0] != "Calypso" || values[1] != "LON 72021" || values[2] != "LAT 71120" {
				t.Fatalf("unexpected scaled readings: %q", values)
			}
		})
	}
}

func TestMiningCalibrationIsNotRetainedAfterOwnerDisconnects(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	service := newSkillService()
	service.saveMiningDiagnostic = nil
	service.miningBatchOCR = nil
	peer := &directPeer{done: make(chan struct{})}
	calibration := miningCalibration{Display: 1}
	close(peer.done)
	// ============================================================================
	// ACT
	// ============================================================================
	stored := service.storeMiningCalibration(peer, calibration)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if stored || len(service.mining) != 0 {
		t.Fatal("disconnected owner retained a mining calibration")
	}
}

func TestMiningRadarIgnoresRectangularGreenBackground(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	canvas := image.NewRGBA(image.Rect(0, 0, 1600, 900))
	draw.Draw(canvas, image.Rect(50, 120, 500, 570), &image.Uniform{C: color.RGBA{R: 10, G: 100, B: 20, A: 255}}, image.Point{}, draw.Src)
	draw.Draw(canvas, img.Bounds().Add(image.Pt(800, 100)), img, img.Bounds().Min, draw.Src)
	// ============================================================================
	// ACT
	// ============================================================================
	regions, err := findMiningRadar(canvas)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || !image.Pt(1150, 170).In(regions.Location) {
		t.Fatalf("radar not identified: %+v, %v", regions, err)
	}
}

func TestMiningGeometryRejectsObscuredRadar(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	regions, err := findMiningRadar(img)
	if err != nil {
		t.Fatal(err)
	}
	check := regions.Radar.Inset(-regions.Radar.Dx() / 8).Intersect(img.Bounds())
	crop := image.NewRGBA(image.Rect(0, 0, check.Dx(), check.Dy()))
	draw.Draw(crop, crop.Bounds(), img, check.Min, draw.Src)
	center := image.Pt((regions.Radar.Min.X+regions.Radar.Max.X)/2, (regions.Radar.Min.Y+regions.Radar.Max.Y)/2).Sub(check.Min)
	draw.Draw(crop, image.Rect(center.X-110, center.Y-110, center.X+110, center.Y+110), image.Black, image.Point{}, draw.Src)
	// ============================================================================
	// ACT
	// ============================================================================
	err = verifyMiningRadarGeometry(crop, check.Min, regions.Radar)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil {
		t.Fatal("an obscured radar must invalidate calibration")
	}
}

func TestMiningRelayCalibratesReadsAndRecoversAfterMovement(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	fixture, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	bounds := image.Rect(0, 0, 1000, 800)
	offset := image.Pt(100, 40)
	service := newSkillService()
	service.saveMiningDiagnostic = nil
	service.miningBatchOCR = nil
	service.miningCalibrationDisplays = allMiningCalibrationDisplays
	service.miningDisplays = func() []image.Rectangle { return []image.Rectangle{bounds} }
	service.miningCapture = func(region image.Rectangle) (image.Image, error) {
		canvas := image.NewRGBA(bounds)
		draw.Draw(canvas, fixture.Bounds().Add(offset), fixture, fixture.Bounds().Min, draw.Src)
		result := image.NewRGBA(image.Rect(0, 0, region.Dx(), region.Dy()))
		draw.Draw(result, result.Bounds(), canvas, region.Min, draw.Src)
		return result, nil
	}
	readings := []string{"Calypso", "LON 72021", "LAT 71120"}
	service.miningOCR = func(_ context.Context, _ image.Image, i, _, _ int) (string, error) { return readings[i], nil }
	service.miningNumberOCR = func(_ context.Context, _ image.Image, i int) (string, error) {
		return strings.TrimSpace(strings.TrimPrefix(readings[i], []string{"", "LON", "LAT"}[i])), nil
	}
	d := &directRelay{clients: make(map[string]*directPeer), token: strings.Repeat("a", 64), skills: service}
	server := httptest.NewServer(http.HandlerFunc(d.handle))
	defer server.Close()
	peer := directConnect(t, server.URL, d.token, "overlay-11111111-1111-4111-8111-111111111111")
	other := directConnect(t, server.URL, d.token, "overlay-22222222-2222-4222-8222-222222222222")
	request := func(conn *websocket.Conn, action string) map[string]interface{} {
		t.Helper()
		if err := conn.WriteJSON(map[string]interface{}{"type": "skill_scan_request", "to": "skill-scanner", "data": map[string]interface{}{"requestId": "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", "action": action}}); err != nil {
			t.Fatal(err)
		}
		_ = conn.SetReadDeadline(time.Now().Add(5 * time.Second))
		var response struct {
			Type string                 `json:"type"`
			Data map[string]interface{} `json:"data"`
		}
		if err := conn.ReadJSON(&response); err != nil {
			t.Fatal(err)
		}
		if response.Type != "skill_scan_response" {
			t.Fatalf("unexpected response %v", response)
		}
		return response.Data
	}
	// ============================================================================
	// ACT
	// ============================================================================
	calibrated := request(peer, "mining-calibrate")
	first := request(peer, "mining-read")
	unauthorized := request(other, "mining-read")
	offset = offset.Add(image.Pt(80, 0))
	moved := request(peer, "mining-read")
	recalibrated := request(peer, "mining-calibrate")
	readings = []string{"Arkadia", "LON 12345", "LAT 67890"}
	recovered := request(peer, "mining-read")
	// ============================================================================
	// ASSERT
	// ============================================================================
	if calibrated["error"] != nil || recalibrated["error"] != nil || unauthorized["error"] == nil || moved["error"] == nil {
		t.Fatalf("unexpected calibration or ownership responses: %v %v %v %v", calibrated, unauthorized, moved, recalibrated)
	}
	firstResult := first["result"].(map[string]interface{})
	if firstResult["location"] != "Calypso" || firstResult["longitude"] != "LON 72021" || firstResult["latitude"] != "LAT 71120" {
		t.Fatalf("first reading: %v", first)
	}
	recoveredResult := recovered["result"].(map[string]interface{})
	if recoveredResult["location"] != "Arkadia" || recoveredResult["longitude"] != "LON 12345" || recoveredResult["latitude"] != "LAT 67890" {
		t.Fatalf("recovered reading: %v", recovered)
	}
}

func TestMiningRelayReadsReferenceWithLocalOCR(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if _, err := exec.LookPath(tesseractPath()); err != nil {
		t.Skipf("local OCR unavailable: %v", err)
	}
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	fixture, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	bounds := image.Rect(0, 0, 1000, 800)
	service := newSkillService()
	service.saveMiningDiagnostic = nil
	service.miningBatchOCR = nil
	service.miningCalibrationDisplays = allMiningCalibrationDisplays
	service.miningDisplays = func() []image.Rectangle { return []image.Rectangle{bounds} }
	service.miningCapture = func(region image.Rectangle) (image.Image, error) {
		canvas := image.NewRGBA(bounds)
		draw.Draw(canvas, fixture.Bounds().Add(image.Pt(100, 40)), fixture, fixture.Bounds().Min, draw.Src)
		result := image.NewRGBA(image.Rect(0, 0, region.Dx(), region.Dy()))
		draw.Draw(result, result.Bounds(), canvas, region.Min, draw.Src)
		return result, nil
	}
	owner := skillTestPeer()
	const id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	// ============================================================================
	// ACT
	// ============================================================================
	service.handle(owner, skillRPC{RequestID: id, Action: "mining-calibrate"})
	var calibration map[string]interface{}
	select {
	case data := <-owner.queue:
		var response struct {
			Type string                 `json:"type"`
			Data map[string]interface{} `json:"data"`
		}
		if err := json.Unmarshal(data, &response); err != nil || response.Type != "skill_scan_response" {
			t.Fatalf("invalid calibration response: %s (%v)", data, err)
		}
		calibration = response.Data
	case <-time.After(15 * time.Second):
		t.Fatal("timed out waiting for calibration response")
	}
	service.handle(owner, skillRPC{RequestID: id, Action: "mining-read"})
	var reading map[string]interface{}
	select {
	case data := <-owner.queue:
		var response struct {
			Type string                 `json:"type"`
			Data map[string]interface{} `json:"data"`
		}
		if err := json.Unmarshal(data, &response); err != nil || response.Type != "skill_scan_response" {
			t.Fatalf("invalid OCR response: %s (%v)", data, err)
		}
		reading = response.Data
	case <-time.After(15 * time.Second):
		t.Fatal("timed out waiting for OCR response")
	}
	service.closeOwner(owner)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if calibration["error"] != nil {
		t.Fatalf("calibration: %v", calibration)
	}
	result := reading["result"].(map[string]interface{})
	if result["location"] != "Calypso" || result["longitude"] != "LON 72021" || result["latitude"] != "LAT 71120" {
		t.Fatalf("OCR reading: %v", reading)
	}
}

func TestMiningLiveScreen(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if os.Getenv("ENTROPIA_MINING_LIVE_TEST") != "1" {
		t.Skip("live screen test is opt-in")
	}
	service := newSkillService()
	service.saveMiningDiagnostic = nil
	service.miningBatchOCR = nil
	owner := skillTestPeer()
	defer service.closeOwner(owner)
	response := func() map[string]interface{} {
		t.Helper()
		select {
		case data := <-owner.queue:
			var message struct {
				Payload map[string]interface{} `json:"data"`
			}
			if err := json.Unmarshal(data, &message); err != nil {
				t.Fatal(err)
			}
			return message.Payload
		case <-time.After(30 * time.Second):
			t.Fatal("live mining request timed out")
			return nil
		}
	}
	const id = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
	// ============================================================================
	// ACT
	// ============================================================================
	service.handle(owner, skillRPC{RequestID: id, Action: "mining-calibrate"})
	calibration := response()
	if calibration["error"] != nil {
		t.Fatalf("live calibration failed: %v", calibration["error"])
	}
	service.handle(owner, skillRPC{RequestID: id, Action: "mining-read"})
	result := response()
	// ============================================================================
	// ASSERT
	// ============================================================================
	if result["error"] != nil {
		t.Fatalf("live read failed: %v", result["error"])
	}
	reading, ok := result["result"].(map[string]interface{})
	if !ok {
		t.Fatalf("invalid live reading: %v", result)
	}
	location, _ := reading["location"].(string)
	longitude, _ := reading["longitude"].(string)
	latitude, _ := reading["latitude"].(string)
	if strings.TrimSpace(location) == "" || !validMiningCoordinate(longitude, 1) || !validMiningCoordinate(latitude, 2) {
		t.Fatalf("invalid live reading: %v", reading)
	}
	t.Logf("live radar: %s; %s; %s", location, longitude, latitude)
}

func TestMiningCalibrationRejectsAmbiguityAcrossDisplays(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	fixture, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	w, h := fixture.Bounds().Dx(), fixture.Bounds().Dy()
	first := image.Rect(0, 0, w*2, h)
	second := image.Rect(w*2, 0, w*3, h)
	service := newSkillService()
	service.saveMiningDiagnostic = nil
	service.miningBatchOCR = nil
	service.miningOCR = func(_ context.Context, _ image.Image, i, _, _ int) (string, error) {
		return []string{"Calypso", "LON 72021", "LAT 71120"}[i], nil
	}
	service.miningCalibrationDisplays = allMiningCalibrationDisplays
	service.miningDisplays = func() []image.Rectangle { return []image.Rectangle{first, second} }
	service.miningCapture = func(region image.Rectangle) (image.Image, error) {
		img := image.NewRGBA(image.Rect(0, 0, region.Dx(), region.Dy()))
		draw.Draw(img, image.Rect(0, 0, w, h), fixture, fixture.Bounds().Min, draw.Src)
		if region == first {
			draw.Draw(img, image.Rect(w, 0, 2*w, h), fixture, fixture.Bounds().Min, draw.Src)
		}
		return img, nil
	}
	owner := skillTestPeer()
	defer service.closeOwner(owner)
	// ============================================================================
	// ACT
	// ============================================================================
	service.handle(owner, skillRPC{RequestID: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", Action: "mining-calibrate"})
	result := skillTestResponse(t, owner)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if result["error"] == nil {
		t.Fatalf("ambiguous radar candidates were accepted: %v", result)
	}
}

func TestMiningRadarOnFullResolutionGreenScene(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	fixture, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	canvas := image.NewRGBA(image.Rect(0, 0, 3840, 2160))
	draw.Draw(canvas, canvas.Bounds(), &image.Uniform{C: color.RGBA{R: 20, G: 60, B: 30, A: 255}}, image.Point{}, draw.Src)
	offset := image.Pt(3000, 1200)
	draw.Draw(canvas, fixture.Bounds().Add(offset), fixture, fixture.Bounds().Min, draw.Src)
	// ============================================================================
	// ACT
	// ============================================================================
	regions, err := findMiningRadar(canvas)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || !image.Pt(350, 70).Add(offset).In(regions.Location) || !image.Pt(180, 640).Add(offset).In(regions.Longitude) || !image.Pt(490, 640).Add(offset).In(regions.Latitude) {
		t.Fatalf("radar could not be found in full-resolution scene: %+v, %v", regions, err)
	}
}

func TestMiningReaderRejectsRadarMovedDuringOCR(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	fixture, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	bounds := image.Rect(0, 0, 1000, 800)
	offset := image.Pt(100, 40)
	canvas := func() *image.RGBA {
		img := image.NewRGBA(bounds)
		draw.Draw(img, fixture.Bounds().Add(offset), fixture, fixture.Bounds().Min, draw.Src)
		return img
	}
	regions, err := findMiningRadar(canvas())
	if err != nil {
		t.Fatal(err)
	}
	capture := func(region image.Rectangle) (image.Image, error) {
		img := image.NewRGBA(image.Rect(0, 0, region.Dx(), region.Dy()))
		draw.Draw(img, img.Bounds(), canvas(), region.Min, draw.Src)
		return img, nil
	}
	ocr := func(_ context.Context, _ image.Image, index, _, _ int) (string, error) {
		if index == 0 {
			offset = offset.Add(image.Pt(80, 0))
		}
		return []string{"Calypso", "LON 72021", "LAT 71120"}[index], nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	_, err = readMiningFromCapture(context.Background(), miningCalibration{Regions: regions}, bounds, capture, ocr)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil {
		t.Fatal("the radar moved during OCR and the readings must be rejected")
	}
}

func TestMiningReaderReadsAllTextFromSameFrame(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	fixture, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	bounds := image.Rect(0, 0, 1000, 800)
	offset := image.Pt(100, 40)
	base := image.NewRGBA(bounds)
	draw.Draw(base, fixture.Bounds().Add(offset), fixture, fixture.Bounds().Min, draw.Src)
	regions, err := findMiningRadar(base)
	if err != nil {
		t.Fatal(err)
	}
	frame := uint8(0)
	var observed []uint8
	capture := func(region image.Rectangle) (image.Image, error) {
		frame++
		img := image.NewRGBA(bounds)
		draw.Draw(img, bounds, base, bounds.Min, draw.Src)
		for _, textRegion := range []image.Rectangle{regions.Location, regions.Longitude, regions.Latitude} {
			img.SetRGBA(textRegion.Min.X, textRegion.Min.Y, color.RGBA{R: frame, A: 255})
		}
		crop := image.NewRGBA(image.Rect(0, 0, region.Dx(), region.Dy()))
		draw.Draw(crop, crop.Bounds(), img, region.Min, draw.Src)
		return crop, nil
	}
	ocr := func(_ context.Context, img image.Image, index, _, _ int) (string, error) {
		r, _, _, _ := img.At(img.Bounds().Min.X, img.Bounds().Min.Y).RGBA()
		observed = append(observed, uint8(r/257))
		return []string{"Calypso", "LON 72021", "LAT 71120"}[index], nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	_, err = readMiningFromCapture(context.Background(), miningCalibration{Regions: regions}, bounds, capture, ocr)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	if len(observed) != 3 || observed[0] != observed[1] || observed[1] != observed[2] {
		t.Fatalf("OCR read different screen frames: %v", observed)
	}
}

func TestMiningReadsLongLocationNameWithoutClipping(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if _, err := exec.LookPath(tesseractPath()); err != nil {
		t.Skipf("local OCR unavailable: %v", err)
	}
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	fixture, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	img := image.NewRGBA(fixture.Bounds())
	draw.Draw(img, img.Bounds(), fixture, fixture.Bounds().Min, draw.Src)
	face := basicfont.Face7x13
	location := "Royal Switzerland Base"
	smallWidth := font.MeasureString(face, location).Ceil()
	textWidth := smallWidth * 3
	small := image.NewRGBA(image.Rect(0, 0, smallWidth, 13))
	draw.Draw(small, small.Bounds(), image.Black, image.Point{}, draw.Src)
	text := &font.Drawer{Dst: small, Src: image.White, Face: face, Dot: fixed.P(0, 11)}
	text.DrawString(location)
	draw.Draw(img, image.Rect(0, 38, img.Bounds().Dx(), 102), image.Black, image.Point{}, draw.Src)
	x := (img.Bounds().Dx() - textWidth) / 2
	xdraw.NearestNeighbor.Scale(img, image.Rect(x, 50, x+textWidth, 89), small, small.Bounds(), draw.Src, nil)
	regions, err := findMiningRadar(img)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	reading, err := recognizeMiningText(context.Background(), img.SubImage(regions.Location), 0, (regions.Radar.Min.X+regions.Radar.Max.X)/2-regions.Location.Min.X, regions.Radar.Dx()/8)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || reading != location {
		t.Fatalf("location read as %q instead of %q (text width %d, crop %v, error %v)", reading, location, textWidth, regions.Location, err)
	}
}

func TestMiningLocationRejectsClippedAndAmbiguousLines(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	good := skillOCRLine{text: "Royal Switzerland Base", bounds: skillRect{60, 10, 540, 40}}
	artifact := skillOCRLine{text: "VA", bounds: skillRect{0, 0, 50, 35}}
	clipped := skillOCRLine{text: "Switzerland Base", bounds: skillRect{0, 10, 520, 40}}
	second := skillOCRLine{text: "Another place", bounds: skillRect{200, 45, 410, 60}}
	edgeName := skillOCRLine{text: "Arkadia", bounds: skillRect{100, 10, 160, 40}}
	unrelated := skillOCRLine{text: "Other", bounds: skillRect{280, 10, 340, 40}}
	offCenter := skillOCRLine{text: "Unrelated scene label", bounds: skillRect{40, 10, 290, 40}}
	// ============================================================================
	// ACT
	// ============================================================================
	selected, goodErr := selectMiningLocation([]skillOCRLine{artifact, good}, 600, 300, 75)
	_, clippedErr := selectMiningLocation([]skillOCRLine{clipped}, 600, 300, 75)
	_, ambiguousErr := selectMiningLocation([]skillOCRLine{good, second}, 600, 300, 75)
	edgeResult, edgeErr := selectMiningLocation([]skillOCRLine{edgeName, unrelated}, 600, 130, 40)
	_, offCenterErr := selectMiningLocation([]skillOCRLine{offCenter}, 600, 300, 60)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if goodErr != nil || selected != good.text {
		t.Fatalf("location selection: %q, %v", selected, goodErr)
	}
	if edgeErr != nil || edgeResult != "Arkadia" {
		t.Fatalf("off-center radar location: %q, %v", edgeResult, edgeErr)
	}
	if offCenterErr == nil {
		t.Fatal("a long off-center scene label must not be accepted")
	}
	if clippedErr == nil || ambiguousErr == nil {
		t.Fatal("clipped and ambiguous location readings must be rejected")
	}
}

func TestMiningRejectsLocationClippedBySearchArea(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if _, err := exec.LookPath(tesseractPath()); err != nil {
		t.Skipf("local OCR unavailable: %v", err)
	}
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	fixture, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	img := image.NewRGBA(image.Rect(0, 0, 1100, 800))
	offset := image.Pt(200, 0)
	draw.Draw(img, fixture.Bounds().Add(offset), fixture, fixture.Bounds().Min, draw.Src)
	location := "Royal Atlantis Mining Center Delta Service Place"
	face := basicfont.Face7x13
	smallWidth := font.MeasureString(face, location).Ceil()
	small := image.NewRGBA(image.Rect(0, 0, smallWidth, 13))
	draw.Draw(small, small.Bounds(), image.Black, image.Point{}, draw.Src)
	(&font.Drawer{Dst: small, Src: image.White, Face: face, Dot: fixed.P(0, 11)}).DrawString(location)
	draw.Draw(img, image.Rect(0, 38, img.Bounds().Dx(), 102), image.Black, image.Point{}, draw.Src)
	width := smallWidth * 3
	x := offset.X + (fixture.Bounds().Dx()-width)/2
	xdraw.NearestNeighbor.Scale(img, image.Rect(x, 50, x+width, 89), small, small.Bounds(), draw.Src, nil)
	regions, err := findMiningRadar(img)
	if err != nil {
		t.Fatal(err)
	}
	if width <= regions.Location.Dx() {
		t.Fatal("the test name must exceed the OCR crop")
	}
	// ============================================================================
	// ACT
	// ============================================================================
	reading, err := recognizeMiningText(context.Background(), img.SubImage(regions.Location), 0, (regions.Radar.Min.X+regions.Radar.Max.X)/2-regions.Location.Min.X, regions.Radar.Dx()/8)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil {
		t.Fatalf("clipped location was accepted as %q", reading)
	}
}

func TestMiningDoesNotAcceptLocationMissingWholeWords(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if _, err := exec.LookPath(tesseractPath()); err != nil {
		t.Skipf("local OCR unavailable: %v", err)
	}
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	fixture, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	img := image.NewRGBA(image.Rect(0, 0, 1100, 800))
	offset := image.Pt(200, 0)
	draw.Draw(img, fixture.Bounds().Add(offset), fixture, fixture.Bounds().Min, draw.Src)
	location := "Royal Atlantis Mining Center Delta Place"
	face := basicfont.Face7x13
	smallWidth := font.MeasureString(face, location).Ceil()
	small := image.NewRGBA(image.Rect(0, 0, smallWidth, 13))
	draw.Draw(small, small.Bounds(), image.Black, image.Point{}, draw.Src)
	(&font.Drawer{Dst: small, Src: image.White, Face: face, Dot: fixed.P(0, 11)}).DrawString(location)
	draw.Draw(img, image.Rect(0, 38, img.Bounds().Dx(), 102), image.Black, image.Point{}, draw.Src)
	width := smallWidth * 3
	x := offset.X + 348 - width/2
	xdraw.NearestNeighbor.Scale(img, image.Rect(x, 50, x+width, 89), small, small.Bounds(), draw.Src, nil)
	regions, err := findMiningRadar(img)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	reading, err := recognizeMiningText(context.Background(), img.SubImage(regions.Location), 0, (regions.Radar.Min.X+regions.Radar.Max.X)/2-regions.Location.Min.X, regions.Radar.Dx()/8)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || reading != location {
		t.Fatalf("failed to read complete location %q instead of %q (crop %v, error %v)", reading, location, regions.Location, err)
	}
}

func TestMiningReaderKeepsRadarCenterWhenLocationCropHitsScreenEdge(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	fixture, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	bounds := image.Rect(0, 0, 600, 800)
	canvas := image.NewRGBA(bounds)
	draw.Draw(canvas, fixture.Bounds().Add(image.Pt(-100, 40)), fixture, fixture.Bounds().Min, draw.Src)
	regions, err := findMiningRadar(canvas)
	if err != nil {
		t.Fatal(err)
	}
	capture := func(region image.Rectangle) (image.Image, error) {
		img := image.NewRGBA(image.Rect(0, 0, region.Dx(), region.Dy()))
		draw.Draw(img, img.Bounds(), canvas, region.Min, draw.Src)
		return img, nil
	}
	var center, tolerance int
	ocr := func(_ context.Context, _ image.Image, index, foundCenter, foundTolerance int) (string, error) {
		if index == 0 {
			center, tolerance = foundCenter, foundTolerance
		}
		return []string{"Calypso", "LON 72021", "LAT 71120"}[index], nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	_, err = readMiningFromCapture(context.Background(), miningCalibration{Regions: regions}, bounds, capture, ocr)
	// ============================================================================
	// ASSERT
	// ============================================================================
	wantCenter := (regions.Radar.Min.X+regions.Radar.Max.X)/2 - regions.Location.Min.X
	if err != nil || center != wantCenter || tolerance != regions.Radar.Dx()/8 || center == regions.Location.Dx()/2 {
		t.Fatalf("incorrect radar anchor near screen edge: center=%d want=%d tolerance=%d crop=%v error=%v", center, wantCenter, tolerance, regions.Location, err)
	}
}

func TestMiningReaderRejectsTruncatedFrameBeforeOCR(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	fixture, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	bounds := image.Rect(0, 0, 1000, 800)
	canvas := image.NewRGBA(bounds)
	draw.Draw(canvas, fixture.Bounds().Add(image.Pt(100, 40)), fixture, fixture.Bounds().Min, draw.Src)
	regions, err := findMiningRadar(canvas)
	if err != nil {
		t.Fatal(err)
	}
	capture := func(region image.Rectangle) (image.Image, error) {
		// The radar remains visible, but the image is truncated before the coordinates.
		img := image.NewRGBA(image.Rect(0, 0, region.Dx(), region.Dy()-40))
		draw.Draw(img, img.Bounds(), canvas, region.Min, draw.Src)
		return img, nil
	}
	ocrCalls := 0
	ocr := func(_ context.Context, _ image.Image, index, _, _ int) (string, error) {
		ocrCalls++
		return []string{"Calypso", "LON 72021", "LAT 71120"}[index], nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	_, err = readMiningFromCapture(context.Background(), miningCalibration{Regions: regions}, bounds, capture, ocr)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || ocrCalls != 0 {
		t.Fatalf("truncated frame accepted: error=%v OCR calls=%d", err, ocrCalls)
	}
}

func TestMiningReaderRejectsTruncatedVerificationFrame(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	fixture, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	bounds := image.Rect(0, 0, 1000, 800)
	canvas := image.NewRGBA(bounds)
	draw.Draw(canvas, fixture.Bounds().Add(image.Pt(100, 40)), fixture, fixture.Bounds().Min, draw.Src)
	regions, err := findMiningRadar(canvas)
	if err != nil {
		t.Fatal(err)
	}
	captures, ocrCalls := 0, 0
	capture := func(region image.Rectangle) (image.Image, error) {
		captures++
		width := region.Dx()
		if captures == 2 {
			width--
		}
		img := image.NewRGBA(image.Rect(0, 0, width, region.Dy()))
		draw.Draw(img, img.Bounds(), canvas, region.Min, draw.Src)
		return img, nil
	}
	ocr := func(_ context.Context, _ image.Image, index, _, _ int) (string, error) {
		ocrCalls++
		return []string{"Calypso", "LON 72021", "LAT 71120"}[index], nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	_, err = readMiningFromCapture(context.Background(), miningCalibration{Regions: regions}, bounds, capture, ocr)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || captures != 2 || ocrCalls != 3 {
		t.Fatalf("truncated verification accepted: error=%v captures=%d OCR=%d", err, captures, ocrCalls)
	}
}

func TestMiningOCRReadsChangingCoordinateValues(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if _, err := exec.LookPath(tesseractPath()); err != nil {
		t.Skipf("local OCR unavailable: %v", err)
	}
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	fixture, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	regions, err := findMiningRadar(fixture)
	if err != nil {
		t.Fatal(err)
	}
	for _, values := range [][]string{{"LON 12021720", "LAT 27010271"}, {"LON 7", "LAT 102"}} {
		t.Run(strings.Join(values, " / "), func(t *testing.T) {
			img := image.NewRGBA(fixture.Bounds())
			draw.Draw(img, img.Bounds(), fixture, fixture.Bounds().Min, draw.Src)
			glyphs := map[rune]image.Rectangle{
				'0': image.Rect(219, 620, 233, 665),
				'1': image.Rect(258, 620, 271, 665),
				'2': image.Rect(200, 620, 214, 665),
				'7': image.Rect(179, 620, 194, 665),
			}
			for index, region := range []image.Rectangle{regions.Longitude, regions.Latitude} {
				left := []int{177, 480}[index]
				draw.Draw(img, image.Rect(left, region.Min.Y, region.Max.X, region.Max.Y), image.Black, image.Point{}, draw.Src)
				for position, digit := range strings.Fields(values[index])[1] {
					glyph := glyphs[digit]
					x := left + 2 + position*19
					target := image.Rect(x, glyph.Min.Y, x+glyph.Dx(), glyph.Max.Y)
					draw.Draw(img, target, fixture, glyph.Min, draw.Src)
				}
			}
			// ========================================================================
			// ACT
			// ========================================================================
			var actual []string
			for index, region := range []image.Rectangle{regions.Longitude, regions.Latitude} {
				text, err := recognizeMiningText(context.Background(), img.SubImage(region), index+1, 0, 0)
				if err != nil && values[index] == "LON 7" {
					actual = append(actual, "unclear")
					continue
				}
				if err != nil {
					t.Fatal(err)
				}
				actual = append(actual, text)
			}
			// ========================================================================
			// ASSERT
			// ========================================================================
			want := append([]string(nil), values...)
			if want[0] == "LON 7" && actual[0] == "unclear" {
				want[0] = "unclear"
			}
			if !reflect.DeepEqual(actual, want) {
				t.Fatalf("got %q, want %q", actual, want)
			}
		})
	}
}

func TestMiningCoordinateRejectsConflictingValidOCR(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	const raw, contrast = "LON 9", "LON 7"
	// ============================================================================
	// ACT
	// ============================================================================
	_, conflict := reconcileMiningCoordinate(raw, contrast, 1)
	agreed, agreementErr := reconcileMiningCoordinate("lon  007", "LON 007", 1)
	fallback, fallbackErr := reconcileMiningCoordinate("unclear", "LAT 102", 2)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if conflict == nil {
		t.Fatal("conflicting valid coordinates must be rejected")
	}
	if agreementErr != nil || agreed != "LON 007" {
		t.Fatalf("agreement: %q %v", agreed, agreementErr)
	}
	if fallbackErr != nil || fallback != "LAT 102" {
		t.Fatalf("fallback: %q %v", fallback, fallbackErr)
	}
}

func TestMiningCalibrationRejectsIncompleteDisplayCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	fixture, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	service := newSkillService()
	service.saveMiningDiagnostic = nil
	service.miningBatchOCR = nil
	service.miningCalibrationDisplays = allMiningCalibrationDisplays
	service.miningDisplays = func() []image.Rectangle { return []image.Rectangle{image.Rect(0, 0, 1400, 900)} }
	service.miningCapture = func(_ image.Rectangle) (image.Image, error) {
		// This smaller image contains an intact radar but omits part of the display.
		img := image.NewRGBA(image.Rect(0, 0, 1000, 800))
		draw.Draw(img, fixture.Bounds().Add(image.Pt(100, 40)), fixture, fixture.Bounds().Min, draw.Src)
		return img, nil
	}
	owner := skillTestPeer()
	defer service.closeOwner(owner)
	// ============================================================================
	// ACT
	// ============================================================================
	service.handle(owner, skillRPC{RequestID: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", Action: "mining-calibrate"})
	result := skillTestResponse(t, owner)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if result["error"] == nil || len(service.mining) != 0 {
		t.Fatalf("incomplete display accepted: %v", result)
	}
}

func TestMiningCalibrationRejectsEmptyDisplayCapture(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	service := newSkillService()
	service.saveMiningDiagnostic = nil
	service.miningBatchOCR = nil
	service.miningCalibrationDisplays = allMiningCalibrationDisplays
	service.miningDisplays = func() []image.Rectangle { return []image.Rectangle{image.Rect(0, 0, 1400, 900)} }
	service.miningCapture = func(image.Rectangle) (image.Image, error) { return nil, nil }
	owner := skillTestPeer()
	defer service.closeOwner(owner)
	// ============================================================================
	// ACT
	// ============================================================================
	service.handle(owner, skillRPC{RequestID: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", Action: "mining-calibrate"})
	result := skillTestResponse(t, owner)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if result["error"] == nil || len(service.mining) != 0 {
		t.Fatalf("empty display accepted: %v", result)
	}
}

func TestMiningDoesNotAcceptPartialMultiwordLocation(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if _, err := exec.LookPath(tesseractPath()); err != nil {
		t.Skipf("local OCR unavailable: %v", err)
	}
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	fixture, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	img := image.NewRGBA(fixture.Bounds())
	draw.Draw(img, img.Bounds(), fixture, fixture.Bounds().Min, draw.Src)
	location := "Royal Outpost   A"
	face := basicfont.Face7x13
	smallWidth := font.MeasureString(face, location).Ceil()
	small := image.NewRGBA(image.Rect(0, 0, smallWidth, 13))
	draw.Draw(small, small.Bounds(), image.Black, image.Point{}, draw.Src)
	(&font.Drawer{Dst: small, Src: image.White, Face: face, Dot: fixed.P(0, 11)}).DrawString(location)
	draw.Draw(img, image.Rect(0, 38, img.Bounds().Dx(), 102), image.Black, image.Point{}, draw.Src)
	width := smallWidth * 3
	x := (img.Bounds().Dx() - width) / 2
	xdraw.NearestNeighbor.Scale(img, image.Rect(x, 50, x+width, 89), small, small.Bounds(), draw.Src, nil)
	regions, err := findMiningRadar(img)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	reading, err := recognizeMiningText(context.Background(), img.SubImage(regions.Location), 0, (regions.Radar.Min.X+regions.Radar.Max.X)/2-regions.Location.Min.X, regions.Radar.Dx()/8)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || strings.Join(strings.Fields(reading), " ") != "Royal Outpost A" {
		t.Fatalf("incomplete fragmented location %q: %v", reading, err)
	}
}

func TestMiningLocationCombinesAlignedOCRFragments(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	fragments := []skillOCRLine{
		{text: "A", bounds: skillRect{484, 18, 502, 45}},
		{text: "Royal Outpost", bounds: skillRect{148, 18, 418, 51}},
		{text: "VA", bounds: skillRect{10, 0, 48, 40}},
	}
	// ============================================================================
	// ACT
	// ============================================================================
	reading, err := selectMiningLocation(fragments, 655, 348, 60)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || reading != "Royal Outpost A" {
		t.Fatalf("fragmented location %q: %v", reading, err)
	}
}

func TestMiningDiagnosticsSaveAndReplaceCaptures(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	dir := t.TempDir()
	t.Setenv("ENTROPIA_FLOW_DIAGNOSTICS_DIR", dir)
	img := image.NewRGBA(image.Rect(0, 0, 30, 30))
	regions := miningRegions{Radar: image.Rect(5, 5, 25, 25), Location: image.Rect(8, 1, 22, 4)}
	report := miningDiagnostic{Action: "calibration", Stage: "complete", Regions: &regions, Captures: []miningDiagnosticCapture{{Name: "display-0", Bounds: image.Rect(0, 0, 30, 30), image: img}}}
	// ============================================================================
	// ACT
	// ============================================================================
	path, err := saveMiningDiagnostic(dir, report)
	if err != nil {
		t.Fatal(err)
	}
	for _, name := range []string{"capture-0.png", "annotated-0.png", "diagnostic.json"} {
		if _, err := os.Stat(filepath.Join(path, name)); err != nil {
			t.Fatalf("missing %s: %v", name, err)
		}
	}
	report = miningDiagnostic{Action: "calibration", Stage: "detecting radar", Error: "radar detection is missing"}
	_, err = saveMiningDiagnostic(dir, report)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	if _, err := os.Stat(filepath.Join(path, "capture-0.png")); !os.IsNotExist(err) {
		t.Fatal("old capture was not removed")
	}
	data, err := os.ReadFile(filepath.Join(path, "diagnostic.json"))
	if err != nil {
		t.Fatal(err)
	}
	var saved miningDiagnostic
	if err := json.Unmarshal(data, &saved); err != nil || saved.Error != report.Error || saved.Stage != report.Stage {
		t.Fatalf("unexpected diagnostic: %s (%v)", data, err)
	}
	if _, err := saveMiningDiagnostic(dir, miningDiagnostic{Action: "calibration", Stage: "complete"}); err != nil {
		t.Fatal(err)
	}
	data, err = os.ReadFile(filepath.Join(path+"-failure", "diagnostic.json"))
	if err != nil || json.Unmarshal(data, &saved) != nil || saved.Error != report.Error {
		t.Fatalf("latest failure was not retained: %s (%v)", data, err)
	}
}

func TestMiningReadDiagnosticRecordsFailedOCR(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	regions, err := findMiningRadar(img)
	if err != nil {
		t.Fatal(err)
	}
	report := &miningDiagnostic{Action: "read"}
	ctx := context.WithValue(context.Background(), miningDiagnosticKey{}, report)
	capture := func(r image.Rectangle) (image.Image, error) {
		out := image.NewRGBA(image.Rect(0, 0, r.Dx(), r.Dy()))
		draw.Draw(out, out.Bounds(), img, r.Min, draw.Src)
		return out, nil
	}
	ocr := func(_ context.Context, _ image.Image, index, _, _ int) (string, error) {
		if index == 1 {
			return "", errors.New("coordinate unclear")
		}
		return "Calypso", nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	_, err = readMiningFromCapture(ctx, miningCalibration{Regions: regions}, img.Bounds(), capture, ocr)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || report.Stage != "reading longitude" || report.Values["location"] != "Calypso" || len(report.Captures) != 1 || report.Captures[0].Name != "radar-frame" {
		t.Fatalf("unexpected failure report: %+v (%v)", report, err)
	}
}

func TestMiningSingleOCRCombinesThreeCrops(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	crops := []image.Image{image.NewRGBA(image.Rect(0, 0, 400, 40)), image.NewRGBA(image.Rect(0, 0, 200, 40)), image.NewRGBA(image.Rect(0, 0, 200, 40))}
	report := &miningDiagnostic{OCR: map[string]string{"finderHeaderRapidOCR": "finder output"}}
	calls := 0
	ocr := func(_ context.Context, _ image.Image) ([]skillOCRLine, string, error) {
		calls++
		return []skillOCRLine{
			{text: "Calypso", bounds: skillRect{344, 35, 504, 75}},
			{text: "LON72021", bounds: skillRect{44, 140, 264, 180}},
			{text: "LAT71120", bounds: skillRect{44, 244, 264, 284}},
		}, "output", nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	values, err := recognizeMiningRegions(context.WithValue(context.Background(), miningDiagnosticKey{}, report), crops, 200, 50, ocr)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || calls != 1 || !reflect.DeepEqual(values, []string{"Calypso", "LON 72021", "LAT 71120"}) {
		t.Fatalf("readings %v, OCR calls %d, error %v", values, calls, err)
	}
	if report.OCR["finderHeaderRapidOCR"] != "finder output" || report.OCR["rapidOCR"] != "output" {
		t.Fatalf("diagnostics lost OCR output: %v", report.OCR)
	}
}

func TestMiningCalibrationTimingHistoryRetainsLastFive(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	dir := t.TempDir()
	t.Setenv("ENTROPIA_FLOW_DIAGNOSTICS_DIR", dir)
	start := time.Date(2026, 11, 14, 12, 0, 0, 0, time.UTC)
	// ============================================================================
	// ACT
	// ============================================================================
	for i := 0; i < 7; i++ {
		report := miningDiagnostic{Action: "calibration", Time: start.Add(time.Duration(i) * time.Second), ElapsedMs: float64(i) + 0.5, Stage: "complete"}
		if i == 5 {
			report.Error = "radar detection is missing"
		}
		if _, err := saveMiningDiagnostic(dir, report); err != nil {
			t.Fatal(err)
		}
	}
	if _, err := saveMiningDiagnostic(dir, miningDiagnostic{Action: "read", Time: start.Add(20 * time.Second), ElapsedMs: 999}); err != nil {
		t.Fatal(err)
	}
	data, err := os.ReadFile(filepath.Join(dir, "mining-calibration", "timings.json"))
	if err != nil {
		t.Fatal(err)
	}
	var history []miningCalibrationTiming
	if err := json.Unmarshal(data, &history); err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ASSERT
	// ============================================================================
	if len(history) != 5 || !history[0].Time.Equal(start.Add(2*time.Second)) || history[4].ElapsedMs != 6.5 || history[3].Outcome != "failure" || history[4].Outcome != "success" {
		t.Fatalf("unexpected history: %+v", history)
	}
}

func TestMiningCalibrationReportsElapsedTimeOnFailure(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	service := newSkillService()
	service.miningCalibrationDisplays = allMiningCalibrationDisplays
	service.miningDisplays = func() []image.Rectangle { return []image.Rectangle{image.Rect(0, 0, 120, 120)} }
	service.miningCapture = func(r image.Rectangle) (image.Image, error) { return image.NewRGBA(r), nil }
	reports := make(chan miningDiagnostic, 1)
	service.saveMiningDiagnostic = func(report miningDiagnostic) { reports <- report }
	owner := skillTestPeer()
	defer service.closeOwner(owner)
	// ============================================================================
	// ACT
	// ============================================================================
	service.handle(owner, skillRPC{RequestID: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", Action: "mining-calibrate"})
	response := skillTestResponse(t, owner)
	var report miningDiagnostic
	select {
	case report = <-reports:
	case <-time.After(2 * time.Second):
		t.Fatal("missing calibration diagnostic")
	}
	// ============================================================================
	// ASSERT
	// ============================================================================
	if response["error"] == nil || report.Error == "" || report.Time.IsZero() || report.ElapsedMs < 0 {
		t.Fatalf("unexpected calibration response or timing: %v %+v", response, report)
	}
}

func TestMiningCoordinatesAllowJoinedLabels(t *testing.T) {
	// ARRANGE
	cases := []struct {
		input, expected string
		index           int
	}{{"LON37440", "LON 37440", 1}, {"lat 23967", "LAT 23967", 2}}
	// ACT / ASSERT
	for _, c := range cases {
		got, err := reconcileMiningCoordinate(c.input, "", c.index)
		if err != nil || got != c.expected {
			t.Fatalf("%q: got %q, %v", c.input, got, err)
		}
	}
}

func TestMiningAmbiguousCandidatesAreRecorded(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	b := img.Bounds()
	duplicate := image.NewRGBA(image.Rect(0, 0, b.Dx()*2, b.Dy()))
	draw.Draw(duplicate, image.Rect(0, 0, b.Dx(), b.Dy()), img, b.Min, draw.Src)
	draw.Draw(duplicate, image.Rect(b.Dx(), 0, b.Dx()*2, b.Dy()), img, b.Min, draw.Src)
	report := &miningDiagnostic{Action: "calibration"}
	ctx := context.WithValue(context.Background(), miningDiagnosticKey{}, report)
	// ============================================================================
	// ACT
	// ============================================================================
	_, err = findMiningRadarInterior(ctx, duplicate)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !errors.Is(err, errMiningRadarAmbiguous) || len(report.Candidates) != 2 || report.Candidates[0].Pixels == 0 {
		t.Fatalf("err=%v candidates=%+v", err, report.Candidates)
	}
}

func TestMiningArisRadarFullBoundary(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	file, err := os.Open("testdata/mining-aris-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer file.Close()
	img, err := png.Decode(file)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	regions, err := findMiningRadar(img)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	if regions.Radar.Min.X > 125 || regions.Radar.Max.X < 325 || regions.Radar.Min.Y > 75 || regions.Radar.Max.Y < 270 {
		t.Fatalf("partial radar: %+v", regions.Radar)
	}
	if !image.Pt(230, 34).In(regions.Location) || !image.Pt(165, 318).In(regions.Longitude) || !image.Pt(300, 318).In(regions.Latitude) {
		t.Fatalf("text crops do not cover ARIS and coordinates: %+v", regions)
	}
}

func TestMiningArisCandidateText(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if _, err := exec.LookPath(tesseractPath()); err != nil {
		t.Skipf("local OCR unavailable: %v", err)
	}
	f, err := os.Open("testdata/mining-aris-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	regions, err := findMiningRadar(img)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	err = validateMiningCandidate(context.Background(), img, regions, nil, recognizeMiningText)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatalf("ARIS text did not validate: %v; regions=%+v", err, regions)
	}
}

func TestMiningCalibrationSelectsCandidateWithValidText(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	fixture, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	w, h := fixture.Bounds().Dx(), fixture.Bounds().Dy()
	bounds := image.Rect(0, 0, w*2, h)
	svc := newSkillService()
	svc.saveMiningDiagnostic = nil
	svc.miningBatchOCR = nil
	svc.miningCalibrationDisplays = allMiningCalibrationDisplays
	svc.miningDisplays = func() []image.Rectangle { return []image.Rectangle{bounds} }
	svc.miningCapture = func(_ image.Rectangle) (image.Image, error) {
		img := image.NewRGBA(bounds)
		draw.Draw(img, image.Rect(0, 0, w, h), fixture, fixture.Bounds().Min, draw.Src)
		draw.Draw(img, image.Rect(w, 0, 2*w, h), fixture, fixture.Bounds().Min, draw.Src)
		return img, nil
	}
	candidates := 0
	svc.miningOCR = func(_ context.Context, _ image.Image, i, _, _ int) (string, error) {
		if i == 0 {
			candidates++
			if candidates == 1 {
				return "", fmt.Errorf("no location")
			}
		}
		return []string{"Calypso", "LON 72021", "LAT 71120"}[i], nil
	}
	owner := skillTestPeer()
	defer svc.closeOwner(owner)
	// ============================================================================
	// ACT
	// ============================================================================
	svc.handle(owner, skillRPC{RequestID: "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa", Action: "mining-calibrate"})
	result := skillTestResponse(t, owner)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if result["error"] != nil || candidates != 2 {
		t.Fatalf("candidate validation failed: %v, candidates %d", result, candidates)
	}
}

func TestMiningArisCaptureReadsAfterCalibration(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if _, err := exec.LookPath(tesseractPath()); err != nil {
		t.Skipf("local OCR unavailable: %v", err)
	}
	f, err := os.Open("testdata/mining-aris-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	regions, err := findMiningRadar(img)
	if err != nil {
		t.Fatal(err)
	}
	capture := func(r image.Rectangle) (image.Image, error) {
		dst := image.NewRGBA(image.Rect(0, 0, r.Dx(), r.Dy()))
		draw.Draw(dst, dst.Bounds(), img, r.Min, draw.Src)
		return dst, nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	values, err := readMiningFromCapture(context.Background(), miningCalibration{Regions: regions}, img.Bounds(), capture, recognizeMiningText)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || strings.Trim(values["location"], " .") != "ARIS" || values["longitude"] != "LON 36044" || values["latitude"] != "LAT 19715" {
		t.Fatalf("readings %v, error %v", values, err)
	}
}

func TestMiningCalibrationLocatesNumberOnlyCrops(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-aris-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	regions, err := findMiningRadar(img)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	longitude, errLon := miningCoordinateDigits(img, regions.Longitude, "LON 36044")
	latitude, errLat := miningCoordinateDigits(img, regions.Latitude, "LAT 19715")
	// ============================================================================
	// ASSERT
	// ============================================================================
	if errLon != nil || errLat != nil {
		t.Fatalf("digits: %v %v", errLon, errLat)
	}
	if longitude.Min.X < regions.Longitude.Min.X+59 || longitude.Min.X > regions.Longitude.Min.X+66 || latitude.Min.X < regions.Latitude.Min.X+62 || latitude.Min.X > regions.Latitude.Min.X+68 {
		t.Fatalf("label not excluded or digit clipped: %v %v", longitude, latitude)
	}
}

func TestMiningReadingUsesThreeSeparateNumberOnlyOCRCalls(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	crops := []image.Image{image.NewRGBA(image.Rect(0, 0, 400, 40)), image.NewRGBA(image.Rect(0, 0, 100, 40)), image.NewRGBA(image.Rect(0, 0, 110, 40))}
	var widths []int
	ocr := func(_ context.Context, img image.Image) ([]skillOCRLine, string, error) {
		widths = append(widths, img.Bounds().Dx())
		switch len(widths) {
		case 1:
			return []skillOCRLine{{text: "ARIS", bounds: skillRect{364, 34, 484, 74}}}, "location", nil
		case 2:
			return []skillOCRLine{{text: "36044", bounds: skillRect{30, 34, 140, 74}}}, "lon", nil
		default:
			return []skillOCRLine{{text: "19715", bounds: skillRect{30, 34, 140, 74}}}, "lat", nil
		}
	}
	// ============================================================================
	// ACT
	// ============================================================================
	values, err := recognizeMiningReading(context.Background(), crops, 200, 50, ocr)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || !reflect.DeepEqual(values, []string{"ARIS", "LON 36044", "LAT 19715"}) || !reflect.DeepEqual(widths, []int{848, 248, 268}) {
		t.Fatalf("values=%v widths=%v err=%v", values, widths, err)
	}
}

func TestMiningArisCalibratedNumberOnlyReading(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if _, err := exec.LookPath(tesseractPath()); err != nil {
		t.Skipf("local OCR unavailable: %v", err)
	}
	f, err := os.Open("testdata/mining-aris-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	regions, err := findMiningRadar(img)
	if err != nil {
		t.Fatal(err)
	}
	calibrated, err := calibrateMiningCandidate(context.Background(), img, regions, nil, recognizeMiningText)
	if err != nil {
		t.Fatal(err)
	}
	capture := func(r image.Rectangle) (image.Image, error) {
		dst := image.NewRGBA(image.Rect(0, 0, r.Dx(), r.Dy()))
		draw.Draw(dst, dst.Bounds(), img, r.Min, draw.Src)
		return dst, nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	values, err := readMiningFromCapture(context.Background(), miningCalibration{Regions: calibrated}, img.Bounds(), capture, recognizeMiningText)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || strings.Trim(values["location"], " .") != "ARIS" || values["longitude"] != "LON 36044" || values["latitude"] != "LAT 19715" {
		t.Fatalf("readings=%v err=%v", values, err)
	}
}

func TestMiningCalibratedReadingRunsThreeOCRCalls(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-aris-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	regions, err := findMiningRadar(img)
	if err != nil {
		t.Fatal(err)
	}
	mockCalibration := func(_ context.Context, _ image.Image, i, _, _ int) (string, error) {
		return []string{"ARIS", "LON 36044", "LAT 19715"}[i], nil
	}
	regions, err = calibrateMiningCandidate(context.Background(), img, regions, nil, mockCalibration)
	if err != nil {
		t.Fatal(err)
	}
	capture := func(r image.Rectangle) (image.Image, error) {
		dst := image.NewRGBA(image.Rect(0, 0, r.Dx(), r.Dy()))
		draw.Draw(dst, dst.Bounds(), img, r.Min, draw.Src)
		return dst, nil
	}
	calls := 0
	var widths []int
	ocr := miningSingleOCR(func(_ context.Context, image image.Image) ([]skillOCRLine, string, error) {
		calls++
		widths = append(widths, image.Bounds().Dx())
		if calls == 1 {
			center := (regions.Radar.Min.X+regions.Radar.Max.X)/2 - regions.Location.Min.X
			x := 24 + center*2
			return []skillOCRLine{{text: "ARIS", bounds: skillRect{x - 40, 30, x + 40, 60}}}, "location", nil
		}
		text := "36044"
		if calls == 3 {
			text = "19715"
		}
		return []skillOCRLine{{text: text, bounds: skillRect{30, 30, 100, 60}}}, text, nil
	})
	ctx := context.WithValue(context.Background(), miningSingleOCRKey{}, ocr)
	// ============================================================================
	// ACT
	// ============================================================================
	values, err := readMiningFromCapture(ctx, miningCalibration{Regions: regions}, img.Bounds(), capture, recognizeMiningText)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || calls != 3 || values["longitude"] != "LON 36044" || values["latitude"] != "LAT 19715" || widths[1] >= regions.Longitude.Dx()*2+48 || widths[2] >= regions.Latitude.Dx()*2+48 {
		t.Fatalf("calls=%d widths=%v values=%v err=%v", calls, widths, values, err)
	}
}

func TestMiningCalypsoCalibratedNumberOnlyReading(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if _, err := exec.LookPath(tesseractPath()); err != nil {
		t.Skipf("local OCR unavailable: %v", err)
	}
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	regions, err := findMiningRadar(img)
	if err != nil {
		t.Fatal(err)
	}
	calibrated, err := calibrateMiningCandidate(context.Background(), img, regions, nil, recognizeMiningText)
	if err != nil {
		t.Fatal(err)
	}
	capture := func(r image.Rectangle) (image.Image, error) {
		dst := image.NewRGBA(image.Rect(0, 0, r.Dx(), r.Dy()))
		draw.Draw(dst, dst.Bounds(), img, r.Min, draw.Src)
		return dst, nil
	}
	// ============================================================================
	// ACT
	// ============================================================================
	values, err := readMiningFromCapture(context.Background(), miningCalibration{Regions: calibrated}, img.Bounds(), capture, recognizeMiningText)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || strings.Trim(values["location"], " .") != "Calypso" || values["longitude"] != "LON 72021" || values["latitude"] != "LAT 71120" {
		t.Fatalf("readings=%v err=%v", values, err)
	}
}

func TestMiningCalibrationRejectsTruncatedNumberOnlyOCR(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-aris-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	regions, err := findMiningRadar(img)
	if err != nil {
		t.Fatal(err)
	}
	center := (regions.Radar.Min.X+regions.Radar.Max.X)/2 - regions.Location.Min.X
	y1 := 24 + regions.Location.Dy()*2 + 24
	y2 := y1 + regions.Longitude.Dy()*2 + 24
	calls := 0
	ocr := miningSingleOCR(func(_ context.Context, _ image.Image) ([]skillOCRLine, string, error) {
		calls++
		x := 24 + center*2
		if calls == 1 {
			return []skillOCRLine{{text: "ARIS", bounds: skillRect{x - 35, 30, x + 35, 60}}, {text: "LON36044", bounds: skillRect{40, y1 + 6, 200, y1 + 30}}, {text: "LAT19715", bounds: skillRect{40, y2 + 6, 200, y2 + 30}}}, "", nil
		}
		if calls == 2 {
			return []skillOCRLine{{text: "ARIS", bounds: skillRect{x - 35, 30, x + 35, 60}}}, "", nil
		}
		text := "6044"
		if calls == 4 {
			text = "19715"
		}
		return []skillOCRLine{{text: text, bounds: skillRect{30, 30, 100, 60}}}, "", nil
	})
	// ============================================================================
	// ACT
	// ============================================================================
	_, err = calibrateMiningCandidate(context.Background(), img, regions, ocr, nil)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err == nil || calls < 4 {
		t.Fatalf("expected mismatched number crop to be rejected, calls=%d err=%v", calls, err)
	}
}

func TestMiningRapidOCRSavedRadar(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if os.Getenv("ENTROPIA_MINING_RAPID_TEST") != "1" {
		t.Skip("local RapidOCR integration not requested")
	}
	f, err := os.Open("testdata/mining-aris-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	regions, err := findMiningRadar(img)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	regions, err = calibrateMiningCandidate(context.Background(), img, regions, runRapidSkillOCR, nil)
	if err != nil {
		t.Fatalf("RapidOCR calibration: %v", err)
	}
	capture := func(r image.Rectangle) (image.Image, error) {
		dst := image.NewRGBA(image.Rect(0, 0, r.Dx(), r.Dy()))
		draw.Draw(dst, dst.Bounds(), img, r.Min, draw.Src)
		return dst, nil
	}
	ctx := context.WithValue(context.Background(), miningSingleOCRKey{}, miningSingleOCR(runRapidSkillOCR))
	values, err := readMiningFromCapture(ctx, miningCalibration{Regions: regions}, img.Bounds(), capture, nil)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || strings.Trim(values["location"], " .") != "ARIS" || values["longitude"] != "LON 36044" || values["latitude"] != "LAT 19715" {
		t.Fatalf("values=%v err=%v", values, err)
	}
}

func TestMiningRapidOCRCurrentRadar(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if os.Getenv("ENTROPIA_MINING_RAPID_TEST") != "1" {
		t.Skip("local RapidOCR integration not requested")
	}
	f, err := os.Open("testdata/mining-current-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	regions, err := findMiningRadar(img)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	regions, err = calibrateMiningCandidate(context.Background(), img, regions, runRapidSkillOCR, nil)
	if err != nil {
		t.Fatalf("RapidOCR calibration: %v", err)
	}
	capture := func(r image.Rectangle) (image.Image, error) {
		dst := image.NewRGBA(image.Rect(0, 0, r.Dx(), r.Dy()))
		draw.Draw(dst, dst.Bounds(), img, r.Min, draw.Src)
		return dst, nil
	}
	ctx := context.WithValue(context.Background(), miningSingleOCRKey{}, miningSingleOCR(runRapidSkillOCR))
	values, err := readMiningFromCapture(ctx, miningCalibration{Regions: regions}, img.Bounds(), capture, nil)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || strings.Trim(values["location"], " .") != "ARIS" || values["longitude"] != "LON 38912" || values["latitude"] != "LAT 22880" {
		t.Fatalf("values=%v err=%v", values, err)
	}
}

func TestMiningRapidOCRChangingRadar(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if os.Getenv("ENTROPIA_MINING_RAPID_TEST") != "1" {
		t.Skip("local RapidOCR integration not requested")
	}
	f, err := os.Open("testdata/mining-current-radar-changing.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	regions, err := findMiningRadar(img)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	regions, err = calibrateMiningCandidate(context.Background(), img, regions, runRapidSkillOCR, nil)
	if err != nil {
		t.Fatalf("RapidOCR calibration: %v", err)
	}
	capture := func(r image.Rectangle) (image.Image, error) {
		dst := image.NewRGBA(image.Rect(0, 0, r.Dx(), r.Dy()))
		draw.Draw(dst, dst.Bounds(), img, r.Min, draw.Src)
		return dst, nil
	}
	ctx := context.WithValue(context.Background(), miningSingleOCRKey{}, miningSingleOCR(runRapidSkillOCR))
	values, err := readMiningFromCapture(ctx, miningCalibration{Regions: regions}, img.Bounds(), capture, nil)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || strings.Trim(values["location"], " .") != "ARIS" || values["longitude"] != "LON 35276" || values["latitude"] != "LAT 20263" {
		t.Fatalf("values=%v err=%v", values, err)
	}
}

func TestMiningRapidOCRLiveRadar(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	if os.Getenv("ENTROPIA_MINING_RAPID_TEST") != "1" {
		t.Skip("local RapidOCR integration not requested")
	}
	f, err := os.Open("testdata/mining-current-radar-live.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	img, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	regions, err := findMiningRadar(img)
	if err != nil {
		t.Fatal(err)
	}
	// ============================================================================
	// ACT
	// ============================================================================
	regions, err = calibrateMiningCandidate(context.Background(), img, regions, runRapidSkillOCR, nil)
	if err != nil {
		t.Fatalf("RapidOCR calibration: %v", err)
	}
	capture := func(r image.Rectangle) (image.Image, error) {
		dst := image.NewRGBA(image.Rect(0, 0, r.Dx(), r.Dy()))
		draw.Draw(dst, dst.Bounds(), img, r.Min, draw.Src)
		return dst, nil
	}
	ctx := context.WithValue(context.Background(), miningSingleOCRKey{}, miningSingleOCR(runRapidSkillOCR))
	values, err := readMiningFromCapture(ctx, miningCalibration{Regions: regions}, img.Bounds(), capture, nil)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || strings.Trim(values["location"], " .") != "ARIS" || values["longitude"] != "LON 36044" || values["latitude"] != "LAT 19719" {
		t.Fatalf("values=%v err=%v", values, err)
	}
}

func TestMiningLocationCacheSkipsOnlyUnchangedNameOCR(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	location := image.NewRGBA(image.Rect(0, 0, 400, 40))
	draw.Draw(location, image.Rect(180, 10, 220, 25), image.White, image.Point{}, draw.Src)
	crops := []image.Image{location, image.NewRGBA(image.Rect(0, 0, 100, 40)), image.NewRGBA(image.Rect(0, 0, 110, 40))}
	nameCalls, coordinateCalls := 0, 0
	ocr := func(_ context.Context, img image.Image) ([]skillOCRLine, string, error) {
		switch img.Bounds().Dx() {
		case 848:
			nameCalls++
			return []skillOCRLine{{text: "ARIS", bounds: skillRect{364, 34, 484, 74}}}, "", nil
		case 248:
			coordinateCalls++
			return []skillOCRLine{{text: "36044", bounds: skillRect{30, 34, 140, 74}}}, "", nil
		default:
			coordinateCalls++
			return []skillOCRLine{{text: "19715", bounds: skillRect{30, 34, 140, 74}}}, "", nil
		}
	}
	ctx := context.WithValue(context.Background(), miningResultGateKey{}, &miningResultGate{})
	// ============================================================================
	// ACT
	// ============================================================================
	first, firstErr := recognizeMiningReading(ctx, crops, 200, 50, ocr)
	second, secondErr := recognizeMiningReading(ctx, crops, 200, 50, ocr)
	draw.Draw(location, image.Rect(180, 10, 220, 25), image.Black, image.Point{}, draw.Src)
	draw.Draw(location, image.Rect(100, 10, 150, 25), image.White, image.Point{}, draw.Src)
	third, thirdErr := recognizeMiningReading(ctx, crops, 200, 50, ocr)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if firstErr != nil || secondErr != nil || thirdErr != nil || nameCalls != 2 || coordinateCalls != 6 || !reflect.DeepEqual(first, second) || !reflect.DeepEqual(second, third) {
		t.Fatalf("first=%v (%v) second=%v (%v) third=%v (%v), name calls=%d coordinate calls=%d", first, firstErr, second, secondErr, third, thirdErr, nameCalls, coordinateCalls)
	}
}

func TestMiningLocationRefreshDoesNotBlockCoordinateReads(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	location := image.NewRGBA(image.Rect(0, 0, 400, 40))
	draw.Draw(location, image.Rect(180, 10, 220, 25), image.White, image.Point{}, draw.Src)
	crops := []image.Image{location, image.NewRGBA(image.Rect(0, 0, 100, 40)), image.NewRGBA(image.Rect(0, 0, 110, 40))}
	var nameCalls, coordinateCalls atomic.Int32
	started, release, finished := make(chan struct{}), make(chan struct{}), make(chan struct{})
	ocr := func(ctx context.Context, img image.Image) ([]skillOCRLine, string, error) {
		switch img.Bounds().Dx() {
		case 848:
			if nameCalls.Add(1) > 1 {
				close(started)
				defer close(finished)
				select {
				case <-release:
				case <-ctx.Done():
					return nil, "", ctx.Err()
				}
			}
			return []skillOCRLine{{text: "ARIS", bounds: skillRect{364, 34, 484, 74}}}, "", nil
		case 248:
			coordinateCalls.Add(1)
			return []skillOCRLine{{text: "36044", bounds: skillRect{30, 34, 140, 74}}}, "", nil
		default:
			coordinateCalls.Add(1)
			return []skillOCRLine{{text: "19715", bounds: skillRect{30, 34, 140, 74}}}, "", nil
		}
	}
	gate := &miningResultGate{}
	ctx := context.WithValue(context.Background(), miningResultGateKey{}, gate)
	first, err := recognizeMiningReading(ctx, crops, 200, 50, ocr)
	if err != nil {
		t.Fatal(err)
	}
	gate.mu.Lock()
	gate.locationNext = time.Now().Add(-time.Second)
	gate.mu.Unlock()
	// ============================================================================
	// ACT
	// ============================================================================
	second, err := recognizeMiningReading(ctx, crops, 200, 50, ocr)
	if err != nil {
		t.Fatal(err)
	}
	select {
	case <-started:
	case <-time.After(time.Second):
		t.Fatal("location refresh did not start")
	}
	third, err := recognizeMiningReading(ctx, crops, 200, 50, ocr)
	close(release)
	<-finished
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil || !reflect.DeepEqual(first, second) || !reflect.DeepEqual(second, third) || nameCalls.Load() != 2 || coordinateCalls.Load() != 6 {
		t.Fatalf("first=%v second=%v third=%v err=%v name=%d coordinates=%d", first, second, third, err, nameCalls.Load(), coordinateCalls.Load())
	}
}

func TestMiningCalibrationDisplaysIntersectParallelsWindows(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	displays := []image.Rectangle{image.Rect(-1000, 0, 0, 800), image.Rect(0, 0, 1200, 800), image.Rect(1200, 0, 2400, 800)}
	tests := []struct {
		name      string
		windows   []image.Rectangle
		want      []int
		wantError bool
	}{
		{"single display", []image.Rectangle{image.Rect(50, 20, 900, 700)}, []int{1}, false},
		{"spanning displays", []image.Rectangle{image.Rect(-100, 20, 900, 700)}, []int{0, 1}, false},
		{"multiple windows deduplicated", []image.Rectangle{image.Rect(1, 1, 500, 500), image.Rect(200, 20, 1400, 700)}, []int{1, 2}, false},
		{"edge only", []image.Rectangle{image.Rect(1200, 0, 1400, 400)}, []int{2}, false},
		{"no window", nil, nil, true},
		{"outside displays", []image.Rectangle{image.Rect(3000, 0, 3500, 500)}, nil, true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			// ============================================================================
			// ACT
			// ============================================================================
			got, err := miningDisplaysIntersectingWindows(displays, test.windows)
			// ============================================================================
			// ASSERT
			// ============================================================================
			if (err != nil) != test.wantError || !reflect.DeepEqual(got, test.want) {
				t.Fatalf("got %v, %v; want %v, error=%v", got, err, test.want, test.wantError)
			}
		})
	}
}

func TestMiningCalibrationCapturesOnlySelectedDisplay(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	displays := []image.Rectangle{image.Rect(0, 0, 800, 600), image.Rect(800, 0, 1600, 600)}
	service := newSkillService()
	service.saveMiningDiagnostic = nil
	service.miningCalibrationDisplays = allMiningCalibrationDisplays
	service.miningDisplays = func() []image.Rectangle { return displays }
	service.miningCalibrationDisplays = func([]image.Rectangle) ([]int, error) { return []int{1}, nil }
	var captured []image.Rectangle
	service.miningCapture = func(bounds image.Rectangle) (image.Image, error) {
		captured = append(captured, bounds)
		return nil, errors.New("capture stopped")
	}
	owner := skillTestPeer()
	// ============================================================================
	// ACT
	// ============================================================================
	service.handleMining(owner, skillRPC{Action: "mining-calibrate"})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if !reflect.DeepEqual(captured, []image.Rectangle{displays[1]}) {
		t.Fatalf("captured %v, want only %v", captured, displays[1])
	}
}

func TestMiningCalibrationDoesNotCaptureWhenDisplaySelectionFails(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	service := newSkillService()
	service.saveMiningDiagnostic = nil
	service.miningDisplays = func() []image.Rectangle { return []image.Rectangle{image.Rect(0, 0, 800, 600)} }
	service.miningCalibrationDisplays = func([]image.Rectangle) ([]int, error) { return nil, errors.New("no Parallels window") }
	captured := false
	service.miningCapture = func(image.Rectangle) (image.Image, error) { captured = true; return nil, nil }
	owner := skillTestPeer()
	// ============================================================================
	// ACT
	// ============================================================================
	service.handleMining(owner, skillRPC{Action: "mining-calibrate"})
	// ============================================================================
	// ASSERT
	// ============================================================================
	if captured {
		t.Fatal("captured a display without an eligible Parallels window")
	}
}

func TestSharedMiningStreamDeliversEachReadingToBothSubscribers(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	f, err := os.Open("testdata/mining-radar.png")
	if err != nil {
		t.Fatal(err)
	}
	defer f.Close()
	fixture, err := png.Decode(f)
	if err != nil {
		t.Fatal(err)
	}
	bounds := image.Rect(0, 0, 1000, 800)
	ready := make(chan struct{})
	var unavailable atomic.Bool
	service := newSkillService()
	service.saveMiningDiagnostic = nil
	service.saveMiningAttemptDiagnostic = nil
	service.miningBatchOCR = nil
	service.miningCalibrationDisplays = allMiningCalibrationDisplays
	service.miningDisplays = func() []image.Rectangle { return []image.Rectangle{bounds} }
	service.miningCapture = func(region image.Rectangle) (image.Image, error) {
		<-ready
		if unavailable.Load() {
			return nil, errors.New("capture unavailable")
		}
		canvas := image.NewRGBA(bounds)
		draw.Draw(canvas, fixture.Bounds().Add(image.Pt(100, 40)), fixture, fixture.Bounds().Min, draw.Src)
		result := image.NewRGBA(image.Rect(0, 0, region.Dx(), region.Dy()))
		draw.Draw(result, result.Bounds(), canvas, region.Min, draw.Src)
		return result, nil
	}
	texts := []string{"Calypso", "LON 72021", "LAT 71120"}
	service.miningOCR = func(_ context.Context, _ image.Image, i, _, _ int) (string, error) { return texts[i], nil }
	service.miningNumberOCR = func(_ context.Context, _ image.Image, i int) (string, error) {
		return strings.TrimSpace(strings.TrimPrefix(texts[i], []string{"", "LON", "LAT"}[i])), nil
	}
	peer := func() *directPeer {
		return &directPeer{queue: make(chan []byte, 32), done: make(chan struct{}), closeConn: func() {}}
	}
	first, second := peer(), peer()
	defer first.stop()
	defer second.stop()
	response := func(p *directPeer) map[string]interface{} {
		t.Helper()
		select {
		case data := <-p.queue:
			var m struct {
				Data map[string]interface{} `json:"data"`
			}
			if err := json.Unmarshal(data, &m); err != nil {
				t.Fatal(err)
			}
			return m.Data
		case <-time.After(10 * time.Second):
			t.Fatal("timed out waiting for mining observation")
			return nil
		}
	}
	// ============================================================================
	// ACT
	// ============================================================================
	service.subscribeMining(first, "one")
	response(first)
	service.subscribeMining(second, "two")
	response(second)
	close(ready)
	service.sharedMiningMu.Lock()
	shared := service.sharedMining
	service.sharedMiningMu.Unlock()
	go service.nextMining(first, "first")
	go service.nextMining(second, "second")
	a, b := response(first), response(second)
	service.unsubscribeMining(first)
	go service.nextMining(second, "third")
	c := response(second)
	unavailable.Store(true)
	go service.nextMining(second, "failure")
	failure := response(second)
	unavailable.Store(false)
	go service.nextMining(second, "recovered")
	recovered := response(second)
	service.unsubscribeMining(second)
	select {
	case <-shared.done:
	case <-time.After(10 * time.Second):
		t.Fatal("stream did not stop")
	}
	// ============================================================================
	// ASSERT
	// ============================================================================
	if a["error"] != nil || b["error"] != nil || c["error"] != nil {
		t.Fatalf("observation errors: %v %v %v", a, b, c)
	}
	if failure["error"] == nil || recovered["error"] != nil {
		t.Fatalf("observation did not invalidate and recover: %v %v", failure, recovered)
	}
	ar, ok := a["result"].(map[string]interface{})
	if !ok {
		t.Fatalf("missing reading: %v", a)
	}
	br, ok := b["result"].(map[string]interface{})
	if !ok {
		t.Fatalf("missing reading: %v", b)
	}
	if ar["longitude"] != "LON 72021" || ar["captureStart"] != br["captureStart"] || ar["captureEnd"] != br["captureEnd"] {
		t.Fatalf("subscribers did not receive the same frame: %v %v", ar, br)
	}
}

func TestSharedMiningStreamPreservesProbeTransitionsAndInvalidation(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	first := &directPeer{done: make(chan struct{}), closeConn: func() {}}
	second := &directPeer{done: make(chan struct{}), closeConn: func() {}}
	a, b := make(chan miningSharedEvent, 8), make(chan miningSharedEvent, 8)
	stream := &miningSharedStream{subscribers: map[*directPeer]chan miningSharedEvent{first: a, second: b}}
	frames := []miningSharedEvent{
		{reading: map[string]string{"probeState": "sending", "longitude": "LON 100", "captureEnd": "first"}},
		{reading: map[string]string{"probeState": "searching", "longitude": "LON 101", "captureEnd": "second"}},
		{reading: map[string]string{"probeState": "found", "longitude": "LON 102", "captureEnd": "third"}},
		{err: errors.New("radar moved")},
	}
	// ============================================================================
	// ACT
	// ============================================================================
	for _, frame := range frames {
		stream.publish(frame)
	}
	// ============================================================================
	// ASSERT
	// ============================================================================
	for _, queue := range []chan miningSharedEvent{a, b} {
		for i, want := range frames {
			got := <-queue
			if !reflect.DeepEqual(got.reading, want.reading) || (got.err != nil) != (want.err != nil) {
				t.Fatalf("frame %d: got %#v, want %#v", i, got, want)
			}
		}
	}
}
