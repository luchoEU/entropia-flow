//go:build !windows && !darwin

package main

func loginHostName() string { return "AccountLogin" }
