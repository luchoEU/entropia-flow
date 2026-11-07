//go:build !windows

package main

import "errors"

func newPlatformSkillMouse() (skillMouse, error) {
	return nil, errors.New("skill scanning is available only on Windows")
}
