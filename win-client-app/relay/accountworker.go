package main

import (
	"bufio"
	"context"
	"encoding/json"
	"errors"
	"io"
	"time"
)

type accountCommand struct {
	ID        string `json:"id"`
	Action    string `json:"action"`
	Operation string `json:"operation,omitempty"`
}

type accountReply struct {
	ID       string `json:"id"`
	Status   string `json:"status,omitempty"`
	Avatar   string `json:"avatar,omitempty"`
	HTTPCode int    `json:"httpCode,omitempty"`
	Body     string `json:"body,omitempty"`
	Error    string `json:"error,omitempty"`
	Warning  string `json:"warning,omitempty"`
}

type accountLoginFunc func(*AccountSession) (string, error)

// runAccountWorker communicates over the parent process's private standard pipes.
// Cookies and credentials are never accepted from or written to this protocol.
func runAccountWorker(input io.Reader, output io.Writer, session *AccountSession, login accountLoginFunc) error {
	scanner := bufio.NewScanner(input)
	scanner.Buffer(make([]byte, 4096), 64*1024)
	encoder := json.NewEncoder(output)
	defer session.clear()
	for scanner.Scan() {
		var command accountCommand
		if err := json.Unmarshal(scanner.Bytes(), &command); err != nil {
			if err := encoder.Encode(accountReply{Error: "invalid request"}); err != nil {
				return err
			}
			continue
		}
		reply := handleAccountCommand(session, command, login)
		if err := encoder.Encode(reply); err != nil {
			return err
		}
	}
	return scanner.Err()
}

func handleAccountCommand(session *AccountSession, command accountCommand, login accountLoginFunc) accountReply {
	reply := accountReply{ID: command.ID}
	switch command.Action {
	case "status":
		session.mu.RLock()
		active := session.active && session.avatar != ""
		avatar := session.avatar
		session.mu.RUnlock()
		if active {
			reply.Status = "connected"
			reply.Avatar = avatar
		} else {
			ctx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
			restored, err := session.restoreSession(ctx)
			cancel()
			if err == nil {
				reply.Status = "connected"
				reply.Avatar = restored
			} else if errors.Is(err, errAccountSessionMissing) || errors.Is(err, errAccountSessionRejected) {
				reply.Status = "signed-out"
			} else {
				reply.Error = "Saved account session could not be restored. Check your connection and retry."
			}
		}
	case "signout":
		err := session.clear()
		if session.store != nil {
			if deleteErr := session.store.delete(); deleteErr != nil {
				err = deleteErr
			}
		}
		if err != nil {
			reply.Error = "sign-out failed"
		} else {
			reply.Status = "signed-out"
		}
	case "login":
		if login == nil {
			reply.Error = "sign-in unavailable"
			break
		}
		avatar, err := login(session)
		session.mu.RLock()
		verified := session.active && session.avatar != "" && session.avatar == avatar
		session.mu.RUnlock()
		if err != nil || !verified {
			reply.Error = "sign-in cancelled or unsuccessful"
		} else {
			reply.Status = "connected"
			reply.Avatar = avatar
			if err := session.saveSession(); err != nil {
				reply.Warning = "Signed in, but the session could not be saved for restart."
				if session.store != nil && session.store.delete() != nil {
					reply.Warning = "Signed in, but the previous saved session could not be removed. Please sign out and retry."
				}
			}
		}
	case "request":
		result, err := session.request(context.Background(), command.Operation)
		if err != nil {
			reply.Error = "account request unavailable"
		} else {
			reply.HTTPCode = result.Status
			reply.Body = string(result.Body)
		}
	default:
		reply.Error = "unsupported account action"
	}
	return reply
}
