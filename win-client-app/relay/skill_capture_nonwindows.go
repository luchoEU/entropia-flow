//go:build !windows && !darwin

package main

import "fmt"

func captureOverlayWindow(pid int) ([]byte, error) {
	return nil, fmt.Errorf("native overlay capture is unavailable")
}

type unsupportedSkillCapture struct{}

func newSkillCaptureEnvironment() skillCaptureEnvironment { return unsupportedSkillCapture{} }
func (unsupportedSkillCapture) prepare() (skillWindow, func() error, error) {
	_, err := newPlatformSkillMouse()
	return skillWindow{}, nil, err
}
func (unsupportedSkillCapture) inspect(skillWindow) (skillWindow, error) {
	_, err := newPlatformSkillMouse()
	return skillWindow{}, err
}
