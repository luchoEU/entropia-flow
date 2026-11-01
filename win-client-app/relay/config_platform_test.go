package main

import (
	"path/filepath"
	"testing"
)

func TestConfigUsesExplicitDevelopmentDirectory(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	dir := t.TempDir()
	t.Setenv("ENTROPIA_FLOW_CONFIG_DIR", dir)
	// ============================================================================
	// ACT
	// ============================================================================
	config, err := NewConfigService()
	// ============================================================================
	// ASSERT
	// ============================================================================
	if err != nil {
		t.Fatal(err)
	}
	if config.configPath != filepath.Join(dir, appName, configFilename) {
		t.Fatal("configuration was not isolated in the development directory")
	}
}

func TestDevelopmentRelayBindsLoopback(t *testing.T) {
	// ============================================================================
	// ARRANGE
	// ============================================================================
	t.Setenv("ENTROPIA_FLOW_LOOPBACK", "1")
	// ============================================================================
	// ACT
	// ============================================================================
	address := relayListenAddress(16522)
	// ============================================================================
	// ASSERT
	// ============================================================================
	if address != "127.0.0.1:16522" {
		t.Fatalf("unexpected relay address: %s", address)
	}
}
