package main

import (
	"flag"
	"io"
	"log"
	"os"
	"path/filepath"

	"gopkg.in/natefinch/lumberjack.v2"
)

func getLogger() *lumberjack.Logger {
	exePath, err := os.Executable()
	if err != nil {
		panic(err)
	}
	exeDir := filepath.Dir(exePath)
	logPath := filepath.Join(exeDir, "EntropiaFlowClient-relay.log")

	return &lumberjack.Logger{
		Filename:   logPath,
		MaxSize:    5, // MB
		MaxBackups: 0,
		MaxAge:     30, // days
		Compress:   false,
	}
}

func main() {
	accountWorker := flag.Bool("account-worker", false, "Run the standalone account worker")
	portPtr := flag.Int("port", 0, "The port for the WebSocket relay server to listen on")
	flag.Parse()
	if *accountWorker {
		if err := watchAccountWorkerParent(); err != nil {
			os.Exit(1)
		}
		session, err := newAccountSession(nil)
		if err != nil {
			os.Exit(1)
		}
		session.store, err = newProtectedAccountStore()
		if err != nil {
			os.Exit(1)
		}
		if err := runAccountWorker(os.Stdin, os.Stdout, session, runAccountLogin); err != nil {
			os.Exit(1)
		}
		return
	}
	port := *portPtr // Dereference the pointer to get the actual port value

	logFile := getLogger()
	multiWriter := io.MultiWriter(os.Stdout, logFile)
	log.SetOutput(multiWriter)

	log.Println("[main  ] Starting Go WebSocket Relay Server...")

	configService, err := NewConfigService()
	if err != nil {
		log.Fatal("FATAL: Could not initialize configuration: ", err)
	}

	server := NewServer(configService)
	if err := server.Start(port); err != nil {
		log.Fatal("FATAL: Server failed to start: ", err)
	}
}
