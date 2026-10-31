package main

// logDestination preserves the extension route unless standalone is selected.
func logDestination(payload interface{}) string {
	if options, ok := payload.(map[string]interface{}); ok && options["mode"] == "standalone" {
		return "entropia-flow-client"
	}
	return "chrome-extension"
}
