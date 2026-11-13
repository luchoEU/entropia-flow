package main

import (
	"fmt"
	"os"
	"runtime"
	"syscall"
	"unsafe"
)

// Requests are serialized. Global slots prevent Go stack relocation while the
// pinned ONNX Runtime 1.22 C API writes through these pointers.
var env, opts, session, mem, input, result, shape, raw, count uintptr
var dims, size [4]int64
var inputName, outputName *byte
var modelPath *uint16
var logName *byte

func p(v unsafe.Pointer) uintptr { return uintptr(v) }
func main() {
	if err := run(); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
func run() error {
	if len(os.Args) != 3 {
		return fmt.Errorf("expected runtime DLL and model")
	}
	dll, e := syscall.LoadDLL(os.Args[1])
	if e != nil {
		return e
	}
	defer dll.Release()
	proc, e := dll.FindProc("OrtGetApiBase")
	if e != nil {
		return e
	}
	base, _, _ := proc.Call()
	if base == 0 {
		return fmt.Errorf("missing API base")
	}
	getter := *(*uintptr)(unsafe.Pointer(base))
	// Table indices below are from onnxruntime_c_api.h, API version 22.
	api, _, _ := syscall.SyscallN(getter, 22)
	if api == 0 {
		return fmt.Errorf("ONNX API unavailable")
	}
	fn := func(i uintptr) uintptr { return *(*uintptr)(unsafe.Pointer(api + i*unsafe.Sizeof(uintptr(0)))) }
	call := func(i uintptr, args ...uintptr) error {
		status, _, _ := syscall.SyscallN(fn(i), args...)
		if status != 0 {
			syscall.SyscallN(fn(93), status)
			return fmt.Errorf("ONNX call %d failed", i)
		}
		return nil
	}
	modelPath, e = syscall.UTF16PtrFromString(os.Args[2])
	if e != nil {
		return e
	}
	logName, _ = syscall.BytePtrFromString("ef-native-detector")
	if e = call(3, 3, p(unsafe.Pointer(logName)), p(unsafe.Pointer(&env))); e != nil {
		return e
	}
	defer syscall.SyscallN(fn(92), env)
	if e = call(10, p(unsafe.Pointer(&opts))); e != nil {
		return e
	}
	defer syscall.SyscallN(fn(100), opts)
	if e = call(24, opts, 2); e != nil {
		return e
	}
	if e = call(7, env, p(unsafe.Pointer(modelPath)), opts, p(unsafe.Pointer(&session))); e != nil {
		return e
	}
	runtime.KeepAlive(modelPath)
	defer syscall.SyscallN(fn(95), session)
	if e = call(69, 1, 0, p(unsafe.Pointer(&mem))); e != nil {
		return e
	}
	defer syscall.SyscallN(fn(94), mem)
	inputName, _ = syscall.BytePtrFromString("x")
	outputName, _ = syscall.BytePtrFromString("sigmoid_0.tmp_0")
	return serveTensors(os.Stdin, os.Stdout, func(height, width uint32, data []float32) ([]float32, error) {
		input, result, shape, raw, count = 0, 0, 0, 0, 0
		size = [4]int64{}
		dims = [4]int64{1, 3, int64(height), int64(width)}
		if err := call(49, mem, p(unsafe.Pointer(&data[0])), uintptr(len(data)*4), p(unsafe.Pointer(&dims[0])), 4, 1, p(unsafe.Pointer(&input))); err != nil {
			return nil, err
		}
		defer syscall.SyscallN(fn(96), input)
		if err := call(9, session, 0, p(unsafe.Pointer(&inputName)), p(unsafe.Pointer(&input)), 1, p(unsafe.Pointer(&outputName)), 1, p(unsafe.Pointer(&result))); err != nil {
			return nil, err
		}
		defer syscall.SyscallN(fn(96), result)
		if err := call(65, result, p(unsafe.Pointer(&shape))); err != nil {
			return nil, err
		}
		defer syscall.SyscallN(fn(99), shape)
		if err := call(61, shape, p(unsafe.Pointer(&count))); err != nil || count != 4 {
			return nil, fmt.Errorf("invalid output rank")
		}
		if err := call(62, shape, p(unsafe.Pointer(&size[0])), 4); err != nil {
			return nil, err
		}
		if size != [4]int64{1, 1, int64(height), int64(width)} {
			return nil, fmt.Errorf("invalid output shape")
		}
		if err := call(51, result, p(unsafe.Pointer(&raw))); err != nil || raw == 0 {
			return nil, fmt.Errorf("invalid output tensor")
		}
		values := append([]float32(nil), unsafe.Slice((*float32)(unsafe.Pointer(raw)), int(height)*int(width))...)
		runtime.KeepAlive(data)
		return values, nil
	})
}
