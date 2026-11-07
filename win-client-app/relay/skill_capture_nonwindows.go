//go:build !windows

package main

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
