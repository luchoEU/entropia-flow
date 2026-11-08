//go:build !windows

package main

import "os/exec"

func configureRapidProcess(_ *exec.Cmd) {}
