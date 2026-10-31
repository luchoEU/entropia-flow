package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"strconv"
	"time"
)

// runAccountLogin exchanges cookies with the native login window over child pipes.
func runAccountLogin(session *AccountSession) (string, error) {
	executable, err := os.Executable()
	if err != nil {
		return "", errors.New("login host unavailable")
	}
	cmd := exec.Command(filepath.Join(filepath.Dir(executable), "login", "AccountLogin.exe"), strconv.Itoa(os.Getpid()))
	return runAccountLoginProcess(session, cmd)
}

func runAccountLoginProcess(session *AccountSession, cmd *exec.Cmd) (string, error) {
	if err := session.clear(); err != nil {
		return "", err
	}
	input, err := cmd.StdinPipe()
	if err != nil {
		return "", errors.New("login host unavailable")
	}
	output, err := cmd.StdoutPipe()
	if err != nil {
		return "", errors.New("login host unavailable")
	}
	cmd.Stderr = io.Discard
	if err := cmd.Start(); err != nil {
		return "", errors.New("login host unavailable")
	}
	finished := false
	defer func() {
		input.Close()
		if !finished {
			_ = cmd.Process.Kill()
			_ = cmd.Wait()
			_ = session.clear()
		}
	}()

	scanner := bufio.NewScanner(output)
	scanner.Buffer(make([]byte, 4096), 256*1024)
	for scanner.Scan() {
		var cookies []*http.Cookie
		err := json.Unmarshal(scanner.Bytes(), &cookies)
		var avatar string
		if err == nil && len(cookies) <= 256 {
			err = session.setCookies(cookies)
			if err == nil {
				ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
				avatar, err = session.verifyAvatar(ctx)
				cancel()
			}
		}
		if err != nil || avatar == "" {
			_ = session.clear()
			if _, err := fmt.Fprintln(input, "retry"); err != nil {
				return "", errors.New("login host unavailable")
			}
			continue
		}
		if _, err := fmt.Fprintln(input, "ok"); err != nil {
			return "", errors.New("login host unavailable")
		}
		_ = input.Close()
		if err := cmd.Wait(); err != nil {
			return "", errors.New("login host failed")
		}
		finished = true
		return avatar, nil
	}
	return "", errors.New("login cancelled or unavailable")
}
