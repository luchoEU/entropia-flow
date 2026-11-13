package main

import (
	"bytes"
	"encoding/binary"
	"math"
	"testing"
)

func TestTensorProtocolValidatesDimensionsAndPayload(t *testing.T) {
	// ARRANGE
	var valid bytes.Buffer
	binary.Write(&valid, binary.LittleEndian, uint32(32))
	binary.Write(&valid, binary.LittleEndian, uint32(32))
	valid.Write(make([]byte, 32*32*3*4))
	var invalid bytes.Buffer
	binary.Write(&invalid, binary.LittleEndian, uint32(31))
	binary.Write(&invalid, binary.LittleEndian, uint32(32))
	// ACT
	h, w, pixels, err := readTensor(&valid)
	_, _, _, badSize := readTensor(&invalid)
	var truncated bytes.Buffer
	binary.Write(&truncated, binary.LittleEndian, uint32(32))
	binary.Write(&truncated, binary.LittleEndian, uint32(32))
	_, _, _, short := readTensor(&truncated)
	// ASSERT
	if err != nil || h != 32 || w != 32 || len(pixels) != 32*32*3 || badSize == nil || short == nil {
		t.Fatalf("h=%d w=%d length=%d err=%v bad=%v short=%v", h, w, len(pixels), err, badSize, short)
	}
}

func TestTensorProtocolRejectsInvalidDetectorOutput(t *testing.T) {
	// ARRANGE
	values := make([]float32, 32*32)
	var output bytes.Buffer
	// ACT
	valid := writeTensor(&output, 32, 32, values)
	values[3] = float32(math.NaN())
	invalid := writeTensor(&bytes.Buffer{}, 32, 32, values)
	mismatch := writeTensor(&bytes.Buffer{}, 32, 64, values)
	// ASSERT
	if valid != nil || output.Len() != 8+32*32*4 || invalid == nil || mismatch == nil {
		t.Fatalf("valid=%v bytes=%d invalid=%v mismatch=%v", valid, output.Len(), invalid, mismatch)
	}
}

func TestTensorProtocolServesMultipleRequestsAndRejectsTruncation(t *testing.T) {
	// ARRANGE
	var requests bytes.Buffer
	for i := 0; i < 2; i++ {
		binary.Write(&requests, binary.LittleEndian, uint32(32))
		binary.Write(&requests, binary.LittleEndian, uint32(32))
		requests.Write(make([]byte, 32*32*3*4))
	}
	var output bytes.Buffer
	calls := 0
	infer := func(h, w uint32, input []float32) ([]float32, error) { calls++; return make([]float32, h*w), nil }
	// ACT
	err := serveTensors(&requests, &output, infer)
	var truncated bytes.Buffer
	binary.Write(&truncated, binary.LittleEndian, uint32(32))
	bad := serveTensors(&truncated, &bytes.Buffer{}, infer)
	// ASSERT
	if err != nil || calls != 2 || output.Len() != 2*(8+32*32*4) || bad == nil {
		t.Fatalf("err=%v calls=%d bytes=%d truncated=%v", err, calls, output.Len(), bad)
	}
}
