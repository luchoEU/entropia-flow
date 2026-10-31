package main

import (
	"bufio"
	"context"
	"encoding/json"
	"io"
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
			reply.Status = "signed-out"
		}
	case "signout":
		if err := session.clear(); err != nil {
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
