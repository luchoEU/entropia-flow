package main

import (
	"bufio"
	"encoding/binary"
	"fmt"
	"io"
	"math"
	"unsafe"
)

func readTensor(in io.Reader) (uint32, uint32, []float32, error) {
	var h, w uint32
	if err := binary.Read(in, binary.LittleEndian, &h); err != nil {
		return 0, 0, nil, err
	}
	if err := binary.Read(in, binary.LittleEndian, &w); err != nil {
		if err == io.EOF {
			err = io.ErrUnexpectedEOF
		}
		return 0, 0, nil, err
	}
	if h == 0 || w == 0 || h > 4096 || w > 4096 || h%32 != 0 || w%32 != 0 || uint64(h)*uint64(w) > 5_000_000 {
		return 0, 0, nil, fmt.Errorf("invalid tensor dimensions")
	}
	data := make([]float32, int(h)*int(w)*3)
	if _, err := io.ReadFull(in, unsafe.Slice((*byte)(unsafe.Pointer(&data[0])), len(data)*4)); err != nil {
		if err == io.EOF {
			err = io.ErrUnexpectedEOF
		}
		return 0, 0, nil, err
	}
	return h, w, data, nil
}

func serveTensors(input io.Reader, output io.Writer, infer func(uint32, uint32, []float32) ([]float32, error)) error {
	in := bufio.NewReaderSize(input, 1024*1024)
	out := bufio.NewWriterSize(output, 1024*1024)
	for {
		h, w, data, err := readTensor(in)
		if err == io.EOF {
			return nil
		}
		if err != nil {
			return err
		}
		values, err := infer(h, w, data)
		if err != nil {
			return err
		}
		if err := writeTensor(out, h, w, values); err != nil {
			return err
		}
		if err := out.Flush(); err != nil {
			return err
		}
	}
}

func writeTensor(out io.Writer, h, w uint32, values []float32) error {
	if h == 0 || w == 0 || uint64(h)*uint64(w) != uint64(len(values)) {
		return fmt.Errorf("invalid output shape")
	}
	for _, v := range values {
		if math.IsNaN(float64(v)) || v < -0.01 || v > 1.01 {
			return fmt.Errorf("invalid output value")
		}
	}
	if err := binary.Write(out, binary.LittleEndian, h); err != nil {
		return err
	}
	if err := binary.Write(out, binary.LittleEndian, w); err != nil {
		return err
	}
	payload := unsafe.Slice((*byte)(unsafe.Pointer(&values[0])), len(values)*4)
	n, err := out.Write(payload)
	if err == nil && n != len(payload) {
		return io.ErrShortWrite
	}
	return err
}
