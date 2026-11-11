//go:build !windows && !darwin

package main

import "errors"

func newProtectedAccountStore() (accountStore, error) {
	return nil, errors.New("protected account storage is unavailable")
}
